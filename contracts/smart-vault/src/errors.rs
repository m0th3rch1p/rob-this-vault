use soroban_sdk::contracterror;

/// Vault errors. OpenZeppelin errors (3000-3018), WebAuthn errors (3110-3119)
/// and P-256 verifier errors (3900-3901) surface unchanged.
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VaultError {
    /// Public key does not start with `0x04`.
    InvalidKey = 100,
    /// The key already holds another role in this vault.
    KeyInUse = 101,
    /// The key was permanently revoked.
    KeyRevoked = 102,
    /// A freeze key asked for anything but `set_frozen(true)`.
    UnauthorizedFreezeOnlyRule = 103,
    /// Owner-plus-second-factor used for anything but unfreezing.
    UnauthorizedUnfreezeRule = 104,
    /// Recovery key or guardians asked for anything but their own recovery.
    UnauthorizedRecoveryRule = 105,
    /// The selected context rule has no role in this vault.
    UnknownRule = 106,
    /// The vault is frozen.
    Frozen = 107,
    /// The action would freeze, or keep frozen, a vault nobody could unfreeze,
    /// or would leave a freeze key with nothing to undo it.
    NoUnfreezePath = 108,
    FreezeKeyLimit = 109,
    FreezeKeyNotFound = 110,
    /// Guardians must be exactly three or none.
    GuardianCount = 111,
    RecoveryAlreadyPending = 112,
    NoPendingRecovery = 113,
    TimelockNotExpired = 114,
    /// Veto the pending recovery first.
    RecoveryPending = 115,
    SessionNotFound = 116,
    SessionLimit = 117,
    InvalidSessionGrant = 118,
    /// Session keys may only `transfer` their token out of this vault.
    SessionContextNotAllowed = 119,
    DestinationNotAllowed = 120,
    /// Amount is zero or negative.
    InvalidAmount = 121,
    PerTxCapExceeded = 122,
    DailyCapExceeded = 123,
    /// Too many spends in the window to keep an exact total.
    SpendHistoryFull = 124,
    OracleUnavailable = 125,
    OraclePriceMissing = 126,
    OraclePriceStale = 127,
    OraclePriceFromFuture = 128,
    OraclePriceNotPositive = 129,
    OracleDecimalsMismatch = 130,
    /// Price is more than 150 bps away from the peg.
    OracleCircuitBreakerTripped = 131,
    Overflow = 132,
    /// A recovery was just stopped and its credential was kept.
    RecoveryTooSoon = 133,
    /// More than the owner may move instantly. Queue it instead.
    ExceedsInstantCap = 134,
    /// The owner key alone may not make this call.
    OwnerExternalCallBlocked = 135,
    /// Five items of this kind are already waiting.
    QueueFull = 136,
    /// The owner alone cannot stop this recovery.
    SoloVetoBlocked = 137,
    QueuedItemNotFound = 138,
    /// Delays, cap or protection lists are out of range.
    InvalidPolicy = 139,
    CapNotLower = 140,
    /// Protection can only be enrolled instantly while there is none.
    AlreadyProtected = 141,
    QueuedItemExpired = 142,
    /// The co-signer is not a second factor independent of this recovery.
    CosignerNotIndependent = 143,
    /// A second factor needs at least one freeze key: without a panic the owner
    /// key alone can stop every recovery.
    FreezeKeyRequired = 144,
}
