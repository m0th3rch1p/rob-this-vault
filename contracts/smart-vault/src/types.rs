use soroban_sdk::{contracttype, Address, BytesN, Map, Vec};

pub use crate::oracle::OracleConfig;

/// Which verifier checks a key's signatures.
#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum KeyKind {
    /// Android Keystore or WebCrypto: raw ECDSA-SHA256 over the digest.
    P256 = 0,
    /// Passkey (WebAuthn assertion).
    WebAuthn = 1,
}

/// A secp256r1 public key, 65-byte uncompressed SEC1 (`0x04 || X || Y`).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    pub kind: KeyKind,
    pub public_key: BytesN<65>,
}

/// Verifier contracts, fixed at deployment.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verifiers {
    pub p256: Address,
    pub webauthn: Address,
}

/// What an OpenZeppelin context rule is allowed to do.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Role {
    /// The owner key alone.
    Owner,
    /// Owner key together with the second factor that has this public key.
    Unfreeze(BytesN<65>),
    /// A freeze key alone.
    Freeze,
    /// The recovery key alone.
    Recovery,
    /// Two guardians, by their indexes in the guardian list.
    Guardians(u32, u32),
}

/// Which recovery credential is starting a recovery.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Initiator {
    RecoveryKey,
    /// Indexes into the guardian list, lower first.
    Guardians(u32, u32),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingRecovery {
    pub new_owner: Key,
    pub initiator: Initiator,
    pub initiated_at_ledger: u32,
    pub executable_at_ledger: u32,
    /// The vault is also panic frozen, so a veto does not unfreeze it.
    pub hold_freeze: bool,
}

/// What the owner grants to a session key.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionGrant {
    pub key: Key,
    /// The only token contract the session may call, and only `transfer`.
    pub token: Address,
    /// Largest single transfer, in the token's smallest unit.
    pub max_per_tx: i128,
    /// Largest total within any 24 hours.
    pub daily_cap: i128,
    /// Last ledger at which the session is valid.
    pub expires_at_ledger: u32,
    pub destinations: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spend {
    pub at: u64,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    pub grant: SessionGrant,
    pub spends: Vec<Spend>,
}

/// The owner's spending rules, fixed at deployment except for the cap.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Policy {
    /// The only token the owner key can move on its own.
    pub token: Address,
    /// Most the owner key can move instantly within any 24 hours.
    pub instant_daily_cap: i128,
    /// How long a queued transfer or change waits.
    pub transfer_delay_ledgers: u32,
    /// How long a recovery waits.
    pub recovery_delay_ledgers: u32,
}

/// The second factors and freeze keys to enroll.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Protection {
    /// Empty or one.
    pub recovery_key: Vec<Key>,
    /// Empty or exactly three.
    pub guardians: Vec<Key>,
    /// At most three; they need at least one second factor.
    pub freeze_keys: Vec<Key>,
}

#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum FreezeKind {
    None = 0,
    /// Frozen only because a recovery is waiting.
    RecoveryAuto = 1,
    /// Someone pressed the panic button.
    Panic = 2,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QueuedTransfer {
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub executable_at_ledger: u32,
    /// Last ledger at which it can still be executed.
    pub expires_at_ledger: u32,
}

/// A change that would weaken the vault, so it has to wait.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// Empty removes the recovery key.
    SetRecoveryKey(Vec<Key>),
    /// Exactly three, or empty to remove them.
    SetGuardians(Vec<Key>),
    AddFreezeKey(Key),
    RemoveFreezeKey(BytesN<65>),
    RaiseDailyCap(i128),
    AddSession(SessionGrant),
    SetOracle(OracleConfig),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QueuedChange {
    pub change: Change,
    pub executable_at_ledger: u32,
    /// Last ledger at which it can still be executed.
    pub expires_at_ledger: u32,
}

/// Everything waiting for its delay, by id.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Queue {
    pub transfers: Map<u32, QueuedTransfer>,
    pub changes: Map<u32, QueuedChange>,
}

/// Public view of the vault.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct VaultConfig {
    pub owner: Key,
    /// Empty or one. (A `Vec` because the SDK cannot encode an optional struct
    /// field in test builds.)
    pub recovery_key: Vec<Key>,
    /// Empty or exactly three.
    pub guardians: Vec<Key>,
    pub freeze_keys: Vec<Key>,
    pub verifiers: Verifiers,
    pub oracle: OracleConfig,
    /// Same as `freeze_kind != None`.
    pub frozen: bool,
    pub policy: Policy,
    pub freeze_kind: FreezeKind,
    /// The instant cap is zero before this ledger.
    pub lockdown_until_ledger: u32,
    /// Whether the delays are long enough for real money.
    pub production_delays: bool,
}
