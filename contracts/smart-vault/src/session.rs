//! Delegated session keys: `token.transfer` out of the vault, to listed
//! destinations, under a per-transaction cap and a rolling 24-hour cap, and
//! only while the SEP-40 peg check passes.

use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short, vec, Address, Env, Map, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{remove_context_rule, ContextRuleType};

use crate::{
    errors::VaultError,
    events::{SessionAdded, SessionRevoked, SessionSpend, SessionsCleared},
    keys::{self, DataKey},
    oracle,
    policy::{self, MAX_SPENDS_PER_WINDOW},
    types::{Session, SessionGrant, Spend},
};

pub const MAX_SESSIONS: u32 = 5;
pub const MAX_DESTINATIONS: u32 = 8;
/// About 30 days.
pub const MAX_SESSION_LEDGERS: u32 = 518_400;

pub fn all(e: &Env) -> Map<u32, Session> {
    keys::get(e, &DataKey::Sessions).unwrap_or_else(|| Map::new(e))
}

fn save(e: &Env, sessions: &Map<u32, Session>) {
    e.storage().instance().set(&DataKey::Sessions, sessions);
}

/// Forgets every session. Their OpenZeppelin rules remain but have no role, so
/// they authorize nothing. Writing only instance storage keeps a freeze cheap.
pub fn clear(e: &Env) {
    if !all(e).is_empty() {
        e.storage().instance().remove(&DataKey::Sessions);
        SessionsCleared {}.publish(e);
    }
}

/// Whether `grant` could be added now.
pub fn check(e: &Env, grant: &SessionGrant) -> Result<(), VaultError> {
    let vault = e.current_contract_address();
    let now = e.ledger().sequence();
    let valid = grant.max_per_tx > 0
        && grant.daily_cap >= grant.max_per_tx
        && grant.expires_at_ledger > now
        && grant.expires_at_ledger - now <= MAX_SESSION_LEDGERS
        && grant.token != vault
        && !grant.destinations.is_empty()
        && grant.destinations.len() <= MAX_DESTINATIONS
        && !grant.destinations.contains(&vault);
    if !valid {
        return Err(VaultError::InvalidSessionGrant);
    }
    let live = all(e)
        .iter()
        .filter(|(_, s)| s.grant.expires_at_ledger >= now)
        .count() as u32;
    if live >= MAX_SESSIONS {
        return Err(VaultError::SessionLimit);
    }
    // An expired session's key may be granted again.
    keys::require_unused(e, &grant.key)
}

/// Only reached from the queue, after the delay.
pub fn add(e: &Env, grant: SessionGrant) -> Result<u32, VaultError> {
    let now = e.ledger().sequence();
    for (id, session) in all(e).iter() {
        if session.grant.expires_at_ledger < now {
            drop_session(e, id);
        }
    }
    check(e, &grant)?;

    let rule_id = keys::new_rule(
        e,
        &ContextRuleType::CallContract(grant.token.clone()),
        "session",
        Some(grant.expires_at_ledger),
        &vec![e, keys::signer(e, &grant.key)],
    );
    let mut sessions = all(e);
    sessions.set(
        rule_id,
        Session {
            grant,
            spends: Vec::new(e),
        },
    );
    save(e, &sessions);
    SessionAdded { rule_id }.publish(e);
    Ok(rule_id)
}

fn drop_session(e: &Env, rule_id: u32) {
    remove_context_rule(e, rule_id);
    let mut sessions = all(e);
    sessions.remove(rule_id);
    save(e, &sessions);
    SessionRevoked { rule_id }.publish(e);
}

pub fn revoke(e: &Env, rule_id: u32) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    crate::freeze::require_unfrozen(e)?;
    if !all(e).contains_key(rule_id) {
        return Err(VaultError::SessionNotFound);
    }
    drop_session(e, rule_id);
    Ok(())
}

fn arg<T: TryFromVal<Env, Val>>(e: &Env, args: &Vec<Val>, i: u32) -> Result<T, VaultError> {
    args.get(i)
        .and_then(|v| T::try_from_val(e, &v).ok())
        .ok_or(VaultError::SessionContextNotAllowed)
}

/// Called from `__check_auth` once per context that selects a session rule.
/// Signatures, expiry and the token address were already checked by
/// OpenZeppelin. The spend is recorded here, so later contexts in the same
/// transaction see it; a failed transaction rolls it back.
pub fn authorize(e: &Env, rule_id: u32, context: &Context) -> Result<(), VaultError> {
    let mut sessions = all(e);
    // Unknown here means a rule with no role: revoked, or cleared by a freeze.
    let mut session = sessions.get(rule_id).ok_or(VaultError::UnknownRule)?;
    if crate::freeze::is_frozen(e) {
        return Err(VaultError::Frozen);
    }
    let grant = session.grant.clone();

    let Context::Contract(ContractContext {
        contract,
        fn_name,
        args,
    }) = context
    else {
        return Err(VaultError::SessionContextNotAllowed);
    };
    if *contract != grant.token || *fn_name != symbol_short!("transfer") || args.len() != 3 {
        return Err(VaultError::SessionContextNotAllowed);
    }
    let from: Address = arg(e, args, 0)?;
    let to: Address = arg(e, args, 1)?;
    let amount: i128 = arg(e, args, 2)?;
    if from != e.current_contract_address() {
        return Err(VaultError::SessionContextNotAllowed);
    }
    if !grant.destinations.contains(&to) {
        return Err(VaultError::DestinationNotAllowed);
    }
    if amount <= 0 {
        return Err(VaultError::InvalidAmount);
    }
    if amount > grant.max_per_tx {
        return Err(VaultError::PerTxCapExceeded);
    }

    let (mut recent, spent) = policy::window(e, &session.spends)?;
    let total = spent.checked_add(amount).ok_or(VaultError::Overflow)?;
    if total > grant.daily_cap {
        return Err(VaultError::DailyCapExceeded);
    }
    if recent.len() >= MAX_SPENDS_PER_WINDOW {
        return Err(VaultError::SpendHistoryFull);
    }

    oracle::require_peg(e, &keys::oracle(e))?;

    recent.push_back(Spend {
        at: e.ledger().timestamp(),
        amount,
    });
    session.spends = recent;
    sessions.set(rule_id, session);
    save(e, &sessions);
    SessionSpend {
        rule_id,
        to,
        amount,
    }
    .publish(e);
    Ok(())
}
