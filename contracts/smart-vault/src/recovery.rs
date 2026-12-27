//! Timelocked recovery: the recovery key or 2-of-3 guardians propose a new
//! owner, the vault freezes, and after `recovery_delay_ledgers` anyone can
//! finish it.
//!
//! The owner key may be in a thief's hand, so its power to stop a recovery is
//! limited:
//!
//! * After a panic freeze, the owner alone cannot veto if a second factor
//!   exists that did not start the recovery.
//! * A veto by the owner alone never removes the last second factor, and it
//!   locks instant spending for one transfer delay.
//! * A veto co-signed by an independent factor revokes the initiating
//!   credential, or makes it wait if it is the only second factor.

use soroban_sdk::{contractclient, symbol_short, xdr::ToXdr, Bytes, BytesN, Env, Vec};

use crate::{
    errors::VaultError,
    events::{RecoveryFinalized, RecoveryStarted, RecoveryVetoed},
    freeze,
    keys::{self, DataKey},
    policy, queue,
    types::{FreezeKind, Initiator, Key, PendingRecovery},
};

#[contractclient(name = "ProofClient")]
#[allow(dead_code)]
trait ProofVerifier {
    fn verify(e: Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool;
}

pub fn pending(e: &Env) -> Option<PendingRecovery> {
    let mut pending: PendingRecovery = keys::get(e, &DataKey::Pending)?;
    pending.hold_freeze = freeze::kind(e) == FreezeKind::Panic;
    Some(pending)
}

pub fn challenge(e: &Env, new_owner: &Key) -> BytesN<32> {
    let message = (
        symbol_short!("recover"),
        e.current_contract_address(),
        new_owner.clone(),
    )
        .to_xdr(e);
    e.crypto().sha256(&message).to_bytes()
}

pub fn initiate(
    e: &Env,
    initiator: Initiator,
    new_owner: Key,
    possession_proof: Bytes,
) -> Result<(), VaultError> {
    // `__check_auth` ties `initiator` to the signatures.
    e.current_contract_address().require_auth();
    if pending(e).is_some() {
        return Err(VaultError::RecoveryAlreadyPending);
    }
    keys::require_unused(e, &new_owner)?;
    if keys::get(e, &DataKey::RetryAfter).is_some_and(|at: u32| e.ledger().sequence() < at) {
        return Err(VaultError::RecoveryTooSoon);
    }
    // Traps unless the new key can actually sign, so a typo cannot brick the vault.
    ProofClient::new(e, &keys::verifier(e, new_owner.kind)).verify(
        &challenge(e, &new_owner).into(),
        &new_owner.public_key.clone().into(),
        &possession_proof,
    );

    let now = e.ledger().sequence();
    let executable_at_ledger = now
        .checked_add(policy::get(e).recovery_delay_ledgers)
        .ok_or(VaultError::Overflow)?;
    e.storage().instance().set(
        &DataKey::Pending,
        &PendingRecovery {
            new_owner: new_owner.clone(),
            initiator: initiator.clone(),
            initiated_at_ledger: now,
            executable_at_ledger,
            // Filled in from the freeze state when read.
            hold_freeze: false,
        },
    );
    // A panic freeze stays a panic freeze. Either way the queue is wiped.
    let kind = match freeze::kind(e) {
        FreezeKind::Panic => FreezeKind::Panic,
        _ => FreezeKind::RecoveryAuto,
    };
    freeze::apply(e, kind);
    RecoveryStarted {
        new_owner,
        initiator,
        executable_at_ledger,
    }
    .publish(e);
    Ok(())
}

/// The second factor that did not take part in starting this recovery.
fn is_independent(e: &Env, initiator: &Initiator, factor: &BytesN<65>) -> bool {
    let is_recovery_key = keys::recovery_slot(e).is_some_and(|s| s.key.public_key == *factor);
    let guardian = keys::guardians(e)
        .iter()
        .position(|k| k.public_key == *factor)
        .map(|i| i as u32);
    match initiator {
        Initiator::RecoveryKey => guardian.is_some(),
        Initiator::Guardians(i, j) => {
            is_recovery_key || guardian.is_some_and(|g| g != *i && g != *j)
        }
    }
}

/// Whether any independent factor is enrolled. Guardians come as a set of
/// three, so two of them always leave a third.
fn has_independent_factor(e: &Env, initiator: &Initiator) -> bool {
    match initiator {
        Initiator::RecoveryKey => !keys::guardians(e).is_empty(),
        Initiator::Guardians(_, _) => true,
    }
}

/// Removes and permanently revokes whatever started the recovery. For guardians
/// the whole set is removed and the two who signed are revoked.
fn revoke_initiator(e: &Env, initiator: &Initiator) {
    match initiator {
        Initiator::RecoveryKey => {
            if let Some(slot) = keys::recovery_slot(e) {
                keys::revoke(e, &slot.key);
                keys::put_recovery_key(e, None);
            }
        }
        Initiator::Guardians(i, j) => {
            let guardians = keys::guardians(e);
            for index in [*i, *j] {
                if let Some(key) = guardians.get(index) {
                    keys::revoke(e, &key);
                }
            }
            keys::put_guardians(e, Vec::new(e));
        }
    }
}

/// The owner key alone. See the module rules.
pub fn veto(e: &Env) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    let pending = pending(e).ok_or(VaultError::NoPendingRecovery)?;
    let panic = freeze::kind(e) == FreezeKind::Panic;
    if panic && has_independent_factor(e, &pending.initiator) {
        return Err(VaultError::SoloVetoBlocked);
    }
    e.storage().instance().remove(&DataKey::Pending);

