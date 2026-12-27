//! The timelock queue. Anything that moves more than the cap, or makes the vault
//! weaker, waits `transfer_delay_ledgers` in public, where a panic freeze wipes
//! it. After the wait anyone may execute it.

use soroban_sdk::{token::TokenClient, Address, Env, Map};

use crate::{
    errors::VaultError,
    events::{
        ChangeExecuted, ChangeQueued, QueueWiped, QueuedCancelled, SettingsChanged,
        TransferExecuted, TransferQueued,
    },
    freeze, keys,
    keys::DataKey,
    policy, protection, session,
    types::{Change, Queue, QueuedChange, QueuedTransfer},
};

/// Per kind.
pub const MAX_QUEUED: u32 = 5;
/// About a week to execute an item once it is due.
pub const QUEUE_EXPIRY_LEDGERS: u32 = 120_960;

pub fn get(e: &Env) -> Queue {
    keys::get(e, &DataKey::Queue).unwrap_or_else(|| Queue {
        transfers: Map::new(e),
        changes: Map::new(e),
    })
}

fn save(e: &Env, queue: &Queue) {
    e.storage().instance().set(&DataKey::Queue, queue);
}

/// Drops everything that is waiting. Ids are never reused.
pub fn wipe(e: &Env) {
    let queue = get(e);
    if !queue.transfers.is_empty() || !queue.changes.is_empty() {
        e.storage().instance().remove(&DataKey::Queue);
        QueueWiped {}.publish(e);
    }
}

fn next_id(e: &Env) -> Result<u32, VaultError> {
    let id: u32 = e
        .storage()
        .instance()
        .get(&DataKey::NextQueueId)
        .unwrap_or(0);
    let next = id.checked_add(1).ok_or(VaultError::Overflow)?;
    e.storage().instance().set(&DataKey::NextQueueId, &next);
    Ok(id)
}

/// Expired items must not hold a slot.
fn prune(e: &Env, queue: &mut Queue) {
    let now = e.ledger().sequence();
    for (id, item) in queue.transfers.iter() {
        if item.expires_at_ledger < now {
            queue.transfers.remove(id);
            QueuedCancelled { id }.publish(e);
        }
    }
    for (id, item) in queue.changes.iter() {
        if item.expires_at_ledger < now {
            queue.changes.remove(id);
            QueuedCancelled { id }.publish(e);
        }
    }
}

/// `(executable_at, expires_at)` for an item queued now.
fn schedule(e: &Env) -> Result<(u32, u32), VaultError> {
    let executable_at = e
        .ledger()
        .sequence()
        .checked_add(policy::get(e).transfer_delay_ledgers)
        .ok_or(VaultError::Overflow)?;
    let expires_at = executable_at
        .checked_add(QUEUE_EXPIRY_LEDGERS)
        .ok_or(VaultError::Overflow)?;
    Ok((executable_at, expires_at))
}

fn require_due(e: &Env, executable_at: u32, expires_at: u32) -> Result<(), VaultError> {
    let now = e.ledger().sequence();
    if now < executable_at {
        return Err(VaultError::TimelockNotExpired);
    }
    if now > expires_at {
        return Err(VaultError::QueuedItemExpired);
    }
    Ok(())
}

fn require_owner(e: &Env) -> Result<(), VaultError> {
    e.current_contract_address().require_auth();
    freeze::require_unfrozen(e)
}

pub fn queue_transfer(
    e: &Env,
    token: Address,
    to: Address,
    amount: i128,
) -> Result<u32, VaultError> {
    require_owner(e)?;
    if amount <= 0 {
        return Err(VaultError::InvalidAmount);
    }
    if token == e.current_contract_address() {
        return Err(VaultError::OwnerExternalCallBlocked);
    }
    let mut queue = get(e);
    prune(e, &mut queue);
    if queue.transfers.len() >= MAX_QUEUED {
        return Err(VaultError::QueueFull);
    }
    let (executable_at_ledger, expires_at_ledger) = schedule(e)?;
    let id = next_id(e)?;
    queue.transfers.set(
        id,
        QueuedTransfer {
            token: token.clone(),
            to: to.clone(),
            amount,
            executable_at_ledger,
            expires_at_ledger,
        },
    );
    save(e, &queue);
    TransferQueued {
        id,
        token,
        to,
        amount,
        executable_at_ledger,
    }
    .publish(e);
    Ok(id)
}

