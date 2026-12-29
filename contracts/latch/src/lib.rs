//! The latch: an add-on for a Stellar smart account that already exists.
//!
//! It is an OpenZeppelin `stellar-accounts` policy. The wallet attaches it to a
//! rule with one signature and keeps its address, its key and its app. From then
//! on that rule can send a limited amount a day at once. Every other call has to
//! be announced, waits in public, and is thrown away if somebody freezes the
//! wallet in the meantime. That includes removing the latch.
//!
//! One contract serves every wallet. It has no admin, no fee and no way to
//! change its code, and it never holds or moves money: it can only say no.
//!
//! A wallet talks to it through its own `execute`. Soroban does not let a
//! contract be entered twice, and signing for the wallet already enters this one.
#![no_std]

pub mod rules;
#[cfg(test)]
mod test;
mod types;

use rules::{Facts, Verdict};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, contractmeta, contracttype, panic_with_error, symbol_short, vec,
    xdr::ToXdr,
    Address, BytesN, Env, Map, Symbol, TryFromVal, Val, Vec,
};
pub use types::*;

pub const MIN_DELAY: u32 = 6;
/// About 30 days.
pub const MAX_DELAY: u32 = 518_400;
/// About a week to use an announcement once its wait is over.
pub const EXPIRY: u32 = 120_960;
pub const MAX_WAITING: u32 = 5;
pub const MAX_CALL_BYTES: u32 = 2_048;
pub const MAX_RESCUE_CALLS: u32 = 6;
const LEDGERS_PER_DAY: u32 = 17_280;
const KEEP: u32 = 120 * LEDGERS_PER_DAY;

/// What a wallet may ask of this contract with its key alone. Each checks for
/// itself what it lets through. Everything else here, `uninstall` above all, has
/// to be announced like a call to any other contract.
const OWN: [&str; 5] = ["announce", "cancel", "change", "stop_rescue", "vote"];

contractmeta!(
    key = "Description",
    val = "A daily limit, a wait and a freeze for a smart account that exists already. Unaudited."
);
contractmeta!(
    key = "source_repo",
    val = "github:m0th3rch1p/rob-this-vault"
);

#[contracttype]
enum Key {
    Wallet(Address),
}

#[contract]
pub struct LatchContract;

fn fail(e: &Env, error: LatchError) -> ! {
    panic_with_error!(e, error)
}

fn read(e: &Env, wallet: &Address) -> Option<Latch> {
    e.storage().persistent().get(&Key::Wallet(wallet.clone()))
}

fn load(e: &Env, wallet: &Address) -> Latch {
    read(e, wallet).unwrap_or_else(|| fail(e, LatchError::NotInstalled))
}

/// Persistent: an archived entry has to be restored before it can be read, so a
/// wallet never looks as if it had no latch.
fn save(e: &Env, wallet: &Address, latch: &Latch) {
    let key = Key::Wallet(wallet.clone());
    e.storage().persistent().set(&key, latch);
    e.storage()
        .persistent()
        .extend_ttl(&key, KEEP - 30 * LEDGERS_PER_DAY, KEEP);
    e.storage()
        .instance()
        .extend_ttl(KEEP - 30 * LEDGERS_PER_DAY, KEEP);
}

fn distinct<T: PartialEq + soroban_sdk::IntoVal<Env, Val> + TryFromVal<Env, Val>>(
    list: &Vec<T>,
) -> bool {
    (1..list.len()).all(|i| (0..i).all(|j| list.get_unchecked(i) != list.get_unchecked(j)))
}

fn check_settings(e: &Env, wallet: &Address, s: &Settings) {
    let valid = s.daily >= 0
        && (MIN_DELAY..=MAX_DELAY).contains(&s.delay)
        && s.token != *wallet
        && s.token != e.current_contract_address()
        && (1..=3).contains(&s.codes.len())
        && s.codes.iter().all(|k| k.to_array()[0] == 0x04)
        && distinct(&s.codes)
        // A freeze is only safe while somebody can undo it.
        && (2..=3).contains(&s.helpers.len())
        && !s.helpers.contains(wallet)
        && distinct(&s.helpers);
    if !valid {
        fail(e, LatchError::InvalidSettings);
    }
}

