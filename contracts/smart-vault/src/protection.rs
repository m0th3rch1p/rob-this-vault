//! Rules for changing who protects the vault: the recovery key, the guardians
//! and the freeze keys. Each change has a `check`, used when it is queued and
//! again when it is applied.

use soroban_sdk::{BytesN, Env, Vec};

use crate::{
    errors::VaultError,
    events::SettingsChanged,
    keys::{self, DataKey},
    types::{Key, Protection},
};

pub const MAX_FREEZE_KEYS: u32 = 3;

/// A freeze key is only safe while somebody can undo what it does.
fn require_factor_left(e: &Env, recovery: bool, guardians: bool) -> Result<(), VaultError> {
    if !recovery && !guardians && !keys::freeze_slots(e).is_empty() {
        return Err(VaultError::NoUnfreezePath);
    }
    Ok(())
}

/// Setting the current recovery key again changes nothing.
fn is_current_recovery_key(e: &Env, key: &Key) -> bool {
    keys::recovery_slot(e).is_some_and(|slot| slot.key == *key)
}

pub fn check_recovery_key(e: &Env, keys_wanted: &Vec<Key>) -> Result<(), VaultError> {
    if keys_wanted.len() > 1 {
        return Err(VaultError::InvalidPolicy);
    }
    match keys_wanted.get(0) {
        Some(key) if is_current_recovery_key(e, &key) => Ok(()),
        Some(key) => keys::require_unused(e, &key),
        None => require_factor_left(e, false, !keys::guardians(e).is_empty()),
    }
}

pub fn set_recovery_key(e: &Env, keys_wanted: Vec<Key>) -> Result<(), VaultError> {
    check_recovery_key(e, &keys_wanted)?;
    let key = keys_wanted.get(0);
    if !key.as_ref().is_some_and(|k| is_current_recovery_key(e, k)) {
        keys::put_recovery_key(e, key);
        factors_changed(e);
    }
    Ok(())
}

pub fn check_guardians(e: &Env, guardians: &Vec<Key>) -> Result<(), VaultError> {
    match guardians.len() {
        0 => return require_factor_left(e, keys::recovery_slot(e).is_some(), false),
        3 => {}
        _ => return Err(VaultError::GuardianCount),
    }
    for i in 0..guardians.len() {
        let key = guardians.get_unchecked(i);
        keys::require_unused_as_guardian(e, &key)?;
        for j in i + 1..guardians.len() {
            if guardians.get_unchecked(j).public_key == key.public_key {
                return Err(VaultError::KeyInUse);
            }
        }
    }
    Ok(())
}

pub fn set_guardians(e: &Env, guardians: Vec<Key>) -> Result<(), VaultError> {
    check_guardians(e, &guardians)?;
    keys::put_guardians(e, guardians);
    factors_changed(e);
    Ok(())
}

pub fn check_freeze_key(e: &Env, key: &Key) -> Result<(), VaultError> {
    if keys::second_factors(e).is_empty() {
        return Err(VaultError::NoUnfreezePath);
    }
    if keys::freeze_slots(e).len() >= MAX_FREEZE_KEYS {
        return Err(VaultError::FreezeKeyLimit);
    }
    keys::require_unused(e, key)
}

pub fn add_freeze_key(e: &Env, key: Key) -> Result<(), VaultError> {
    check_freeze_key(e, &key)?;
    keys::add_freeze_slot(e, key);
    SettingsChanged {}.publish(e);
    Ok(())
}

/// The queue cannot add the first second factor to a vault with no freeze key:
/// that is `enroll_protection`'s job, which takes both at once.
pub fn check_queued_factor(e: &Env, wanted: &Vec<Key>) -> Result<(), VaultError> {
    if !wanted.is_empty() && keys::second_factors(e).is_empty() && keys::freeze_slots(e).is_empty()
    {
        return Err(VaultError::FreezeKeyRequired);
    }
    Ok(())
}

/// The queue cannot take the last freeze key from a protected vault. (Owner
/// plus a factor can, at once: the way out of a stolen code. They should add a
/// new one right after.)
pub fn check_queued_freeze_removal(e: &Env, public_key: &BytesN<65>) -> Result<(), VaultError> {
    let slots = keys::freeze_slots(e);
    if !slots.iter().any(|slot| &slot.key.public_key == public_key) {
        return Err(VaultError::FreezeKeyNotFound);
    }
    if slots.len() == 1 && !keys::second_factors(e).is_empty() {
        return Err(VaultError::FreezeKeyRequired);
    }
    Ok(())
}

/// A new recovery key or new guardians give a fresh start: an old wait does not
/// apply to them. A new freeze key leaves it running.
fn factors_changed(e: &Env) {
    e.storage().instance().remove(&DataKey::RetryAfter);
    SettingsChanged {}.publish(e);
}

/// Enrolls everything at once. Used by the constructor and, while there is no
/// second factor at all, by the owner.
fn enroll(e: &Env, protection: Protection) -> Result<(), VaultError> {
    if !protection.recovery_key.is_empty() {
        set_recovery_key(e, protection.recovery_key)?;
    }
    if !protection.guardians.is_empty() {
        set_guardians(e, protection.guardians)?;
    }
    for key in protection.freeze_keys.iter() {
        add_freeze_key(e, key)?;
    }
    // Without a panic the owner key alone can stop every recovery.
    if !keys::second_factors(e).is_empty() && keys::freeze_slots(e).is_empty() {
        return Err(VaultError::FreezeKeyRequired);
    }
    Ok(())
}

pub fn enroll_at_birth(e: &Env, protection: Protection) -> Result<(), VaultError> {
    enroll(e, protection)
}

/// Instant, because while the vault has no second factor the owner key is all
/// there is and a delay would protect nothing that was protected before.
pub fn enroll_protection(e: &Env, protection: Protection) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    crate::freeze::require_unfrozen(e)?;
    if !keys::second_factors(e).is_empty() {
        return Err(VaultError::AlreadyProtected);
    }
    if protection.recovery_key.is_empty() && protection.guardians.is_empty() {
        return Err(VaultError::NoUnfreezePath);
    }
    enroll(e, protection)
}