/// Needs no signature: the owner approved it when it was queued, and the delay
/// is the protection.
pub fn execute_transfer(e: &Env, id: u32) -> Result<(), VaultError> {
    freeze::require_unfrozen(e)?;
    let mut queue = get(e);
    let item = queue
        .transfers
        .get(id)
        .ok_or(VaultError::QueuedItemNotFound)?;
    require_due(e, item.executable_at_ledger, item.expires_at_ledger)?;
    queue.transfers.remove(id);
    save(e, &queue);
    TokenClient::new(e, &item.token).transfer(
        &e.current_contract_address(),
        &item.to,
        &item.amount,
    );
    TransferExecuted { id }.publish(e);
    Ok(())
}

/// Whether `change` can be applied to the vault as it is now.
fn check(e: &Env, change: &Change) -> Result<(), VaultError> {
    match change {
        Change::SetRecoveryKey(k) => {
            protection::check_recovery_key(e, k)?;
            protection::check_queued_factor(e, k)
        }
        Change::SetGuardians(k) => {
            protection::check_guardians(e, k)?;
            protection::check_queued_factor(e, k)
        }
        Change::AddFreezeKey(k) => protection::check_freeze_key(e, k),
        Change::RemoveFreezeKey(k) => protection::check_queued_freeze_removal(e, k),
        Change::RaiseDailyCap(cap) => policy::check_raise(e, *cap),
        Change::AddSession(grant) => session::check(e, grant),
        Change::SetOracle(_) => Ok(()),
    }
}

fn apply(e: &Env, change: Change) -> Result<(), VaultError> {
    match change {
        Change::SetRecoveryKey(k) => protection::set_recovery_key(e, k),
        Change::SetGuardians(k) => protection::set_guardians(e, k),
        Change::AddFreezeKey(k) => protection::add_freeze_key(e, k),
        Change::RemoveFreezeKey(k) => {
            keys::remove_freeze_slot(e, &k)?;
            SettingsChanged {}.publish(e);
            Ok(())
        }
        Change::RaiseDailyCap(cap) => {
            policy::check_raise(e, cap)?;
            policy::apply_cap(e, cap);
            Ok(())
        }
        Change::AddSession(grant) => session::add(e, grant).map(|_| ()),
        Change::SetOracle(oracle) => {
            keys::set_oracle(e, &oracle);
            Ok(())
        }
    }
}

pub fn queue_change(e: &Env, change: Change) -> Result<u32, VaultError> {
    require_owner(e)?;
    check(e, &change)?;
    let mut queue = get(e);
    prune(e, &mut queue);
    if queue.changes.len() >= MAX_QUEUED {
        return Err(VaultError::QueueFull);
    }
    let (executable_at_ledger, expires_at_ledger) = schedule(e)?;
    let id = next_id(e)?;
    queue.changes.set(
        id,
        QueuedChange {
            change,
            executable_at_ledger,
            expires_at_ledger,
        },
    );
    save(e, &queue);
    ChangeQueued {
        id,
        executable_at_ledger,
    }
    .publish(e);
    Ok(id)
}

/// Needs no signature, like [`execute_transfer`]. A change that no longer makes
/// sense fails and stays queued until it is cancelled or expires.
pub fn execute_change(e: &Env, id: u32) -> Result<(), VaultError> {
    freeze::require_unfrozen(e)?;
    let mut queue = get(e);
    let item = queue
        .changes
        .get(id)
        .ok_or(VaultError::QueuedItemNotFound)?;
    require_due(e, item.executable_at_ledger, item.expires_at_ledger)?;
    queue.changes.remove(id);
    save(e, &queue);
    check(e, &item.change)?;
    apply(e, item.change)?;
    ChangeExecuted { id }.publish(e);
    Ok(())
}

pub fn cancel(e: &Env, id: u32) -> Result<(), VaultError> {
    require_owner(e)?;
    let mut queue = get(e);
    if queue.transfers.contains_key(id) {
        queue.transfers.remove(id);
    } else if queue.changes.contains_key(id) {
        queue.changes.remove(id);
    } else {
        return Err(VaultError::QueuedItemNotFound);
    }
    save(e, &queue);
    QueuedCancelled { id }.publish(e);
    Ok(())
}
