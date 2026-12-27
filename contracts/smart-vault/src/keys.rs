//! Vault state and the mapping from keys to OpenZeppelin context rules.
//!
//! All security state (frozen flag, pending recovery, roles, sessions) is in
//! instance storage, so it lives exactly as long as the contract itself.

use soroban_sdk::{
    contracttype, panic_with_error, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, Map, String,
    TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{
    add_context_rule, get_context_rule, remove_context_rule, ContextRuleType, Signer,
    SmartAccountStorageKey,
};

use crate::{
    errors::VaultError,
    events::{KeyRevoked, SettingsChanged},
    freeze, policy, protection,
    types::*,
};

const DAY_IN_LEDGERS: u32 = 17_280;
pub const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;
pub const TTL_THRESHOLD: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
pub enum DataKey {
    Verifiers,
    Oracle,
    Owner,
    Recovery,
    Guardians,
    FreezeKeys,
    /// A `FreezeKind`.
    Freeze,
    Pending,
    /// Ledger before which no recovery may start.
    RetryAfter,
    Roles,
    Sessions,
    Policy,
    /// The owner's instant spends within the rolling window.
    Spends,
    Lockdown,
    Queue,
    /// Not `NextId`: OpenZeppelin already keeps one under that name.
    NextQueueId,
    /// Mixed into every signed payload. See [`draw_auth_epoch`].
    AuthEpoch,
    /// Persistent. A revoked key stays revoked even if the entry is archived,
    /// because archived persistent entries must be restored, never read as absent.
    Revoked(BytesN<65>),
}

/// An enrolled key and the context rule that lets it act alone.
#[contracttype]
#[derive(Clone)]
pub struct Slot {
    pub key: Key,
    pub rule_id: u32,
}

pub fn get<T: TryFromVal<Env, Val>>(e: &Env, key: &DataKey) -> Option<T> {
    e.storage().instance().get(key)
}

pub fn require<T: TryFromVal<Env, Val>>(e: &Env, key: &DataKey) -> T {
    // Set by the constructor, so absence is a broken deployment.
    get(e, key).unwrap_or_else(|| panic_with_error!(e, VaultError::UnknownRule))
}

/// Keeps this vault's instance alive. Called from `extend_ttl` only: rent is
/// never part of a person's action, because at a high network price it could
/// push a freeze or a veto over the fee limit. An entry that runs out is
/// archived, not deleted, and is restored before it is next read.
///
/// The instance only: the shared contract code is large, and whoever operates
/// the deployment (or anyone at all) can extend it with `ExtendFootprintTtl`.
fn bump(e: &Env) {
    e.deployer().extend_ttl_for_contract_instance(
        e.current_contract_address(),
        TTL_THRESHOLD,
        TTL_EXTEND_TO,
    );
}

pub fn init(
    e: &Env,
    owner: Key,
    verifiers: Verifiers,
    oracle: OracleConfig,
    policy: Policy,
    protection: Protection,
) {
    e.storage().instance().set(&DataKey::Verifiers, &verifiers);
    e.storage().instance().set(&DataKey::Oracle, &oracle);
    if let Err(error) = policy::validate(e, &policy) {
        panic_with_error!(e, error);
    }
    policy::set(e, &policy);
    check_shape(e, &owner);
    draw_auth_epoch(e);
    set_owner(e, owner);
    if let Err(error) = protection::enroll_at_birth(e, protection) {
        panic_with_error!(e, error);
    }
}

pub fn verifier(e: &Env, kind: KeyKind) -> Address {
    let v: Verifiers = require(e, &DataKey::Verifiers);
    match kind {
        KeyKind::P256 => v.p256,
        KeyKind::WebAuthn => v.webauthn,
    }
}

pub fn signer(e: &Env, key: &Key) -> Signer {
    Signer::External(verifier(e, key.kind), Bytes::from(key.public_key.clone()))
}

fn check_shape(e: &Env, key: &Key) {
    if key.public_key.to_array()[0] != 0x04 {
        panic_with_error!(e, VaultError::InvalidKey);
    }
}

pub fn is_revoked(e: &Env, public_key: &BytesN<65>) -> bool {
    e.storage()
        .persistent()
        .has(&DataKey::Revoked(public_key.clone()))
}

pub fn revoke(e: &Env, key: &Key) {
    let entry = DataKey::Revoked(key.public_key.clone());
    // Archived, never absent: a revoked key cannot come back when this runs out.
    e.storage().persistent().set(&entry, &true);
    KeyRevoked {
        public_key: key.public_key.clone(),
    }
    .publish(e);
}

pub fn owner(e: &Env) -> Slot {
    require(e, &DataKey::Owner)
}

pub fn recovery_slot(e: &Env) -> Option<Slot> {
    get(e, &DataKey::Recovery)
}

pub fn guardians(e: &Env) -> Vec<Key> {
    get(e, &DataKey::Guardians).unwrap_or_else(|| Vec::new(e))
}

pub fn freeze_slots(e: &Env) -> Vec<Slot> {
    get(e, &DataKey::FreezeKeys).unwrap_or_else(|| Vec::new(e))
}

/// Recovery key, then guardians.
pub fn second_factors(e: &Env) -> Vec<Key> {
    let mut out = guardians(e);
    if let Some(slot) = recovery_slot(e) {
        out.push_front(slot.key);
    }
    out
}

/// A new key must be well formed, not revoked, and hold no other role.
pub fn require_unused(e: &Env, key: &Key) -> Result<(), VaultError> {
    require_unused_among(e, key, second_factors(e))
}

/// Like [`require_unused`] for a key about to join the guardians, whose current
/// members are being replaced.
pub fn require_unused_as_guardian(e: &Env, key: &Key) -> Result<(), VaultError> {
    let mut others = Vec::new(e);
    if let Some(slot) = recovery_slot(e) {
        others.push_back(slot.key);
    }
    require_unused_among(e, key, others)
}

fn require_unused_among(e: &Env, key: &Key, mut used: Vec<Key>) -> Result<(), VaultError> {
    if key.public_key.to_array()[0] != 0x04 {
        return Err(VaultError::InvalidKey);
    }
    if is_revoked(e, &key.public_key) {
        return Err(VaultError::KeyRevoked);
    }
    used.push_back(owner(e).key);
    for slot in freeze_slots(e).iter() {
        used.push_back(slot.key);
    }
    // An expired session's key is free again.
    for (_, session) in crate::session::all(e).iter() {
        if session.grant.expires_at_ledger >= e.ledger().sequence() {
            used.push_back(session.grant.key);
        }
    }
    if used.iter().any(|k| k.public_key == key.public_key) {
        return Err(VaultError::KeyInUse);
    }
    Ok(())
}

pub fn roles(e: &Env) -> Map<u32, Role> {
    get(e, &DataKey::Roles).unwrap_or_else(|| Map::new(e))
}

/// Creates a policy-less OpenZeppelin rule, which requires *every* listed signer.
pub fn new_rule(
    e: &Env,
    context_type: &ContextRuleType,
    name: &str,
    valid_until: Option<u32>,
    signers: &Vec<Signer>,
) -> u32 {
    add_context_rule(
        e,
        context_type,
        &String::from_str(e, name),
        valid_until,
        signers,
        &Map::new(e),
    )
    .id
}

fn add_role_rule(e: &Env, role: Role, name: &str, signers: Vec<Signer>) -> u32 {
    let context_type = match role {
        Role::Owner => ContextRuleType::Default,
        _ => ContextRuleType::CallContract(e.current_contract_address()),
    };
    let id = new_rule(e, &context_type, name, None, &signers);
    let mut roles = roles(e);
    roles.set(id, role);
    e.storage().instance().set(&DataKey::Roles, &roles);
    id
}

fn remove_role_rule(e: &Env, id: u32) {
    remove_context_rule(e, id);
    let mut roles = roles(e);
    roles.remove(id);
    e.storage().instance().set(&DataKey::Roles, &roles);
}

/// Rebuilds the owner-plus-second-factor rules after either side changes.
fn sync_unfreeze_rules(e: &Env) {
    for (id, role) in roles(e).iter() {
        if matches!(role, Role::Unfreeze(_)) {
            remove_role_rule(e, id);
        }
    }
    let owner = signer(e, &owner(e).key);
    for factor in second_factors(e).iter() {
        let signers = vec![e, owner.clone(), signer(e, &factor)];
        add_role_rule(e, Role::Unfreeze(factor.public_key), "unfreeze", signers);
    }
}

fn set_owner(e: &Env, key: Key) {
    let rule_id = add_role_rule(e, Role::Owner, "owner", vec![e, signer(e, &key)]);
    e.storage()
        .instance()
        .set(&DataKey::Owner, &Slot { key, rule_id });
    sync_unfreeze_rules(e);
}

/// Draws a new signing epoch. Every signature covers the epoch, so this voids
/// all signatures made before, by any key. It happens at deployment and each
/// time the vault goes from open to frozen or back: someone who held the phone
/// for a few minutes may have signed entries that stay valid for weeks, among
/// them a veto to use against a later recovery. A panic or a recovery on a
/// vault that is already frozen does not redraw.
///
/// Who can predict it: the network seeds this generator from the ledger being
/// closed, so validators could, and anyone can read the value once the
/// transaction has run. Someone holding the phone cannot know it beforehand,
/// which is all that is needed here; it is not a secret.
///
/// It lives in the instance, so simulating and executing a call touch the same
/// entries although they draw different values.
pub fn draw_auth_epoch(e: &Env) {
    let epoch: BytesN<32> = e.prng().gen();
    e.storage().instance().set(&DataKey::AuthEpoch, &epoch);
}

pub fn auth_epoch(e: &Env) -> BytesN<32> {
    require(e, &DataKey::AuthEpoch)
}

/// Replaces the owner and permanently revokes the old key.
pub fn rotate_owner(e: &Env, new_owner: Key) {
    let old = owner(e);
    remove_role_rule(e, old.rule_id);
    revoke(e, &old.key);
    set_owner(e, new_owner);
}

pub fn put_recovery_key(e: &Env, key: Option<Key>) {
    if let Some(old) = recovery_slot(e) {
        remove_role_rule(e, old.rule_id);
        e.storage().instance().remove(&DataKey::Recovery);
    }
    if let Some(key) = key {
        let rule_id = add_role_rule(e, Role::Recovery, "recovery", vec![e, signer(e, &key)]);
        e.storage()
            .instance()
            .set(&DataKey::Recovery, &Slot { key, rule_id });
    }
    sync_unfreeze_rules(e);
}

/// 2-of-3 is expressed as three two-signer rules, one per pair.
pub fn put_guardians(e: &Env, keys: Vec<Key>) {
    for (id, role) in roles(e).iter() {
        if matches!(role, Role::Guardians(_, _)) {
            remove_role_rule(e, id);
        }
    }
    e.storage().instance().set(&DataKey::Guardians, &keys);
    for i in 0..keys.len() {
        for j in i + 1..keys.len() {
            let signers = vec![
                e,
                signer(e, &keys.get_unchecked(i)),
                signer(e, &keys.get_unchecked(j)),
            ];
            add_role_rule(e, Role::Guardians(i, j), "guardians", signers);
        }
    }
    sync_unfreeze_rules(e);
}

pub fn add_freeze_slot(e: &Env, key: Key) {
    let rule_id = add_role_rule(e, Role::Freeze, "freeze", vec![e, signer(e, &key)]);
    let mut slots = freeze_slots(e);
    slots.push_back(Slot { key, rule_id });
    e.storage().instance().set(&DataKey::FreezeKeys, &slots);
}

pub fn remove_freeze_slot(e: &Env, public_key: &BytesN<65>) -> Result<(), VaultError> {
    let mut slots = freeze_slots(e);
    let index = slots
        .iter()
        .position(|s| &s.key.public_key == public_key)
        .ok_or(VaultError::FreezeKeyNotFound)? as u32;
    remove_role_rule(e, slots.get_unchecked(index).rule_id);
    slots.remove(index);
    e.storage().instance().set(&DataKey::FreezeKeys, &slots);
    Ok(())
}

pub fn set_oracle(e: &Env, oracle: &OracleConfig) {
    e.storage().instance().set(&DataKey::Oracle, oracle);
    SettingsChanged {}.publish(e);
}

pub fn oracle(e: &Env) -> OracleConfig {
    require(e, &DataKey::Oracle)
}

pub fn config(e: &Env) -> VaultConfig {
    let policy = policy::get(e);
    let mut freeze_keys = Vec::new(e);
    for slot in freeze_slots(e).iter() {
        freeze_keys.push_back(slot.key);
    }
    VaultConfig {
        owner: owner(e).key,
        recovery_key: match recovery_slot(e) {
            Some(slot) => vec![e, slot.key],
            None => Vec::new(e),
        },
        guardians: guardians(e),
        freeze_keys,
        verifiers: require(e, &DataKey::Verifiers),
        oracle: oracle(e),
        frozen: freeze::is_frozen(e),
        policy: policy.clone(),
        freeze_kind: freeze::kind(e),
        lockdown_until_ledger: policy::lockdown_until(e),
        production_delays: policy::production_delays(&policy),
    }
}

fn extend_persistent(e: &Env, key: &SmartAccountStorageKey) {
    e.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn extend_all(e: &Env) {
    bump(e);
    let mut ids = roles(e).keys();
    ids.append(&crate::session::all(e).keys());
    for id in ids.iter() {
        let rule = get_context_rule(e, id);
        extend_persistent(e, &SmartAccountStorageKey::ContextRuleData(id));
        for (signer_id, signer) in rule.signer_ids.iter().zip(rule.signers.iter()) {
            let hash = e.crypto().sha256(&signer.to_xdr(e)).to_bytes();
            extend_persistent(e, &SmartAccountStorageKey::SignerData(signer_id));
            extend_persistent(e, &SmartAccountStorageKey::SignerLookup(hash));
        }
    }
    let v: Verifiers = require(e, &DataKey::Verifiers);
    // Without its verifiers no key can sign. The oracle is its operator's job,
    // and a bad oracle address must not make this call fail.
    for address in [v.p256, v.webauthn] {
        e.deployer()
            .extend_ttl(address, TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}