    // Under a panic freeze we only get here with a single factor, which stays.
    let factor_remains = match pending.initiator {
        Initiator::RecoveryKey => !keys::guardians(e).is_empty(),
        Initiator::Guardians(_, _) => keys::recovery_slot(e).is_some(),
    };
    let credential_revoked = !panic && factor_remains;
    if credential_revoked {
        revoke_initiator(e, &pending.initiator);
    } else {
        // Half a transfer delay: shorter than any queued drain, so the real
        // owner can always start again (and wipe the queue) first.
        let wait = policy::get(e).transfer_delay_ledgers / 2;
        let at = e.ledger().sequence().saturating_add(wait);
        e.storage().instance().set(&DataKey::RetryAfter, &at);
    }
    if !panic {
        policy::start_lockdown(e);
        freeze::apply(e, FreezeKind::None);
    }
    RecoveryVetoed {
        initiator: pending.initiator,
        credential_revoked,
        frozen: panic,
    }
    .publish(e);
    Ok(())
}

/// Owner plus an independent factor. `__check_auth` ties `cosigner` to the
/// signature; here it only has to be independent of the recovery.
///
/// The initiating credential is revoked, unless it is the only second factor
/// there is: then the guardians stay and cannot start again for two transfer
/// delays, which is time to queue and execute their replacements before they
/// could wipe the queue again.
pub fn veto_cosigned(e: &Env, cosigner: BytesN<65>) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    let pending = pending(e).ok_or(VaultError::NoPendingRecovery)?;
    if !is_independent(e, &pending.initiator, &cosigner) {
        return Err(VaultError::CosignerNotIndependent);
    }
    e.storage().instance().remove(&DataKey::Pending);
    // A recovery key is only ever vetoed with a guardian, who stays.
    let credential_revoked = match pending.initiator {
        Initiator::RecoveryKey => true,
        Initiator::Guardians(_, _) => keys::recovery_slot(e).is_some(),
    };
    if credential_revoked {
        e.storage().instance().remove(&DataKey::RetryAfter);
        revoke_initiator(e, &pending.initiator);
    } else {
        let wait = policy::get(e).transfer_delay_ledgers.saturating_mul(2);
        let at = e.ledger().sequence().saturating_add(wait);
        e.storage().instance().set(&DataKey::RetryAfter, &at);
    }
    freeze::apply(e, FreezeKind::None);
    RecoveryVetoed {
        initiator: pending.initiator,
        credential_revoked,
        frozen: false,
    }
    .publish(e);
    Ok(())
}

pub fn finalize(e: &Env) -> Result<(), VaultError> {
    let pending = pending(e).ok_or(VaultError::NoPendingRecovery)?;
    if e.ledger().sequence() < pending.executable_at_ledger {
        return Err(VaultError::TimelockNotExpired);
    }
    e.storage().instance().remove(&DataKey::Pending);
    e.storage().instance().remove(&DataKey::RetryAfter);
    keys::rotate_owner(e, pending.new_owner.clone());
    queue::wipe(e);
    policy::reset(e);
    freeze::apply(e, FreezeKind::None);
    RecoveryFinalized {
        new_owner: pending.new_owner,
    }
    .publish(e);
    Ok(())
}

#[cfg(test)]
mod tests {
    include!("tests_recovery.rs");
}
