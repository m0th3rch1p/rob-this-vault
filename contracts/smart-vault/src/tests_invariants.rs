//! The six promises of the vault, each tested by name.
extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    vec, Address, IntoVal, Vec,
};

use crate::{test_utils::*, *};

const THIEF: u8 = 0x60;
const VICTIM: u8 = 0x61;

fn demo() -> Setup {
    Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
}

fn factors(f: &Fixture) -> (Vec<Key>, Vec<Key>) {
    let config = f.config();
    (config.recovery_key, config.guardians)
}

/// Every instant thing the owner key can try in order to gain or drop a factor.
fn owner_tries_everything(f: &Fixture) {
    let thief = TestKey::new(THIEF).key(&f.e);
    let protection = Protection {
        recovery_key: vec![&f.e, thief.clone()],
        guardians: Vec::new(&f.e),
        freeze_keys: Vec::new(&f.e),
    };
    let e = &f.e;
    let _ = f.owner_run("enroll_protection", (protection,).into_val(e));
    let _ = f.queue_change(Change::SetRecoveryKey(vec![e, thief.clone()]));
    let _ = f.queue_change(Change::SetRecoveryKey(Vec::new(e)));
    let _ = f.queue_change(Change::SetGuardians(Vec::new(e)));
    let _ = f.owner_run("set_frozen", (false,).into_val(e));
    let _ = f.owner_run("remove_freeze_key", (f.freeze.key(e),).into_val(e));
    for id in f.client().get_queue().changes.keys().iter() {
        assert!(f.client().try_execute_change(&id).is_err());
    }
    let _ = f.veto();
}

#[test]
fn i1_one_owner_signature_never_moves_more_than_the_cap_in_24_hours() {
    let f = Fixture::enrolled();
    let start = f.e.ledger().timestamp();
    let thief = Address::generate(&f.e);
    let rule = f.owner_rule();
    // Every step of an hour for a day: however it is split, the cap holds.
    let mut moved = 0;
    for hour in 0..24 {
        f.e.ledger()
            .with_mut(|l| l.timestamp = start + hour * 3_600);
        for amount in [7 * USDC, 3 * USDC, 1] {
            let two = [f.transfer(&thief, amount), f.transfer(&thief, amount)];
            assert!(
                f.check(&[rule, rule], &[&f.owner], &two).is_err() || 2 * amount <= CAP - moved
            );
            moved = CAP - f.client().instant_remaining();
            let left = CAP - moved;
            if f.pay(rule, &f.owner, &thief, amount) {
                assert!(amount <= left);
                moved += amount;
            }
            assert!(moved <= CAP);
        }
    }
    assert!(f.balance(&thief) <= CAP);
    assert!(f.balance(&f.vault) >= FUNDS - CAP);
}

#[test]
fn i2_the_owner_alone_never_gains_a_second_factor_before_the_delay() {
    for (recovery, guardians) in [(true, true), (true, false), (false, true)] {
        for state in 0..3 {
            let f = Setup {
                recovery,
                guardians,
                ..demo()
            }
            .build();
            let before = factors(&f);
            let victim = TestKey::new(VICTIM);
            // Unfrozen, then during each kind of recovery.
            if state > 0 {
                if state == 2 {
                    assert_eq!(f.panic_with_code(), Ok(()));
                }
                if recovery {
                    assert_eq!(f.recover_with_key(&victim), Ok(()));
                } else {
                    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
                }
            }
            owner_tries_everything(&f);
            let after = factors(&f);
            // Factors may only be lost by a veto, never gained.
            assert!(after.0.iter().all(|k| before.0.contains(&k)));
            assert!(after.1.iter().all(|k| before.1.contains(&k)));
        }
    }
}

#[test]
fn i3_after_any_freeze_both_queues_are_empty() {
    let fill = |f: &Fixture| {
        f.queue_transfer(&f.dest, USDC).unwrap();
        f.queue_change(Change::RaiseDailyCap(FUNDS)).unwrap();
        f.add_session(&f.grant());
        f.queue_transfer(&f.dest, USDC).unwrap();
    };
    let assert_empty = |f: &Fixture| {
        let queue = f.client().get_queue();
        assert!(queue.transfers.is_empty() && queue.changes.is_empty());
        assert!(f.client().get_sessions().is_empty());
    };
    let victim = TestKey::new(VICTIM);
    type Freeze<'a> = &'a dyn Fn(&Fixture) -> Result<(), u32>;
    let freezes: [Freeze; 4] = [
        &|f| f.panic_with_code(),
        &|f| f.owner_run("set_frozen", (true,).into_val(&f.e)),
        &|f| f.recover_with_key(&victim),
        &|f| f.recover_with_guardians(1, 2, &victim),
    ];
    for freeze in freezes {
        let f = demo().build();
        fill(&f);
        assert_eq!(freeze(&f), Ok(()));
        assert!(f.client().is_frozen());
        assert_empty(&f);
    }
}

