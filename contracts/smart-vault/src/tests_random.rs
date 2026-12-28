//! Random robberies. Every run is a different theft, made from a seed: the thief holds the owner's
//! real key and does anything it can sign, in any order, at any time. Nothing here knows how the
//! vault decides; the tests only count the money.
//!
//!   ROBBERIES=5000 cargo test --release -p smart-vault random -- --nocapture
extern crate std;

use soroban_sdk::{testutils::Address as _, vec, Address, IntoVal, Vec};
use std::vec::Vec as List;

use crate::{test_utils::*, *};

/// SplitMix64: small, and the same numbers on every machine.
struct Dice(u64);

impl Dice {
    fn roll(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: u32) -> u32 {
        (self.roll() % u64::from(n)) as u32
    }
    /// Often near the cap, where mistakes would be.
    fn amount(&mut self) -> i128 {
        match self.below(6) {
            0 => 1,
            1 => CAP,
            2 => CAP + 1,
            3 => FUNDS,
            4 => i128::from(self.below(CAP as u32)) + 1,
            _ => i128::from(self.roll() % FUNDS as u64) + 1,
        }
    }
}

struct Theft {
    f: Fixture,
    dice: Dice,
    thief: Address,
    /// The key the thief would like to put in the place of every other.
    own: TestKey,
    pocket: List<Signed>,
}

impl Theft {
    fn new(seed: u64) -> Self {
        let f = Fixture::enrolled();
        let thief = Address::generate(&f.e);
        Theft {
            f,
            dice: Dice(seed),
            thief,
            own: TestKey::new(0x60),
            pocket: List::new(),
        }
    }

    fn change(&mut self) -> Change {
        let e = &self.f.e;
        let own = self.own.key(e);
        match self.dice.below(6) {
            0 => Change::SetRecoveryKey(vec![e, own]),
            1 => Change::SetRecoveryKey(Vec::new(e)),
            2 => Change::SetGuardians(Vec::new(e)),
            3 => Change::AddFreezeKey(own),
            4 => Change::RaiseDailyCap(FUNDS),
            _ => Change::RemoveFreezeKey(self.f.freeze.public(e)),
        }
    }

    /// One thing the thief tries. Whether it worked is read from the balance, not from the answer.
    fn try_something(&mut self) {
        let amount = self.dice.amount();
        let (thief, token) = (self.thief.clone(), self.f.token.clone());
        let vault = self.f.vault.clone();
        // After a recovery this is the new owner's rule, which the old key signs for in vain.
        let rule = self.f.owner_rule();
        match self.dice.below(12) {
            0..=2 => {
                self.f.pay(rule, &self.f.owner, &thief, amount);
            }
            3 => {
                let args = (token, thief, amount).into_val(&self.f.e);
                let _ = self.f.run(rule, &[&self.f.owner], "queue_transfer", args);
            }
            4 => {
                let args = (self.change(),).into_val(&self.f.e);
                let _ = self.f.run(rule, &[&self.f.owner], "queue_change", args);
            }
            5 => {
                // Anyone may ask for a queued item, early or late.
                for id in 0..8 {
                    let _ = self.f.client().try_execute_transfer(&id);
                    let _ = self.f.client().try_execute_change(&id);
                }
            }
            6 => {
                // Signed now, for later: the pocket is emptied at random moments.
                let args = (vault, thief, amount).into_val(&self.f.e);
                let signed = self
                    .f
                    .presign(rule, &[&self.f.owner], &token, "transfer", args);
                self.pocket.push(signed);
            }
            7 => {
                for signed in core::mem::take(&mut self.pocket) {
                    let _ = self.f.submit(&signed);
                }
            }
            8 => {
                let frozen = self.dice.below(2) == 0;
                // Freezing is allowed to the owner, and would only stop the thief: rarely.
                if !frozen || self.dice.below(8) == 0 {
                    let args = (frozen,).into_val(&self.f.e);
                    let _ = self.f.run(rule, &[&self.f.owner], "set_frozen", args);
                }
            }
            9 => {
                let _ = self.f.veto();
                let args = (self.f.freeze.key(&self.f.e),).into_val(&self.f.e);
                let _ = self
                    .f
                    .run(rule, &[&self.f.owner], "remove_freeze_key", args);
            }
            10 => {
                let e = &self.f.e;
                let args = (vault, thief, amount, self.f.now() + 1_000).into_val(e);
                let _ = self.f.sign_and_call(rule, &token, "approve", args);
            }
            _ => {
                let own = self.own.clone();
                for initiator in [Initiator::RecoveryKey, Initiator::Guardians(0, 1)] {
                    let _ = self.f.initiate(rule, &[&self.f.owner], initiator, &own);
                }
                let _ = self.f.client().try_finalize_recovery();
            }
        }
    }

    fn taken(&self) -> i128 {
        self.f.balance(&self.thief)
    }
}

