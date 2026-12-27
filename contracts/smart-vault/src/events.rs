//! Events that clients watch. OpenZeppelin also emits `context_rule_added` and
//! `context_rule_removed` when keys change.

use soroban_sdk::{contractevent, Address, BytesN};

use crate::types::{Initiator, Key};

/// Emitted on every freeze and unfreeze.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct FrozenChanged {
    pub frozen: bool,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct RecoveryStarted {
    pub new_owner: Key,
    pub initiator: Initiator,
    pub executable_at_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct RecoveryVetoed {
    pub initiator: Initiator,
    /// `false` only when revoking would have left a frozen vault stuck.
    pub credential_revoked: bool,
    pub frozen: bool,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct RecoveryFinalized {
    pub new_owner: Key,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct KeyRevoked {
    pub public_key: BytesN<65>,
}

/// Recovery key, guardians, freeze keys or oracle changed.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct SettingsChanged {}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionAdded {
    #[topic]
    pub rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionRevoked {
    #[topic]
    pub rule_id: u32,
}

/// All session keys were dropped by a freeze.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionsCleared {}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionSpend {
    #[topic]
    pub rule_id: u32,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct TransferQueued {
    pub id: u32,
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub executable_at_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct TransferExecuted {
    pub id: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct ChangeQueued {
    pub id: u32,
    pub executable_at_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct ChangeExecuted {
    pub id: u32,
}

/// Cancelled by the owner, or dropped because it expired.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct QueuedCancelled {
    pub id: u32,
}

/// A freeze or a recovery dropped everything that was waiting.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct QueueWiped {}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct DailyCapChanged {
    pub cap: i128,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct OwnerSpend {
    pub to: Address,
    pub amount: i128,
    /// What the owner can still move instantly.
    pub remaining: i128,
}