/// A rule as any version of the library passes it: fields are looked up by name,
/// because newer versions have more of them.
type AnyRule = Map<Symbol, Val>;

fn field<T: TryFromVal<Env, Val>>(e: &Env, rule: &AnyRule, name: &str) -> T {
    rule.get(Symbol::new(e, name))
        .and_then(|v| T::try_from_val(e, &v).ok())
        .unwrap_or_else(|| fail(e, LatchError::InvalidSettings))
}

/// A wallet that makes a call through its own `execute` signs for `execute`. What
/// counts is the call inside.
fn unwrap_execute(e: &Env, wallet: &Address, call: Call) -> Call {
    if call.contract != *wallet
        || call.function != Symbol::new(e, "execute")
        || call.args.len() != 3
    {
        return call;
    }
    let inner = (|| {
        Some(Call {
            contract: Address::try_from_val(e, &call.args.get(0)?).ok()?,
            function: Symbol::try_from_val(e, &call.args.get(1)?).ok()?,
            args: Vec::try_from_val(e, &call.args.get(2)?).ok()?,
        })
    })();
    inner.unwrap_or(call)
}

/// How much of the limited token a call sends out of the wallet, if that is all it does.
fn payment(e: &Env, latch: &Latch, wallet: &Address, call: &Call) -> Option<i128> {
    if call.contract != latch.settings.token
        || call.function != symbol_short!("transfer")
        || call.args.len() != 3
        || Address::try_from_val(e, &call.args.get(0)?).ok()? != *wallet
    {
        return None;
    }
    i128::try_from_val(e, &call.args.get(2)?).ok()
}

fn spent(e: &Env, latch: &Latch) -> Option<i128> {
    rules::spent(
        latch.spends.iter().map(|s| (s.at, s.amount)),
        e.ledger().timestamp(),
    )
}

fn counted(e: &Env, latch: &Latch) -> Vec<Spend> {
    let now = e.ledger().timestamp();
    Vec::from_iter(e, latch.spends.iter().filter(|s| rules::counts(s.at, now)))
}

/// The first announcement of exactly this call that may run now, or else any.
fn announced(e: &Env, latch: &Latch, call: &Call) -> Option<(u32, Waiting)> {
    let now = e.ledger().sequence();
    let mut found = None;
    for (i, w) in latch.waiting.iter().enumerate() {
        if w.call == *call {
            let due = now >= w.ready_at && now <= w.expires_at;
            if due || found.is_none() {
                found = Some((i as u32, w));
            }
            if due {
                break;
            }
        }
    }
    found
}

/// Gathers the facts about one call and asks the rules.
fn judge(
    e: &Env,
    latch: &Latch,
    wallet: &Address,
    context: Context,
    present: u32,
    rule: &AnyRule,
) -> (Verdict, Option<Call>) {
    // With no other policy the library asked for every signer before the latch
    // came. With another one, that policy counts them; none at all is never enough.
    let signers: Vec<Val> = field(e, rule, "signers");
    let policies: Vec<Address> = field(e, rule, "policies");
    let needed = if policies.len() > 1 {
        1
    } else {
        signers.len().max(1)
    };
    let signed = present >= needed;

    let Context::Contract(ContractContext {
        contract,
        fn_name,
        args,
    }) = context
    else {
        // Creating a contract in the wallet's name cannot be announced.
        return (
            if signed {
                Verdict::MustWait
            } else {
                Verdict::NotSigned
            },
            None,
        );
    };
    let call = unwrap_execute(
        e,
        wallet,
        Call {
            contract,
            function: fn_name,
            args,
        },
    );
    let verdict = rules::decide(Facts {
        now: e.ledger().sequence(),
        signed,
        frozen: latch.freeze != Freeze::No,
        rescue_at: latch.rescue.contains(&call).then_some(latch.rescue_at),
        own: call.contract == e.current_contract_address()
            && OWN.iter().any(|f| call.function == Symbol::new(e, f)),
        announced: announced(e, latch, &call).map(|(_, w)| (w.ready_at, w.expires_at)),
        fits: counted(e, latch).len() < rules::MAX_SPENDS
            && payment(e, latch, wallet, &call)
                .is_some_and(|amount| rules::fits(latch.settings.daily, spent(e, latch), amount)),
    });
    (verdict, Some(call))
}