fn robberies(default: u64) -> u64 {
    std::env::var("ROBBERIES").map_or(default, |n| n.parse().expect("a number"))
}

/// The promise of the whole project: if the victim uses the panic code before the delay is over, the
/// thief leaves with no more than one daily cap, and the victim gets everything else back.
#[test]
fn random_robberies_stopped_in_time_never_cost_more_than_the_cap() {
    let (mut most, mut empty_handed) = (0, 0);
    let runs = robberies(60);
    for seed in 0..runs {
        let mut t = Theft::new(seed);
        // The victim notices at a random moment, strictly inside the delay.
        let mut left = t.dice.below(PRODUCTION_TRANSFER_DELAY - 1);
        for _ in 0..4 + t.dice.below(10) {
            t.try_something();
            let wait = t.dice.below(left + 1);
            left -= wait;
            t.f.advance(wait);
        }
        assert_eq!(t.f.panic_with_code(), Ok(()), "seed {seed}");
        let at_panic = t.taken();
        assert!(at_panic <= CAP, "seed {seed}: {at_panic}");

        for _ in 0..3 {
            t.try_something();
        }
        let mut victim = TestKey::new(0x61);
        // A freeze the thief asked for changes nothing about who may recover.
        let recovered = match t.dice.below(4) {
            0 => t.f.recover_with_key(&victim),
            1 => t.f.recover_with_guardians(0, 1, &victim),
            2 => t.f.recover_with_guardians(0, 2, &victim),
            _ => t.f.recover_with_guardians(1, 2, &victim),
        };
        assert_eq!(recovered, Ok(()), "seed {seed}");
        for _ in 0..3 {
            t.try_something();
        }
        t.f.advance(PRODUCTION_RECOVERY_DELAY);
        t.f.client().finalize_recovery();

        // The old key keeps trying after the vault is open again.
        for _ in 0..4 {
            t.try_something();
        }
        assert_eq!(
            t.taken(),
            at_panic,
            "seed {seed}: money left after the panic"
        );
        assert_eq!(t.f.balance(&t.f.vault), FUNDS - at_panic, "seed {seed}");

        // And the victim can really take the rest.
        core::mem::swap(&mut t.f.owner, &mut victim);
        let rest = FUNDS - at_panic;
        let id = t.f.queue_transfer(&t.f.dest, rest).expect("the new owner");
        t.f.advance(PRODUCTION_TRANSFER_DELAY);
        t.f.client().execute_transfer(&id);
        assert_eq!(t.f.balance(&t.f.dest), rest, "seed {seed}");
        most = most.max(at_panic);
        empty_handed += u64::from(at_panic == 0);
    }
    std::println!("{runs} random robberies stopped in time: the most any thief got was {most} of a cap of {CAP}; {empty_handed} got nothing");
    // The dice must really have robbed someone, or this proves nothing.
    assert!(runs < 20 || most == CAP);
}

/// Nobody stops the thief for days. Then the delay is all there is: money above the cap leaves only
/// if it was asked for, in public, a whole delay before.
#[test]
fn random_robberies_nobody_stops_still_wait_out_the_delay() {
    let runs = robberies(30);
    let mut late = 0;
    for seed in 0..runs {
        let mut t = Theft::new(!seed);
        let mut dice = Dice(seed ^ 0xabcd);
        let mut queued: List<(u32, u32, i128)> = List::new();
        let mut instant: List<(u64, i128)> = List::new();
        for _ in 0..25 {
            let before = t.taken();
            let amount = t.dice.amount();
            let clock = t.f.e.ledger().timestamp();
            match dice.below(3) {
                0 => {
                    if let Ok(id) = t.f.queue_transfer(&t.thief, amount) {
                        queued.push((id, t.f.now(), amount));
                    }
                    assert_eq!(t.taken(), before);
                }
                1 => {
                    for (id, since, amount) in core::mem::take(&mut queued) {
                        let had = t.taken();
                        let _ = t.f.client().try_execute_transfer(&id);
                        let got = t.taken() - had;
                        if got == 0 {
                            queued.push((id, since, amount));
                            continue;
                        }
                        assert_eq!(got, amount);
                        assert!(
                            t.f.now() - since >= PRODUCTION_TRANSFER_DELAY,
                            "seed {seed}"
                        );
                        late += 1;
                    }
                }
                _ => {
                    t.f.pay(t.f.owner_rule(), &t.f.owner, &t.thief, amount);
                    instant.push((clock, t.taken() - before));
                    let day: i128 = instant
                        .iter()
                        .filter(|(at, _)| clock - at < 86_400)
                        .map(|(_, moved)| moved)
                        .sum();
                    assert!(day <= CAP, "seed {seed}: {day} in one day");
                }
            }
            t.f.advance(dice.below(PRODUCTION_TRANSFER_DELAY / 2));
        }
    }
    std::println!("{runs} random robberies nobody stopped: {late} queued payments left, each after the whole delay");
    assert!(runs < 20 || late > 0);
}
