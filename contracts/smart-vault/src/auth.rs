//! `__check_auth`: OpenZeppelin decides whether the signatures satisfy the
//! selected context rules; then each context is restricted by the rule's role.
//!
//! | Role       | Signers                 | May authorize                                   |
//! |------------|-------------------------|-------------------------------------------------|
//! | Owner      | owner                   | the listed owner calls; a capped token transfer |
//! | Unfreeze   | owner + 1 second factor | unfreeze, remove a freeze key, cosigned veto    |
//! | Freeze     | a freeze key            | `set_frozen(true)`                              |
//! | Recovery   | recovery key            | `initiate_recovery(RecoveryKey, ..)`            |
//! | Guardians  | 2 guardians             | `initiate_recovery(Guardians(i, j), ..)`        |
//! | (session)  | a session key           | capped `token.transfer` to listed destinations  |

use soroban_sdk::{
    auth::{Context, ContractContext},
    crypto::Hash,
    Bytes, BytesN, Env, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{do_check_auth, AuthPayload};

use crate::{errors::VaultError, freeze, keys, policy, session, types::*};

/// Everything the owner key may ask of the vault on its own. Anything not here
/// needs another signature, a delay (the queue) or nobody's signature at all.
const OWNER_CALLS: [&str; 6] = [
    "queue_transfer",
    "queue_change",
    "cancel_queued",
    "lower_daily_cap",
    "revoke_session",
    "enroll_protection",
];

pub fn check(
    e: &Env,
    signature_payload: &Hash<32>,
    signatures: &AuthPayload,
    auth_contexts: &Vec<Context>,
) -> Result<(), VaultError> {
    // What the signers signed is bound to the current epoch, so signatures from
    // before the last freeze was left do not verify.
    let mut bound = Bytes::from(keys::auth_epoch(e));
    bound.extend_from_array(&signature_payload.to_array());
    // Traps with an OpenZeppelin error on any signature, signer, rule type,
    // expiry or length problem.
    do_check_auth(e, &e.crypto().sha256(&bound), signatures, auth_contexts)
        .map_err(|_| VaultError::UnknownRule)?;

    let roles = keys::roles(e);
    for (i, context) in auth_contexts.iter().enumerate() {
        let rule_id = signatures.context_rule_ids.get_unchecked(i as u32);
        match roles.get(rule_id) {
            Some(role) => restrict(e, &role, &context)?,
            None => session::authorize(e, rule_id, &context)?,
        }
    }
    Ok(())
}

/// The function name and arguments, if the context calls this vault.
fn own_call(e: &Env, context: &Context) -> Option<(Symbol, Vec<Val>)> {
    match context {
        Context::Contract(ContractContext {
            contract,
            fn_name,
            args,
        }) if *contract == e.current_contract_address() => Some((fn_name.clone(), args.clone())),
        _ => None,
    }
}

fn first_arg<T: TryFromVal<Env, Val>>(e: &Env, args: &Vec<Val>) -> Option<T> {
    T::try_from_val(e, &args.get(0)?).ok()
}

fn restrict(e: &Env, role: &Role, context: &Context) -> Result<(), VaultError> {
    let call = own_call(e, context);
    let is = |name: &str| {
        call.as_ref()
            .is_some_and(|(f, _)| *f == Symbol::new(e, name))
    };
    let frozen_arg = || {
        call.as_ref()
            .and_then(|(_, args)| first_arg::<bool>(e, args))
    };

    let allowed = match role {
        Role::Owner => return restrict_owner(e, context, &call),
        Role::Unfreeze(factor) => {
            (is("set_frozen") && frozen_arg() == Some(false))
                || is("remove_freeze_key")
                // The co-signer named in the call must be the one who signed.
                || (is("veto_recovery_cosigned")
                    && call
                        .as_ref()
                        .and_then(|(_, args)| first_arg::<BytesN<65>>(e, args))
                        .as_ref()
                        == Some(factor))
        }
        Role::Freeze => is("set_frozen") && frozen_arg() == Some(true),
        Role::Recovery => is_initiate(e, &call, Initiator::RecoveryKey),
        Role::Guardians(i, j) => is_initiate(e, &call, Initiator::Guardians(*i, *j)),
    };
    if allowed {
        return Ok(());
    }
    Err(match role {
        Role::Freeze => VaultError::UnauthorizedFreezeOnlyRule,
        Role::Unfreeze(_) => VaultError::UnauthorizedUnfreezeRule,
        _ => VaultError::UnauthorizedRecoveryRule,
    })
}

/// The owner key is assumed to be the one a thief holds. While frozen it can
/// only panic again or try to veto; otherwise it can make the listed vault
/// calls, or one capped transfer. Contract creation and every other external
/// call are refused.
fn restrict_owner(
    e: &Env,
    context: &Context,
    call: &Option<(Symbol, Vec<Val>)>,
) -> Result<(), VaultError> {
    let frozen = freeze::is_frozen(e);
    if let Some((name, args)) = call {
        let is = |n: &str| *name == Symbol::new(e, n);
        let panics = is("set_frozen") && first_arg::<bool>(e, args) == Some(true);
        if panics || is("veto_recovery") {
            return Ok(());
        }
        if frozen {
            return Err(VaultError::Frozen);
        }
        return if OWNER_CALLS.iter().any(|n| is(n)) {
            Ok(())
        } else {
            Err(VaultError::OwnerExternalCallBlocked)
        };
    }
    if frozen {
        return Err(VaultError::Frozen);
    }
    policy::authorize_owner_transfer(e, context)
}

/// The credential named in the call must be the one that signed.
fn is_initiate(e: &Env, call: &Option<(Symbol, Vec<Val>)>, expected: Initiator) -> bool {
    call.as_ref().is_some_and(|(f, args)| {
        *f == Symbol::new(e, "initiate_recovery")
            && first_arg::<Initiator>(e, args) == Some(expected)
    })
}
