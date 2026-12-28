//! Smart Vault: a self-custodial Soroban smart account.
//!
//! Signature verification and context-rule matching are OpenZeppelin
//! `stellar-accounts`. This crate then only *restricts* what each rule may do
//! (see [`auth`]); it never grants anything OpenZeppelin refused.
//!
//! The owner key alone can only move a capped amount per day. Everything larger,
//! and every change that weakens the vault, waits in a public queue that a panic
//! freeze wipes. There is no admin key and no upgrade entry point.
#![no_std]

mod auth;
mod errors;
mod events;
mod freeze;
mod keys;
mod oracle;
mod policy;
mod protection;
mod queue;
mod recovery;
mod session;
mod types;

#[cfg(test)]
mod golden;
#[cfg(test)]
mod test;
#[cfg(test)]
mod test_utils;
#[cfg(test)]
mod tests_attacks;
#[cfg(test)]
mod tests_invariants;
#[cfg(test)]
mod tests_matrix;
#[cfg(test)]
mod tests_presigned;
#[cfg(test)]
mod tests_random;
#[cfg(test)]
mod tests_redteam;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    Address, Bytes, BytesN, Env, Map, Vec,
};
use stellar_accounts::smart_account::AuthPayload;

pub use errors::VaultError;
pub use events::*;
pub use oracle::{Asset, PriceData, MAX_DEVIATION_BPS, MAX_PRICE_AGE_SECS};
pub use policy::{
    MAX_DELAY_LEDGERS, MAX_SPENDS_PER_WINDOW, MIN_DELAY_LEDGERS, PRODUCTION_RECOVERY_DELAY,
    PRODUCTION_TRANSFER_DELAY, SPEND_WINDOW_SECS,
};
pub use protection::MAX_FREEZE_KEYS;
pub use queue::{MAX_QUEUED, QUEUE_EXPIRY_LEDGERS};
pub use session::{MAX_DESTINATIONS, MAX_SESSIONS, MAX_SESSION_LEDGERS};
pub use types::*;

#[contract]
pub struct SmartVault;

#[contractimpl]
impl SmartVault {
    /// Deploys the vault. All arguments decide who controls the funds, so a
    /// client must read them back with `get_config` before funding.
    pub fn __constructor(
        e: Env,
        owner: Key,
        verifiers: Verifiers,
        oracle: OracleConfig,
        policy: Policy,
        protection: Protection,
    ) {
        keys::init(&e, owner, verifiers, oracle, policy, protection);
    }

    // ---- timelock queue ---------------------------------------------------

    /// Owner only, while not frozen. Returns the id to execute or cancel.
    pub fn queue_transfer(
        e: Env,
        token: Address,
        to: Address,
        amount: i128,
    ) -> Result<u32, VaultError> {
        queue::queue_transfer(&e, token, to, amount)
    }

    /// Anyone, once the delay has passed and while not frozen.
    pub fn execute_transfer(e: Env, id: u32) -> Result<(), VaultError> {
        queue::execute_transfer(&e, id)
    }

    /// Owner only, while not frozen. For anything that weakens the vault.
    pub fn queue_change(e: Env, change: Change) -> Result<u32, VaultError> {
        queue::queue_change(&e, change)
    }

    /// Anyone, once the delay has passed and while not frozen.
    pub fn execute_change(e: Env, id: u32) -> Result<(), VaultError> {
        queue::execute_change(&e, id)
    }

    /// Owner only, while not frozen. Removes a queued transfer or change.
    pub fn cancel_queued(e: Env, id: u32) -> Result<(), VaultError> {
        queue::cancel(&e, id)
    }

    // ---- instant settings -------------------------------------------------

    /// Owner only, while not frozen.
    pub fn lower_daily_cap(e: Env, new_cap: i128) -> Result<(), VaultError> {
        policy::lower_cap(&e, new_cap)
    }

    /// Owner only, while not frozen.
    pub fn revoke_session(e: Env, rule_id: u32) -> Result<(), VaultError> {
        session::revoke(&e, rule_id)
    }

