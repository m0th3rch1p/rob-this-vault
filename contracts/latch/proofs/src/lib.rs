//! Proofs, run with `scripts/prove.sh`. Kani turns the compiled Rust of `rules.rs`
//! into logic and asks a solver for an input that breaks a claim. "Successful"
//! means that there is none, among all 2^128 amounts and all 2^64 times.
//!
//! Together the first three say: whatever was paid before, and however often, a
//! payment that passes keeps the last 24 hours within the limit.
#![cfg(kani)]

#[path = "../../src/rules.rs"]
#[allow(dead_code)]
mod rules;

use rules::*;

fn facts() -> Facts {
    Facts {
        now: kani::any(),
        signed: kani::any(),
        frozen: kani::any(),
        rescue_at: kani::any(),
        own: kani::any(),
        announced: kani::any(),
        fits: kani::any(),
    }
}

/// One step of the sum, from every sum there can be: a payment of the last day is
/// added in full, an older one not at all, and nothing is ever lost to an overflow.
/// `spent` is this step for each payment in turn, so it is exact for any history.
#[kani::proof]
fn the_sum_of_a_day_is_exact() {
    let sum: i128 = kani::any();
    let (at, amount, now): (u64, i128, u64) = kani::any();
    match add(sum, (at, amount), now) {
        Some(more) if counts(at, now) => assert!(more - amount == sum && more - sum == amount),
        Some(same) => assert!(same == sum),
        None => assert!(counts(at, now) && sum.checked_add(amount).is_none()),
    }
}

/// A payment passes only if it and everything before it stay within the limit.
#[kani::proof]
fn a_payment_never_takes_the_day_over_the_limit() {
    let (limit, amount): (i128, i128) = kani::any();
    let spent: Option<i128> = kani::any();
    // Only payments that passed are stored, and those are positive.
    kani::assume(spent.is_none_or(|sum| sum >= 0));
    if fits(limit, spent, amount) {
        // Kani fails here if this could overflow, so it is the true sum.
        assert!(amount > 0 && spent.unwrap() + amount <= limit);
        assert!(amount <= left(limit, spent));
    }
    // And not a cent less than the limit allows.
    if let Some(more) = left(limit, spent).checked_add(1) {
        assert!(!fits(limit, spent, more));
    }
}

/// "The last day" leaves nothing out: of two payments less than 24 hours apart, the
/// later one counts the earlier one.
#[kani::proof]
fn a_day_has_no_gap() {
    let (earlier, later): (u64, u64) = kani::any();
    kani::assume(earlier <= later);
    assert!(counts(earlier, later) == (later - earlier < 24 * 60 * 60));
}

/// The same once more on the whole code, as a cross-check: three payments of any
/// size are tried at any moments, and then any 24 hours are looked at.
#[kani::proof]
#[kani::unwind(5)]
fn no_24_hours_ever_go_over_the_limit() {
    const TRIES: usize = 3;
    let limit: i128 = kani::any();
    kani::assume(limit >= 0);
    let (mut at, mut amounts, mut length) = ([0u64; TRIES], [0i128; TRIES], 0);
    let mut now: u64 = kani::any();
    for _ in 0..TRIES {
        let later: u64 = kani::any();
        kani::assume(later >= now);
        now = later;
        let amount: i128 = kani::any();
        let before = spent((0..length).map(|i| (at[i], amounts[i])), now);
        if fits(limit, before, amount) {
            at[length] = now;
            amounts[length] = amount;
            length += 1;
        }
    }
    let from: u64 = kani::any();
    let mut day: i128 = 0;
    for i in 0..length {
        if at[i] >= from && at[i] - from < DAY {
            day += amounts[i];
        }
    }
    assert!(day <= limit);
}

/// A frozen wallet makes no payment and no change by its key: what passes is a
/// rescue that waited, or a call this contract checks itself.
#[kani::proof]
fn nothing_leaves_a_frozen_wallet() {
    let f = facts();
    kani::assume(f.frozen);
    let v = decide(f);
    assert!(!matches!(v, Verdict::Announced | Verdict::Limit));
    if v == Verdict::Rescue {
        assert!(f.rescue_at.is_some_and(|at| f.now >= at));
    }
}

/// Without the wallet's own keys only a rescue passes, and only after its wait.
#[kani::proof]
fn nobody_else_can_sign() {
    let f = facts();
    kani::assume(!f.signed);
    if decide(f).passes() {
        assert!(decide(f) == Verdict::Rescue && f.rescue_at.is_some_and(|at| f.now >= at));
    }
}

/// The wallet's key gets past the limit in one way: announce exactly this call
/// and wait. A call of this contract is the exception, and it checks itself.
#[kani::proof]
fn over_the_limit_there_is_only_the_wait() {
    let f = facts();
    kani::assume(!f.fits && !f.own && f.rescue_at.is_none());
    if decide(f).passes() {
        let (from, to) = f.announced.unwrap();
        assert!(f.signed && !f.frozen && f.now >= from && f.now <= to);
    }
}