/// Forgets what was waiting and who agreed to what, and voids what was signed.
fn clear(e: &Env, latch: &mut Latch) {
    latch.stamp = e.prng().gen();
    latch.waiting = Vec::new(e);
    latch.votes = Map::new(e);
    latch.rescue = Vec::new(e);
}

fn open(e: &Env, wallet: &Address, latch: &mut Latch) {
    clear(e, latch);
    latch.freeze = Freeze::No;
    Opened {
        wallet: wallet.clone(),
        settings: latch.settings.clone(),
    }
    .publish(e);
}

#[contractimpl]
impl LatchContract {
    // ---- called by the wallet's own code (OpenZeppelin's `Policy`) ---------------

    /// Attaches the latch to one rule of a wallet. A wallet has one set of settings:
    /// on a second rule they have to be the same.
    pub fn install(
        e: Env,
        install_params: Settings,
        context_rule: Map<Symbol, Val>,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let rule: u32 = field(&e, &context_rule, "id");
        let latch = match read(&e, &smart_account) {
            Some(mut latch) => {
                if latch.rules.contains(rule) || latch.settings != install_params {
                    fail(&e, LatchError::AlreadyInstalled);
                }
                latch.rules.push_back(rule);
                latch
            }
            None => {
                check_settings(&e, &smart_account, &install_params);
                Latch {
                    settings: install_params,
                    rules: vec![&e, rule],
                    freeze: Freeze::No,
                    stamp: e.prng().gen(),
                    spends: Vec::new(&e),
                    waiting: Vec::new(&e),
                    next_id: 0,
                    votes: Map::new(&e),
                    rescue: Vec::new(&e),
                    rescue_at: 0,
                }
            }
        };
        save(&e, &smart_account, &latch);
        Installed {
            wallet: smart_account,
            rule,
            settings: latch.settings,
        }
        .publish(&e);
    }

    /// Asked for every call the wallet signs under the rule. Refuses by failing.
    pub fn enforce(
        e: Env,
        context: Context,
        authenticated_signers: Vec<Val>,
        context_rule: Map<Symbol, Val>,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let mut latch = load(&e, &smart_account);
        let (verdict, call) = judge(
            &e,
            &latch,
            &smart_account,
            context,
            authenticated_signers.len(),
            &context_rule,
        );
        match (verdict, call) {
            (Verdict::Own, _) => return,
            (Verdict::Limit, Some(call)) => {
                let amount = payment(&e, &latch, &smart_account, &call).unwrap_or(0);
                let now = e.ledger().timestamp();
                latch.spends = counted(&e, &latch);
                latch.spends.push_back(Spend { at: now, amount });
                Spent {
                    wallet: smart_account.clone(),
                    amount,
                    left: rules::left(latch.settings.daily, spent(&e, &latch)),
                }
                .publish(&e);
            }
            (Verdict::Announced, Some(call)) => {
                if let Some((i, w)) = announced(&e, &latch, &call) {
                    latch.waiting.remove(i);
                    Ran {
                        wallet: smart_account.clone(),
                        id: w.id,
                    }
                    .publish(&e);
                }
            }
            (Verdict::Rescue, Some(call)) => {
                if let Some(i) = latch.rescue.first_index_of(&call) {
                    latch.rescue.remove(i);
                }
                // It has begun: only two new votes could start another one.
                latch.votes = Map::new(&e);
                // The last call completes the change of keys and opens the wallet.
                if latch.rescue.is_empty() {
                    open(&e, &smart_account, &mut latch);
                }
            }
            (Verdict::NotSigned, _) => fail(&e, LatchError::NotSigned),
            (Verdict::Frozen, _) => fail(&e, LatchError::Frozen),
            _ => fail(&e, LatchError::MustWait),
        }
        save(&e, &smart_account, &latch);
    }

    /// The question versions before 0.7 ask first. Changes nothing.
    pub fn can_enforce(
        e: Env,
        context: Context,
        authenticated_signers: Vec<Val>,
        context_rule: Map<Symbol, Val>,
        smart_account: Address,
    ) -> bool {
        read(&e, &smart_account).is_some_and(|latch| {
            judge(
                &e,
                &latch,
                &smart_account,
                context,
                authenticated_signers.len(),
                &context_rule,
            )
            .0
            .passes()
        })
    }

