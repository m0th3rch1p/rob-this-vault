use soroban_sdk::{
    contracterror, contractevent, contracttype, Address, BytesN, Map, Symbol, Val, Vec,
};

/// What a wallet's owner chooses. The same type installs the latch and changes it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    /// The token with a daily limit. Everything else always waits.
    pub token: Address,
    /// What may leave at once per rolling day.
    pub daily: i128,
    /// How long everything else waits, in ledgers. A rescue waits twice as long.
    pub delay: u32,
    /// One to three secp256r1 keys that can only freeze: the paper code first,
    /// then the alarm PIN.
    pub codes: Vec<BytesN<65>>,
    /// Two or three people, by any Stellar address.
    pub helpers: Vec<Address>,
}

/// One call, as the wallet would make it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub contract: Address,
    pub function: Symbol,
    pub args: Vec<Val>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Waiting {
    pub id: u32,
    pub call: Call,
    pub ready_at: u32,
    pub expires_at: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Spend {
    pub at: u64,
    pub amount: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Freeze {
    No,
    /// By this code. The wallet's key alone cannot undo it.
    ByCode(u32),
    /// By two helpers who started a rescue. The wallet's key can still stop it.
    ByHelpers,
}

/// What a helper agrees to. A helper has one vote at a time.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Vote {
    /// Open the wallet with these settings. The wallet's key must ask for the same.
    Open(Settings),
    /// Give the wallet a new key with exactly these calls.
    Rescue(Vec<Call>),
}

/// Everything the latch knows about one wallet.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Latch {
    pub settings: Settings,
    /// The wallet's rules it is attached to.
    pub rules: Vec<u32>,
    pub freeze: Freeze,
    /// Drawn anew at every freeze and opening. An announcement or a freeze has to
    /// name it, so one that was signed earlier is worth nothing afterwards.
    pub stamp: BytesN<32>,
    pub spends: Vec<Spend>,
    pub waiting: Vec<Waiting>,
    pub next_id: u32,
    pub votes: Map<Address, Vote>,
    /// What a rescue still has to do, by anyone, from `rescue_at` on. Empty when
    /// there is none.
    pub rescue: Vec<Call>,
    pub rescue_at: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum LatchError {
    /// This wallet has no latch.
    NotInstalled = 7700,
    /// Already on this rule, or on another one with different settings.
    AlreadyInstalled = 7701,
    InvalidSettings = 7702,
    /// The wallet's own keys did not all sign.
    NotSigned = 7703,
    Frozen = 7704,
    /// Over the day's limit, or not a payment: announce it, then wait.
    MustWait = 7705,
    TooManyWaiting = 7706,
    CallTooLarge = 7707,
    /// Signed before the last freeze or opening.
    OldStamp = 7708,
    NotFound = 7709,
    NotAHelper = 7710,
    /// A rescue may only add and remove signers of this wallet.
    InvalidRescue = 7711,
    /// The wallet was frozen with a code, so its key alone cannot stop a rescue.
    NotYours = 7712,
    UnknownCode = 7713,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Installed {
    #[topic]
    pub wallet: Address,
    pub rule: u32,
    pub settings: Settings,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Uninstalled {
    #[topic]
    pub wallet: Address,
    pub rule: u32,
}

/// A payment left at once.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Spent {
    #[topic]
    pub wallet: Address,
    pub amount: i128,
    pub left: i128,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Announced {
    #[topic]
    pub wallet: Address,
    pub id: u32,
    pub call: Call,
    pub ready_at: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Cancelled {
    #[topic]
    pub wallet: Address,
    pub id: u32,
}

/// An announced call ran.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Ran {
    #[topic]
    pub wallet: Address,
    pub id: u32,
}

/// `ByCode(1)` is the alarm PIN: the owner may be with a robber.
#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Frozen {
    #[topic]
    pub wallet: Address,
    pub by: Freeze,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Opened {
    #[topic]
    pub wallet: Address,
    pub settings: Settings,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct RescueStarted {
    #[topic]
    pub wallet: Address,
    pub ready_at: u32,
}
