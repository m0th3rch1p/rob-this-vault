//! What the latch decides, as plain functions: no ledger, no storage, no host.
//! The contract asks these and does what they say. `proofs` has Kani check
//! them for every input there is, not only for the ones a test thought of.

/// The limit is per rolling day, in seconds of ledger time.
pub const DAY: u64 = 86_400;
/// How many payments a day the limit remembers. The next one has to wait.
pub const MAX_SPENDS: u32 = 32;

/// Whether a payment made at `at` still counts at `now`.
pub const fn counts(at: u64, now: u64) -> bool {
    now.saturating_sub(at) < DAY
}

/// The sum of a day's payments with one more. `None` is more than any limit can be.
pub fn add(sum: i128, (at, amount): (u64, i128), now: u64) -> Option<i128> {
    if counts(at, now) {
        sum.checked_add(amount)
    } else {
        Some(sum)
    }
}

/// What left at once during the last day, given the `(time, amount)` of payments.
pub fn spent(mut past: impl Iterator<Item = (u64, i128)>, now: u64) -> Option<i128> {
    past.try_fold(0, |sum, payment| add(sum, payment, now))
}

/// Whether `amount` may leave at once after `spent` left already.
pub fn fits(limit: i128, spent: Option<i128>, amount: i128) -> bool {
    amount > 0
        && spent
            .and_then(|sum| sum.checked_add(amount))
            .is_some_and(|day| day <= limit)
}

/// The most that may leave at once.
pub fn left(limit: i128, spent: Option<i128>) -> i128 {
    match spent {
        Some(sum) if sum < limit => limit - sum,
        _ => 0,
    }
}

/// Everything the decision about one call depends on.
#[derive(Clone, Copy)]
pub struct Facts {
    pub now: u32,
    /// The wallet's own keys signed, as many as its rule asks for.
    pub signed: bool,
    pub frozen: bool,
    /// A rescue names exactly this call: the ledger from which it may run.
    pub rescue_at: Option<u32>,
    /// One of the calls of this contract that a wallet makes for itself.
    pub own: bool,
    /// Exactly this call was announced: the first and the last ledger it may run in.
    pub announced: Option<(u32, u32)>,
    /// A payment within the day's limit.
    pub fits: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Part of a rescue whose wait is over. Needs no key of the wallet.
    Rescue,
    /// This contract checks the call itself.
    Own,
    /// It was announced, and its wait is over.
    Announced,
    /// Small enough to leave at once.
    Limit,
    NotSigned,
    Frozen,
    /// It has to be announced first, or its wait is not over.
    MustWait,
}

impl Verdict {
    pub const fn passes(self) -> bool {
        matches!(
            self,
            Verdict::Rescue | Verdict::Own | Verdict::Announced | Verdict::Limit
        )
    }
}

pub fn decide(f: Facts) -> Verdict {
    if matches!(f.rescue_at, Some(at) if f.now >= at) {
        return Verdict::Rescue;
    }
    if !f.signed {
        return Verdict::NotSigned;
    }
    if f.own {
        return Verdict::Own;
    }
    if f.frozen {
        return Verdict::Frozen;
    }
    if matches!(f.announced, Some((from, to)) if f.now >= from && f.now <= to) {
        return Verdict::Announced;
    }
    if f.fits {
        return Verdict::Limit;
    }
    Verdict::MustWait
}