const FACTOR_SETS: [(bool, bool); 3] = [(true, true), (true, false), (false, true)];

fn with_factors(recovery: bool, guardians: bool) -> Fixture {
    Setup {
        recovery,
        guardians,
        ..demo()
    }
    .build()
}

fn withdraw_all(f: &Fixture) {
    let balance = f.balance(&f.vault);
    let id = f.queue_transfer(&f.dest, balance).unwrap();
    f.advance(120);
    f.client().execute_transfer(&id);
    assert_eq!(f.balance(&f.vault), 0);
}

/// One exception, tested below: a vault whose only second factor is a recovery
/// key, against a thief who keeps vetoing.
#[test]
fn i4_funds_are_never_stuck_for_the_honest_side() {
    for (recovery, guardians) in FACTOR_SETS {
        // The owner with any one enrolled factor.
        let f = with_factors(recovery, guardians);
        let mut factors = std::vec::Vec::new();
        if recovery {
            factors.push(f.recovery.clone());
        }
        if guardians {
            factors.extend(f.guardians.clone());
        }
        for factor in &factors {
            assert_eq!(f.panic_with_code(), Ok(()));
            assert_eq!(f.unfreeze_with(factor), Ok(()));
        }
        withdraw_all(&f);

        // A full recovery credential and the freeze code, against a thief who
        // holds the owner key and vetoes whenever allowed.
        let mut f = with_factors(recovery, guardians);
        let victim = TestKey::new(VICTIM);
        assert_eq!(f.panic_with_code(), Ok(()));
        if recovery {
            assert_eq!(f.recover_with_key(&victim), Ok(()));
        } else {
            assert_eq!(f.recover_with_guardians(0, 2, &victim), Ok(()));
        }
        let stalemate = recovery && !guardians;
        if !stalemate {
            assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
        }
        f.advance(12);
        f.client().finalize_recovery();
        f.owner = victim;
        withdraw_all(&f);
    }
}

/// The exception to I4. The thief cannot take the money, but while they keep
/// vetoing, someone who holds only the recovery key cannot get it either.
#[test]
fn i4_exception_a_single_factor_stalemate() {
    let f = with_factors(true, false);
    let victim = TestKey::new(VICTIM);
    assert_eq!(f.panic_with_code(), Ok(()));
    for round in 0..5 {
        assert_eq!(f.recover_with_key(&victim), Ok(()), "round {round}");
        assert_eq!(f.veto(), Ok(()), "round {round}");
        assert_eq!(f.config().freeze_kind, FreezeKind::Panic);
        assert!(!f.owner_send(1));
        f.advance(60);
    }
    assert_eq!(f.balance(&f.vault), FUNDS);
    // The owner key and the recovery key in the same hands end it.
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    withdraw_all(&f);
}

#[test]
fn i5_solo_action_never_removes_the_last_second_factor_before_the_delay() {
    for (recovery, guardians) in [(true, true), (true, false), (false, true)] {
        let f = Setup {
            recovery,
            guardians,
            ..demo()
        }
        .build();
        // Recoveries the owner keeps vetoing, with every factor in turn.
        for round in 0..4u8 {
            let new = TestKey::new(VICTIM + round);
            let config = f.config();
            let started = if !config.recovery_key.is_empty() && round % 2 == 0 {
                f.recover_with_key(&new)
            } else if !config.guardians.is_empty() {
                f.recover_with_guardians(0, 1, &new)
            } else {
                f.recover_with_key(&new)
            };
            assert_eq!(started, Ok(()));
            assert_eq!(f.veto(), Ok(()));
            owner_tries_everything(&f);
            let (r, g) = factors(&f);
            assert!(!r.is_empty() || !g.is_empty());
            f.advance(60);
        }
    }
}

#[test]
fn i6_after_a_panic_the_owner_key_alone_cannot_stop_a_recovery() {
    for by_guardians in [false, true] {
        let f = demo().build();
        let victim = TestKey::new(VICTIM);
        assert_eq!(f.panic_with_code(), Ok(()));
        if by_guardians {
            assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
        } else {
            assert_eq!(f.recover_with_key(&victim), Ok(()));
        }
        owner_tries_everything(&f);
        assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
        assert_eq!(f.owner_run("set_frozen", (true,).into_val(&f.e)), Ok(()));
        assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
        f.advance(12);
        f.client().finalize_recovery();
        assert_eq!(f.config().owner, victim.key(&f.e));
    }
}
