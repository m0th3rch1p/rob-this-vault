//! Panic freeze. While frozen, no key can move funds or change settings on its
//! own, including the owner: a thief holding the phone must not get past a
//! freeze. The way out is owner plus a second factor, or a completed recovery.
//!
//! Every freeze wipes the queue and the session keys, so nothing a thief
//! prepared earlier survives it.

use soroban_sdk::Env;

use crate::{
    errors::VaultError,
    events::{FrozenChanged, SettingsChanged},
    keys::{self, DataKey},
    queue, session,
    types::{FreezeKind, Key},
};

pub fn kind(e: &Env) -> FreezeKind {
    keys::get(e, &DataKey::Freeze).unwrap_or(FreezeKind::None)
}

pub fn is_frozen(e: &Env) -> bool {
    kind(e) != FreezeKind::None
}

pub fn require_unfrozen(e: &Env) -> Result<(), VaultError> {
    if is_frozen(e) {
        Err(VaultError::Frozen)
    } else {
        Ok(())
    }
}

pub fn apply(e: &Env, kind: FreezeKind) {
    let frozen = kind != FreezeKind::None;
    // Only on a change between open and frozen. Redrawing on a repeated panic
    // would let the holder of the panic code void the owner's signatures at will.
    if frozen != is_frozen(e) {
        keys::draw_auth_epoch(e);
    }
    e.storage().instance().set(&DataKey::Freeze, &kind);
    if frozen {
        queue::wipe(e);
        session::clear(e);
    }
    FrozenChanged { frozen }.publish(e);
}

pub fn set_frozen(e: &Env, frozen: bool) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    if frozen {
        // Without a second factor nobody could ever unfreeze.
        if keys::second_factors(e).is_empty() {
            return Err(VaultError::NoUnfreezePath);
        }
        apply(e, FreezeKind::Panic);
    } else {
        if crate::recovery::pending(e).is_some() {
            return Err(VaultError::RecoveryPending);
        }
        apply(e, FreezeKind::None);
    }
    Ok(())
}

pub fn remove_freeze_key(e: &Env, key: Key) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    keys::remove_freeze_slot(e, &key.public_key)?;
    SettingsChanged {}.publish(e);
    Ok(())
}

#[cfg(test)]
mod tests {
    include!("tests_freeze.rs");
}