    /// Only reached after the wallet announced it and waited.
    pub fn uninstall(e: Env, context_rule: Map<Symbol, Val>, smart_account: Address) {
        smart_account.require_auth();
        let mut latch = load(&e, &smart_account);
        let rule: u32 = field(&e, &context_rule, "id");
        let Some(i) = latch.rules.first_index_of(rule) else {
            fail(&e, LatchError::NotInstalled);
        };
        latch.rules.remove(i);
        if latch.rules.is_empty() {
            e.storage()
                .persistent()
                .remove(&Key::Wallet(smart_account.clone()));
        } else {
            save(&e, &smart_account, &latch);
        }
        Uninstalled {
            wallet: smart_account,
            rule,
        }
        .publish(&e);
    }

    // ---- called by the wallet, through its `execute` -------------------------------

    /// Announces a call that is not allowed at once. After the wait the wallet can
    /// make exactly this call, once. `stamp` is the one [`Self::get`] shows now.
    pub fn announce(e: Env, wallet: Address, stamp: BytesN<32>, call: Call) -> u32 {
        wallet.require_auth();
        let mut latch = load(&e, &wallet);
        if latch.freeze != Freeze::No {
            fail(&e, LatchError::Frozen);
        }
        if stamp != latch.stamp {
            fail(&e, LatchError::OldStamp);
        }
        let call = unwrap_execute(&e, &wallet, call);
        if call.clone().to_xdr(&e).len() > MAX_CALL_BYTES {
            fail(&e, LatchError::CallTooLarge);
        }
        let now = e.ledger().sequence();
        latch.waiting = Vec::from_iter(&e, latch.waiting.iter().filter(|w| w.expires_at >= now));
        if latch.waiting.len() >= MAX_WAITING {
            fail(&e, LatchError::TooManyWaiting);
        }
        let id = latch.next_id;
        let ready_at = now + latch.settings.delay;
        latch.next_id += 1;
        latch.waiting.push_back(Waiting {
            id,
            call: call.clone(),
            ready_at,
            expires_at: ready_at + EXPIRY,
        });
        save(&e, &wallet, &latch);
        Announced {
            wallet,
            id,
            call,
            ready_at,
        }
        .publish(&e);
        id
    }

    pub fn cancel(e: Env, wallet: Address, id: u32) {
        wallet.require_auth();
        let mut latch = load(&e, &wallet);
        let Some(i) = latch.waiting.iter().position(|w| w.id == id) else {
            fail(&e, LatchError::NotFound);
        };
        latch.waiting.remove(i as u32);
        save(&e, &wallet, &latch);
        Cancelled { wallet, id }.publish(&e);
    }

    /// New settings. At once if a helper agreed to exactly these, and then a frozen
    /// wallet is open again. With the wallet's key alone, only after announcing it.
    pub fn change(e: Env, wallet: Address, settings: Settings) {
        wallet.require_auth();
        let mut latch = load(&e, &wallet);
        check_settings(&e, &wallet, &settings);
        let agreed = latch.votes.values().contains(Vote::Open(settings.clone()));
        if !agreed {
            if latch.freeze != Freeze::No {
                fail(&e, LatchError::Frozen);
            }
            let call = Call {
                contract: e.current_contract_address(),
                function: Symbol::new(&e, "change"),
                args: vec![
                    &e,
                    wallet.to_val(),
                    soroban_sdk::IntoVal::into_val(&settings, &e),
                ],
            };
            let now = e.ledger().sequence();
            match announced(&e, &latch, &call) {
                Some((_, w)) if now >= w.ready_at && now <= w.expires_at => {
                    Ran {
                        wallet: wallet.clone(),
                        id: w.id,
                    }
                    .publish(&e);
                }
                _ => fail(&e, LatchError::MustWait),
            }
        }
        latch.settings = settings;
        open(&e, &wallet, &mut latch);
        save(&e, &wallet, &latch);
    }