    /// Owner only, while not frozen and there is no second factor yet.
    pub fn enroll_protection(e: Env, protection: Protection) -> Result<(), VaultError> {
        protection::enroll_protection(&e, protection)
    }

    // ---- freeze -----------------------------------------------------------

    /// `true`: owner or freeze key. `false`: owner plus a second factor.
    ///
    /// Leaving a freeze voids every signature made before it, so an owner who
    /// got the phone back freezes and unfreezes once. One who did not get it
    /// back recovers to a new key.
    pub fn set_frozen(e: Env, frozen: bool) -> Result<(), VaultError> {
        freeze::set_frozen(&e, frozen)
    }

    /// Owner plus a second factor, frozen or not.
    pub fn remove_freeze_key(e: Env, key: Key) -> Result<(), VaultError> {
        freeze::remove_freeze_key(&e, key)
    }

    // ---- recovery ---------------------------------------------------------

    /// Recovery key, or two of the three guardians. Freezes the vault and
    /// starts the timelock. `possession_proof` is `new_owner`'s signature over
    /// `recovery_challenge(new_owner)`.
    pub fn initiate_recovery(
        e: Env,
        initiator: Initiator,
        new_owner: Key,
        possession_proof: Bytes,
    ) -> Result<(), VaultError> {
        recovery::initiate(&e, initiator, new_owner, possession_proof)
    }

    /// Owner alone. Refused after a panic freeze if another factor exists.
    pub fn veto_recovery(e: Env) -> Result<(), VaultError> {
        recovery::veto(&e)
    }

    /// Owner plus the second factor `cosigner`, which did not start it.
    pub fn veto_recovery_cosigned(e: Env, cosigner: BytesN<65>) -> Result<(), VaultError> {
        recovery::veto_cosigned(&e, cosigner)
    }

    /// Anyone, once the timelock has passed.
    pub fn finalize_recovery(e: Env) -> Result<(), VaultError> {
        recovery::finalize(&e)
    }

    /// The 32 bytes a proposed owner key signs to prove it can sign.
    pub fn recovery_challenge(e: Env, new_owner: Key) -> BytesN<32> {
        recovery::challenge(&e, &new_owner)
    }

    // ---- maintenance and views --------------------------------------------

    /// Anyone may call this. It only pays to keep the vault's ledger entries
    /// and verifiers from being archived.
    pub fn extend_ttl(e: Env) {
        keys::extend_all(&e);
    }

    pub fn get_config(e: Env) -> VaultConfig {
        keys::config(&e)
    }

    /// Signers sign `sha256(epoch || signature_payload)` in place of the
    /// host's signature payload. Read it before each signature.
    pub fn get_auth_epoch(e: Env) -> BytesN<32> {
        keys::auth_epoch(&e)
    }

    /// Everything waiting, including items that have expired but not been dropped.
    pub fn get_queue(e: Env) -> Queue {
        queue::get(&e)
    }

    /// What the owner key can move instantly right now.
    pub fn instant_remaining(e: Env) -> i128 {
        policy::instant_remaining(&e)
    }

    /// Context rule id to role, for every rule except session rules.
    pub fn get_rules(e: Env) -> Map<u32, Role> {
        keys::roles(&e)
    }

    /// Context rule id to session, including expired ones not yet pruned.
    pub fn get_sessions(e: Env) -> Map<u32, Session> {
        session::all(&e)
    }

    pub fn get_pending_recovery(e: Env) -> Option<PendingRecovery> {
        recovery::pending(&e)
    }

    pub fn is_frozen(e: Env) -> bool {
        freeze::is_frozen(&e)
    }

    pub fn is_revoked(e: Env, public_key: BytesN<65>) -> bool {
        keys::is_revoked(&e, &public_key)
    }

    /// The OpenZeppelin verifier contract address used for a key kind.
    pub fn verifier_of(e: Env, kind: KeyKind) -> Address {
        keys::verifier(&e, kind)
    }
}

#[contractimpl]
impl CustomAccountInterface for SmartVault {
    type Signature = AuthPayload;
    type Error = VaultError;

    fn __check_auth(
        e: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), VaultError> {
        auth::check(&e, &signature_payload, &signatures, &auth_contexts)
    }
}
