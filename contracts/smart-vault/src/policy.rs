//! The owner key's spending limit: a rolling 24-hour cap on one token, and the
//! lockdown that sets it to zero after a recovery was stopped by the owner alone.

use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short, Address, Env, TryFromVal, Val, Vec,
};

use crate::{
    errors::VaultError,
    events::{DailyCapChanged, OwnerSpend},
    keys::{self, DataKey},
    types::{Policy, Spend},
};

pub const MIN_DELAY_LEDGERS: u32 = 6;
/// About 30 days.
pub const MAX_DELAY_LEDGERS: u32 = 518_400;
/// About a day and two days at 5 seconds per ledger.
pub const PRODUCTION_TRANSFER_DELAY: u32 = 17_280;
pub const PRODUCTION_RECOVERY_DELAY: u32 = 34_560;
pub const SPEND_WINDOW_SECS: u64 = 86_400;
pub const MAX_SPENDS_PER_WINDOW: u32 = 32;

pub fn validate(e: &Env, policy: &Policy) -> Result<(), VaultError> {
    let delays = MIN_DELAY_LEDGERS..=MAX_DELAY_LEDGERS;
    let valid = policy.instant_daily_cap >= 0
        && delays.contains(&policy.transfer_delay_ledgers)
        && delays.contains(&policy.recovery_delay_ledgers)
        && policy.token != e.current_contract_address();
    if valid {
        Ok(())
    } else {
        Err(VaultError::InvalidPolicy)
    }
}

pub fn get(e: &Env) -> Policy {
    keys::require(e, &DataKey::Policy)
}

pub fn set(e: &Env, policy: &Policy) {
    e.storage().instance().set(&DataKey::Policy, policy);
}

pub fn production_delays(policy: &Policy) -> bool {
    policy.transfer_delay_ledgers >= PRODUCTION_TRANSFER_DELAY
        && policy.recovery_delay_ledgers >= PRODUCTION_RECOVERY_DELAY
}

pub fn lockdown_until(e: &Env) -> u32 {
    keys::get(e, &DataKey::Lockdown).unwrap_or(0)
}

/// Zero instant spending for one transfer delay: whoever just stopped a
/// recovery alone gets nothing faster than the queue.
pub fn start_lockdown(e: &Env) {
    let until = e
        .ledger()
        .sequence()
        .saturating_add(get(e).transfer_delay_ledgers);
    e.storage()
        .instance()
        .set(&DataKey::Lockdown, &until.max(lockdown_until(e)));
}

/// A new owner starts with a clean window.
pub fn reset(e: &Env) {
    e.storage().instance().remove(&DataKey::Lockdown);
    e.storage().instance().remove(&DataKey::Spends);
}

/// The spends still inside the rolling window, and their total.
pub fn window(e: &Env, spends: &Vec<Spend>) -> Result<(Vec<Spend>, i128), VaultError> {
    let now = e.ledger().timestamp();
    let mut recent = Vec::new(e);
    let mut total: i128 = 0;
    for spend in spends.iter() {
        if now.saturating_sub(spend.at) < SPEND_WINDOW_SECS {
            total = total
                .checked_add(spend.amount)
                .ok_or(VaultError::Overflow)?;
            recent.push_back(spend);
        }
    }
    Ok((recent, total))
}

fn owner_window(e: &Env) -> Result<(Vec<Spend>, i128), VaultError> {
    let spends = keys::get(e, &DataKey::Spends).unwrap_or_else(|| Vec::new(e));
    window(e, &spends)
}

/// What is left of the cap right now, ignoring any freeze.
fn remaining(e: &Env, spent: i128) -> i128 {
    if e.ledger().sequence() < lockdown_until(e) {
        return 0;
    }
    // The cap can be lowered below what was already spent.
    (get(e).instant_daily_cap - spent).max(0)
}

pub fn instant_remaining(e: &Env) -> i128 {
    if crate::freeze::is_frozen(e) {
        return 0;
    }
    owner_window(e).map_or(0, |(_, spent)| remaining(e, spent))
}

/// The only external call the owner key may sign:
/// `policy.token.transfer(vault, to, amount)` within the cap. The spend is
/// recorded here, so later contexts in the same transaction see it; a failed
/// transaction rolls it back.
pub fn authorize_owner_transfer(e: &Env, context: &Context) -> Result<(), VaultError> {
    let blocked = VaultError::OwnerExternalCallBlocked;
    let Context::Contract(ContractContext {
        contract,
        fn_name,
        args,
    }) = context
    else {
        return Err(blocked);
    };
    if *contract != get(e).token || *fn_name != symbol_short!("transfer") || args.len() != 3 {
        return Err(blocked);
    }
    let from: Address = arg(e, args, 0).ok_or(blocked)?;
    let to: Address = arg(e, args, 1).ok_or(blocked)?;
    let amount: i128 = arg(e, args, 2).ok_or(blocked)?;
    if from != e.current_contract_address() {
        return Err(blocked);
    }
    if amount <= 0 {
        return Err(VaultError::InvalidAmount);
    }

    let (mut recent, spent) = owner_window(e)?;
    let left = remaining(e, spent);
    if amount > left {
        return Err(VaultError::ExceedsInstantCap);
    }
    if recent.len() >= MAX_SPENDS_PER_WINDOW {
        return Err(VaultError::SpendHistoryFull);
    }
    recent.push_back(Spend {
        at: e.ledger().timestamp(),
        amount,
    });
    e.storage().instance().set(&DataKey::Spends, &recent);
    OwnerSpend {
        to,
        amount,
        remaining: left - amount,
    }
    .publish(e);
    Ok(())
}

fn arg<T: TryFromVal<Env, Val>>(e: &Env, args: &Vec<Val>, i: u32) -> Option<T> {
    T::try_from_val(e, &args.get(i)?).ok()
}

/// Instant: lowering the cap only makes the vault stricter.
pub fn lower_cap(e: &Env, new_cap: i128) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    crate::freeze::require_unfrozen(e)?;
    if new_cap < 0 {
        return Err(VaultError::InvalidPolicy);
    }
    if new_cap >= get(e).instant_daily_cap {
        return Err(VaultError::CapNotLower);
    }
    apply_cap(e, new_cap);
    Ok(())
}

pub fn check_raise(e: &Env, new_cap: i128) -> Result<(), VaultError> {
    if new_cap > get(e).instant_daily_cap {
        Ok(())
    } else {
        Err(VaultError::InvalidPolicy)
    }
}

pub fn apply_cap(e: &Env, cap: i128) {
    let mut policy = get(e);
    policy.instant_daily_cap = cap;
    set(e, &policy);
    DailyCapChanged { cap }.publish(e);
}