    /// The wallet's key says no to a rescue that two helpers began on their own.
    /// After a code froze the wallet, that key may be the thief's: it has no say.
    pub fn stop_rescue(e: Env, wallet: Address) {
        wallet.require_auth();
        let mut latch = load(&e, &wallet);
        if latch.freeze != Freeze::ByHelpers {
            fail(&e, LatchError::NotYours);
        }
        open(&e, &wallet, &mut latch);
        save(&e, &wallet, &latch);
    }

    // ---- called by other people ------------------------------------------------------

    /// Freezes the wallet with one of its codes, from any device. `signature` is
    /// ECDSA-SHA256 over [`Self::challenge`].
    pub fn freeze(e: Env, wallet: Address, code: BytesN<65>, signature: BytesN<64>) {
        let mut latch = load(&e, &wallet);
        let Some(i) = latch.settings.codes.first_index_of(&code) else {
            fail(&e, LatchError::UnknownCode);
        };
        let challenge = Self::challenge(e.clone(), wallet.clone());
        e.crypto()
            .secp256r1_verify(&code, &e.crypto().sha256(&challenge.into()), &signature);
        if latch.freeze == Freeze::No {
            clear(&e, &mut latch);
        }
        // From now on the wallet's key alone cannot stop a rescue that is running.
        latch.freeze = Freeze::ByCode(i);
        save(&e, &wallet, &latch);
        Frozen {
            wallet,
            by: latch.freeze,
        }
        .publish(&e);
    }

    /// The 32 bytes a code signs to freeze this wallet now.
    pub fn challenge(e: Env, wallet: Address) -> BytesN<32> {
        let latch = load(&e, &wallet);
        let message = (
            Symbol::new(&e, "latch_freeze"),
            e.ledger().network_id(),
            e.current_contract_address(),
            wallet,
            latch.stamp,
        );
        e.crypto().sha256(&message.to_xdr(&e)).to_bytes()
    }

    /// One helper's vote. The second equal vote for a rescue freezes the wallet and
    /// starts the wait.
    pub fn vote(e: Env, helper: Address, wallet: Address, vote: Vote) {
        helper.require_auth();
        let mut latch = load(&e, &wallet);
        if !latch.settings.helpers.contains(&helper) {
            fail(&e, LatchError::NotAHelper);
        }
        if let Vote::Rescue(calls) = &vote {
            let [add, remove] = ["add_signer", "remove_signer"].map(|f| Symbol::new(&e, f));
            let valid = (1..=MAX_RESCUE_CALLS).contains(&calls.len())
                && calls
                    .iter()
                    .all(|c| c.contract == wallet && (c.function == add || c.function == remove))
                && calls.clone().to_xdr(&e).len() <= MAX_CALL_BYTES;
            if !valid {
                fail(&e, LatchError::InvalidRescue);
            }
        }
        latch.votes.set(helper, vote.clone());
        if let Vote::Rescue(calls) = vote.clone() {
            let votes = latch.votes.values().iter().filter(|v| *v == vote).count();
            // A repeated vote does not start the wait again.
            if votes == 2 && latch.rescue != calls {
                let ready_at = e.ledger().sequence() + 2 * latch.settings.delay;
                if latch.freeze == Freeze::No {
                    clear(&e, &mut latch);
                    latch.freeze = Freeze::ByHelpers;
                    Frozen {
                        wallet: wallet.clone(),
                        by: latch.freeze,
                    }
                    .publish(&e);
                }
                latch.rescue = calls;
                latch.rescue_at = ready_at;
                RescueStarted {
                    wallet: wallet.clone(),
                    ready_at,
                }
                .publish(&e);
            }
        }
        save(&e, &wallet, &latch);
    }

    // ---- reading ---------------------------------------------------------------------

    /// Everything about a wallet's latch, or nothing when it has none.
    pub fn get(e: Env, wallet: Address) -> Option<Latch> {
        read(&e, &wallet)
    }

    /// What the wallet's key can send at once right now.
    pub fn left(e: Env, wallet: Address) -> i128 {
        let latch = load(&e, &wallet);
        if latch.freeze != Freeze::No || counted(&e, &latch).len() >= rules::MAX_SPENDS {
            return 0;
        }
        rules::left(latch.settings.daily, spent(&e, &latch))
    }
}
