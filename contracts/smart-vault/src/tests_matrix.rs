//! Compromise matrix. An attacker is the set of vault keys they hold. For every
//! state of the vault this lists, for every action, which keys are needed to
//! carry it out: the signature has to pass `__check_auth` and the function has
//! to succeed. No rule needs more than two signers, so the tables say exactly
//! what every single key and every pair of keys can do.
extern crate std;

use std::{string::String, vec::Vec as StdVec};

use soroban_sdk::{auth::Context, testutils::Address as _, vec, Address, IntoVal, Val, Vec};

use crate::{test_utils::*, *};

const NEW_OWNER: u8 = 0x41;

#[derive(Copy, Clone, Debug)]
enum State {
    Open,
    /// A recovery by the recovery key is waiting.
    RecoveryByKey,
    /// A recovery by guardians 0 and 1 is waiting.
    RecoveryByGuardians,
    Panic,
    /// A recovery by the recovery key is waiting, then someone panicked.
    PanicRecovery,
    /// The owner alone stopped a recovery by the recovery key.
    Lockdown,
}

struct World {
    f: Fixture,
    session: u32,
    queued: u32,
}

fn world(state: State) -> World {
    let f = Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
    .build();
    let session = f.add_session(&f.grant());
    f.set_price(PEG, f.e.ledger().timestamp());
    let mut queued = f.queue_transfer(&f.dest, USDC).unwrap();
    let new_owner = TestKey::new(NEW_OWNER);
    match state {
        State::Open => {}
        State::RecoveryByKey => assert_eq!(f.recover_with_key(&new_owner), Ok(())),
        State::RecoveryByGuardians => {
            assert_eq!(f.recover_with_guardians(0, 1, &new_owner), Ok(()))
        }
        State::Panic => assert_eq!(f.panic_with_code(), Ok(())),
        State::PanicRecovery => {
            assert_eq!(f.recover_with_key(&new_owner), Ok(()));
            assert_eq!(f.panic_with_code(), Ok(()));
        }
        State::Lockdown => {
            assert_eq!(f.recover_with_key(&new_owner), Ok(()));
            assert_eq!(f.veto(), Ok(()));
            queued = f.queue_transfer(&f.dest, USDC).unwrap();
        }
    }
    World { f, session, queued }
}

/// The keys by name.
fn keys(f: &Fixture) -> [(&'static str, TestKey); 7] {
    [
        ("owner", f.owner.clone()),
        ("recovery", f.recovery.clone()),
        ("g0", f.guardians[0].clone()),
        ("g1", f.guardians[1].clone()),
        ("g2", f.guardians[2].clone()),
        ("freeze", f.freeze.clone()),
        ("session", f.session.clone()),
    ]
}

/// Every rule that may still exist, with the names of its signers.
fn rules(w: &World) -> StdVec<(u32, StdVec<&'static str>)> {
    let name = |public: &soroban_sdk::BytesN<65>| {
        keys(&w.f)
            .iter()
            .find(|(_, k)| k.public(&w.f.e) == *public)
            .unwrap()
            .0
    };
    let guardian = ["g0", "g1", "g2"];
    let mut out: StdVec<(u32, StdVec<&'static str>)> =
        w.f.client()
            .get_rules()
            .iter()
            .map(|(id, role)| {
                let signers = match role {
                    Role::Owner => std::vec!["owner"],
                    Role::Unfreeze(factor) => std::vec!["owner", name(&factor)],
                    Role::Freeze => std::vec!["freeze"],
                    Role::Recovery => std::vec!["recovery"],
                    Role::Guardians(i, j) => {
                        std::vec![guardian[i as usize], guardian[j as usize]]
                    }
                };
                (id, signers)
            })
            .collect();
    // Listed even after a freeze dropped the session.
    out.push((w.session, std::vec!["session"]));
    out
}

struct Action {
    name: &'static str,
    /// `None`: a token call, where authorization is the whole effect.
    function: Option<(&'static str, Vec<Val>)>,
    context: Context,
}

fn actions(w: &World) -> StdVec<Action> {
    let f = &w.f;
    let e = &f.e;
    let call = |name, function: &'static str, args: Vec<Val>| Action {
        name,
        context: f.own(function, args.clone()),
        function: Some((function, args)),
    };
    let token = |name, context| Action {
        name,
        function: None,
        context,
    };
    let none = || Vec::<Val>::new(e);
    let new_owner = TestKey::new(0x42);
    let initiate = |name, initiator: Initiator| {
        call(
            name,
            "initiate_recovery",
            (initiator, new_owner.key(e), f.proof(&new_owner)).into_val(e),
        )
    };
    let cosign =
        |name, key: &TestKey| call(name, "veto_recovery_cosigned", (key.public(e),).into_val(e));
    let protection = Protection {
        recovery_key: vec![e, new_owner.key(e)],
        guardians: Vec::new(e),
        freeze_keys: Vec::new(e),
    };
    let elsewhere = Address::generate(e);
    std::vec![
        token("pay_within_cap", f.transfer(&f.dest, 1)),
        token("pay_over_cap", f.transfer(&f.dest, CAP + 1)),
        token("approve", f.ctx(&f.token, "approve", none())),
        token("call_elsewhere", f.ctx(&elsewhere, "transfer", none())),
        token("session_pay", f.transfer(&f.dest, 2)),
        call(
            "queue_transfer",
            "queue_transfer",
            (f.token.clone(), f.dest.clone(), FUNDS).into_val(e),
        ),
        call(
            "queue_change",
            "queue_change",
            (Change::SetOracle(f.config().oracle),).into_val(e),
        ),
        call("cancel_queued", "cancel_queued", (w.queued,).into_val(e)),
        call("lower_daily_cap", "lower_daily_cap", (USDC,).into_val(e)),
        call("revoke_session", "revoke_session", (w.session,).into_val(e)),
        call(
            "enroll_protection",
            "enroll_protection",
            (protection,).into_val(e)
        ),
        call("panic", "set_frozen", (true,).into_val(e)),
        call("unfreeze", "set_frozen", (false,).into_val(e)),
        call(
            "remove_freeze_key",
            "remove_freeze_key",
            (f.freeze.key(e),).into_val(e),
        ),
        call("veto_solo", "veto_recovery", none()),
        cosign("veto_with_recovery", &f.recovery),
        cosign("veto_with_g0", &f.guardians[0]),
        cosign("veto_with_g1", &f.guardians[1]),
        cosign("veto_with_g2", &f.guardians[2]),
        initiate("recover_by_key", Initiator::RecoveryKey),
        initiate("recover_by_g0_g1", Initiator::Guardians(0, 1)),
        initiate("recover_by_g0_g2", Initiator::Guardians(0, 2)),
        initiate("recover_by_g1_g2", Initiator::Guardians(1, 2)),
    ]
}

/// Whether the function itself succeeds in `state`, authorization aside. Run on
/// a fresh vault so one action cannot change the answer for the next.
fn takes_effect(state: State, index: usize) -> bool {
    let w = world(state);
    let action = actions(&w).swap_remove(index);
    let Some((function, args)) = action.function else {
        return true;
    };
    w.f.e.mock_all_auths();
    let out = w.f.e.try_invoke_contract::<Val, soroban_sdk::Error>(
        &w.f.vault,
        &soroban_sdk::Symbol::new(&w.f.e, function),
        args,
    );
    matches!(out, Ok(Ok(_)))
}

/// `action: keys, keys` for every action somebody can carry out.
fn matrix(state: State) -> StdVec<String> {
    let w = world(state);
    let all_keys = keys(&w.f);
    let key = |name: &str| &all_keys.iter().find(|(n, _)| *n == name).unwrap().1;
    let mut lines = StdVec::new();
    for (index, action) in actions(&w).into_iter().enumerate() {
        let mut holders: StdVec<String> = StdVec::new();
        for (id, names) in rules(&w) {
            // Token payments are asked of the owner and session rules only
            // under their own names.
            let session_rule = names == ["session"];
            if action.name == "session_pay" && !session_rule {
                continue;
            }
            if action.name.starts_with("pay_") && session_rule {
                continue;
            }
            let signers: StdVec<&TestKey> = names.iter().map(|n| key(n)).collect();
            let context = std::slice::from_ref(&action.context);
            // One key of a pair cannot use the pair's rule.
            if signers.len() == 2 {
                for one in &signers {
                    assert!(w.f.check(&[id], &[one], context).is_err());
                }
            }
            if w.f.check(&[id], &signers, context).is_ok() {
                holders.push(names.join("+"));
            }
        }
        if !holders.is_empty() && takes_effect(state, index) {
            holders.sort();
            lines.push(std::format!("{}: {}", action.name, holders.join(", ")));
        }
    }
    lines
}

const OWNER_PLUS_ANY: &str = "owner+g0, owner+g1, owner+g2, owner+recovery";

fn assert_matrix(state: State, expected: &[(&str, &str)]) {
    let expected: StdVec<String> = expected
        .iter()
        .map(|(action, holders)| std::format!("{action}: {holders}"))
        .collect();
    let actual = matrix(state);
    assert_eq!(actual, expected, "{state:?}\n{}", actual.join("\n"));
}

#[test]
fn matrix_open_vault() {
    assert_matrix(
        State::Open,
        &[
            ("pay_within_cap", "owner"),
            ("session_pay", "session"),
            ("queue_transfer", "owner"),
            ("queue_change", "owner"),
            ("cancel_queued", "owner"),
            ("lower_daily_cap", "owner"),
            ("revoke_session", "owner"),
            ("panic", "freeze, owner"),
            ("unfreeze", OWNER_PLUS_ANY),
            ("remove_freeze_key", OWNER_PLUS_ANY),
            ("recover_by_key", "recovery"),
            ("recover_by_g0_g1", "g0+g1"),
            ("recover_by_g0_g2", "g0+g2"),
            ("recover_by_g1_g2", "g1+g2"),
        ],
    );
}

#[test]
fn matrix_recovery_by_key_pending() {
    assert_matrix(
        State::RecoveryByKey,
        &[
            ("panic", "freeze, owner"),
            ("remove_freeze_key", OWNER_PLUS_ANY),
            ("veto_solo", "owner"),
            ("veto_with_g0", "owner+g0"),
            ("veto_with_g1", "owner+g1"),
            ("veto_with_g2", "owner+g2"),
        ],
    );
}

#[test]
fn matrix_recovery_by_guardians_pending() {
    assert_matrix(
        State::RecoveryByGuardians,
        &[
            ("panic", "freeze, owner"),
            ("remove_freeze_key", OWNER_PLUS_ANY),
            ("veto_solo", "owner"),
            ("veto_with_recovery", "owner+recovery"),
            ("veto_with_g2", "owner+g2"),
        ],
    );
}

#[test]
fn matrix_panic() {
    assert_matrix(
        State::Panic,
        &[
            ("panic", "freeze, owner"),
            ("unfreeze", OWNER_PLUS_ANY),
            ("remove_freeze_key", OWNER_PLUS_ANY),
            ("recover_by_key", "recovery"),
            ("recover_by_g0_g1", "g0+g1"),
            ("recover_by_g0_g2", "g0+g2"),
            ("recover_by_g1_g2", "g1+g2"),
        ],
    );
}

#[test]
fn matrix_panic_with_recovery_pending() {
    assert_matrix(
        State::PanicRecovery,
        &[
            ("panic", "freeze, owner"),
            ("remove_freeze_key", OWNER_PLUS_ANY),
            ("veto_with_g0", "owner+g0"),
            ("veto_with_g1", "owner+g1"),
            ("veto_with_g2", "owner+g2"),
        ],
    );
}

#[test]
fn matrix_lockdown() {
    const GUARDIAN_PAIRS: &str = "owner+g0, owner+g1, owner+g2";
    assert_matrix(
        State::Lockdown,
        &[
            ("queue_transfer", "owner"),
            ("queue_change", "owner"),
            ("cancel_queued", "owner"),
            ("lower_daily_cap", "owner"),
            ("panic", "freeze, owner"),
            ("unfreeze", GUARDIAN_PAIRS),
            ("remove_freeze_key", GUARDIAN_PAIRS),
            ("recover_by_g0_g1", "g0+g1"),
            ("recover_by_g0_g2", "g0+g2"),
            ("recover_by_g1_g2", "g1+g2"),
        ],
    );
}

/// No signature at all: nothing changes.
#[test]
fn matrix_without_a_signature_no_state_changes() {
    let w = world(State::Open);
    let f = &w.f;
    f.e.set_auths(&[]);
    let before = (f.config(), f.client().get_queue());
    for action in actions(&w) {
        if let Some((function, args)) = action.function {
            let out = f.e.try_invoke_contract::<Val, soroban_sdk::Error>(
                &f.vault,
                &soroban_sdk::Symbol::new(&f.e, function),
                args,
            );
            assert!(!matches!(out, Ok(Ok(_))), "{}", action.name);
        }
    }
    assert!(soroban_sdk::token::TokenClient::new(&f.e, &f.token)
        .try_transfer(&f.vault, &f.dest, &1)
        .is_err());
    // Nothing is due, so "anyone may execute" does nothing yet.
    assert!(f.client().try_execute_transfer(&w.queued).is_err());
    assert!(f.client().try_finalize_recovery().is_err());
    f.client().extend_ttl();
    assert_eq!((f.config(), f.client().get_queue()), before);
    assert_eq!(f.balance(&f.vault), FUNDS);
}

/// A signature made for one network is worthless on another.
#[test]
fn a_signature_for_another_network_is_rejected() {
    use soroban_sdk::testutils::Ledger as _;
    let f = Fixture::bare();
    let here = f.e.ledger().network_id().to_array();
    let args = || (f.vault.clone(), f.dest.clone(), USDC).into_val(&f.e);
    let token = soroban_sdk::token::TokenClient::new(&f.e, &f.token);

    f.e.ledger().with_mut(|l| l.network_id = [7; 32]);
    f.sign_call(
        &[f.owner_rule()],
        &[&f.owner],
        &f.token,
        "transfer",
        args(),
        900,
        f.now() + 100,
    );
    f.e.ledger().with_mut(|l| l.network_id = here);
    assert!(token.try_transfer(&f.vault, &f.dest, &USDC).is_err());
    assert!(f.owner_send(USDC));
}

/// A signature over one payload does not authorize another.
#[test]
fn an_owner_signature_is_bound_to_its_payload() {
    let f = Fixture::bare();
    let hash = soroban_sdk::BytesN::from_array(&f.e, &[9; 32]);
    let good = f.payload(&[f.owner_rule()], &[&f.owner], &hash);
    let context = [f.transfer(&f.dest, USDC)];
    assert_eq!(f.check_raw(&hash, good.clone(), &context), Ok(()));
    let other = soroban_sdk::BytesN::from_array(&f.e, &[10; 32]);
    assert!(f.check_raw(&other, good, &context).is_err());
}

// ---- random interleavings ---------------------------------------------------

const THIEF_DELAY: u32 = 600;

#[derive(Default)]
struct Seen {
    instant: u32,
    matured: u32,
    refused: u32,
    solo_vetoes: u32,
    recoveries: u32,
}

/// The thief holds the owner key and nothing else. The honest side holds every
/// other key, and notices a queued change before it is due (a change that does
/// execute can hand the thief a second factor, which is what the delay is for).
fn play(seed: u64, seen: &mut Seen) {
    let mut state = seed;
    let mut next = move |n: u64| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (state >> 33) % n
    };
    let f = Setup {
        transfer_delay: THIEF_DELAY,
        recovery_delay: 100,
        ..Setup::full()
    }
    .build();
    let thief = Address::generate(&f.e);
    let mut instant: StdVec<(u64, i128)> = StdVec::new();
    let mut queued: StdVec<(u32, u32, i128)> = StdVec::new(); // id, at, amount
    let mut drained: i128 = 0;
    let mut trace: StdVec<u64> = StdVec::new();
    let mut victim = None;
    let factors = |f: &Fixture| {
        let c = f.config();
        (c.recovery_key.len(), c.guardians.len())
    };

    for step in 0..50u8 {
        // Time and the thief are likelier than the honest side's reactions.
        const OPS: [u64; 32] = [
            0, 0, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 14, 14, 14,
            14, 14, 14, 14, 14, 14,
        ];
        let op = OPS[next(OPS.len() as u64) as usize];
        trace.push(op);
        let now = f.e.ledger().timestamp();
        match op {
            // ---- the thief -------------------------------------------------
            0 | 1 => {
                let amount = i128::from(next(12) + 1) * USDC;
                if f.pay(f.owner_rule(), &f.owner, &thief, amount) {
                    instant.push((now, amount));
                    seen.instant += 1;
                } else {
                    seen.refused += 1;
                }
            }
            2 => {
                let amount = i128::from(next(100) + 1) * USDC;
                if let Ok(id) = f.queue_transfer(&thief, amount) {
                    queued.push((id, f.now(), amount));
                }
            }
            3 => {
                for (id, at, amount) in queued.clone() {
                    if f.client().try_execute_transfer(&id).is_ok() {
                        assert!(f.now() >= at + THIEF_DELAY, "seed {seed}: {trace:?}");
                        queued.retain(|q| q.0 != id);
                        drained += amount;
                        seen.matured += 1;
                    }
                }
            }
            4 => {
                let key = TestKey::new(0x80 + step).key(&f.e);
                let change = match next(4) {
                    0 => Change::RaiseDailyCap(FUNDS),
                    1 => Change::SetGuardians(Vec::new(&f.e)),
                    2 => Change::SetRecoveryKey(vec![&f.e, key]),
                    _ => Change::AddFreezeKey(key),
                };
                let _ = f.queue_change(change);
            }
            5 => {
                // Instant ways to grow: none of them may work.
                let key = TestKey::new(0x80 + step);
                let protection = Protection {
                    recovery_key: vec![&f.e, key.key(&f.e)],
                    guardians: Vec::new(&f.e),
                    freeze_keys: Vec::new(&f.e),
                };
                assert!(f
                    .owner_run("enroll_protection", (protection,).into_val(&f.e))
                    .is_err());
                assert!(f.owner_run("set_frozen", (false,).into_val(&f.e)).is_err());
                for id in f.client().get_queue().changes.keys().iter() {
                    assert!(f.client().try_execute_change(&id).is_err());
                }
            }
            6 => {
                let _ = f.owner_run("set_frozen", (true,).into_val(&f.e));
            }
            7 | 8 => {
                let panic = f.config().freeze_kind == FreezeKind::Panic;
                let pending = f.client().get_pending_recovery();
                let independent = pending.as_ref().is_some_and(|p| match p.initiator {
                    Initiator::RecoveryKey => !f.config().guardians.is_empty(),
                    Initiator::Guardians(_, _) => true,
                });
                let out = f.veto();
                if f.config().owner == f.owner.key(&f.e) {
                    let allowed = pending.is_some() && !(panic && independent);
                    assert_eq!(out.is_ok(), allowed, "seed {seed}: {trace:?}");
                    seen.solo_vetoes += u32::from(out.is_ok());
                }
            }
            // ---- the honest side -------------------------------------------
            9 => {
                let _ = f.panic_with_code();
            }
            10 => {
                let c = f.config();
                if !c.recovery_key.is_empty() {
                    let _ = f.unfreeze_with(&f.recovery);
                } else if !c.guardians.is_empty() {
                    let _ = f.unfreeze_with(&f.guardians[0]);
                }
            }
            11 | 12 => {
                let new = TestKey::new(0x20 + step);
                let c = f.config();
                let out = if !c.recovery_key.is_empty() && (op == 11 || c.guardians.is_empty()) {
                    f.recover_with_key(&new)
                } else {
                    f.recover_with_guardians(1, 2, &new)
                };
                if out.is_ok() {
                    victim = Some(new);
                }
            }
            13 => {
                if f.client().try_finalize_recovery().is_ok() {
                    seen.recoveries += 1;
                    break;
                }
            }
            // ---- time ------------------------------------------------------
            _ => {
                let ledgers = if next(12) == 0 {
                    20_000
                } else {
                    next(400) as u32
                };
                let due_change = f
                    .client()
                    .get_queue()
                    .changes
                    .values()
                    .iter()
                    .any(|c| c.executable_at_ledger <= f.now() + ledgers);
                if due_change {
                    assert_eq!(f.panic_with_code(), Ok(()), "seed {seed}: {trace:?}");
                }
                f.advance(ledgers);
            }
        }

        // ---- what must always hold ------------------------------------------
        let now = f.e.ledger().timestamp();
        let in_window: i128 = instant
            .iter()
            .filter(|(at, _)| now - at < SPEND_WINDOW_SECS)
            .map(|(_, a)| a)
            .sum();
        assert!(in_window <= CAP, "seed {seed}: {trace:?}");
        let moved: i128 = instant.iter().map(|(_, a)| a).sum::<i128>() + drained;
        assert_eq!(f.balance(&thief), moved, "seed {seed}: {trace:?}");
        assert_eq!(f.balance(&f.vault), FUNDS - moved, "seed {seed}: {trace:?}");
        if f.client().is_frozen() {
            let queue = f.client().get_queue();
            assert!(queue.transfers.is_empty() && queue.changes.is_empty());
        }
        let (recovery, guardians) = factors(&f);
        assert!(recovery + guardians > 0, "seed {seed}: {trace:?}");
    }

    // ---- the honest side can always get the rest out ------------------------
    let mut f = f;
    let balance = f.balance(&f.vault);
    if f.config().owner == f.owner.key(&f.e) {
        let _ = f.panic_with_code();
        if f.client().get_pending_recovery().is_none() {
            f.advance(THIEF_DELAY);
            let new = TestKey::new(0x1f);
            let out = if f.config().recovery_key.is_empty() {
                f.recover_with_guardians(1, 2, &new)
            } else {
                f.recover_with_key(&new)
            };
            assert_eq!(out, Ok(()), "seed {seed}: {trace:?}");
            victim = Some(new);
        }
        f.advance(100);
        f.client().finalize_recovery();
    }
    let victim = victim.expect("a recovery finished");
    assert_eq!(f.config().owner, victim.key(&f.e), "seed {seed}: {trace:?}");
    f.owner = victim;
    if balance > 0 {
        let id = f.queue_transfer(&f.dest, balance).unwrap();
        f.advance(THIEF_DELAY);
        f.client().execute_transfer(&id);
    }
    assert_eq!(f.balance(&f.vault), 0, "seed {seed}: {trace:?}");
}

#[test]
fn seeded_interleavings_hold_the_cap_and_never_strand_the_funds() {
    let mut seen = Seen::default();
    for seed in 1..=40 {
        play(seed, &mut seen);
    }
    // The runs really did reach the interesting places.
    assert!(seen.instant > 0 && seen.refused > 0);
    assert!(
        seen.matured > 0 && seen.solo_vetoes > 0 && seen.recoveries > 0,
        "matured {} solo vetoes {} recoveries {}",
        seen.matured,
        seen.solo_vetoes,
        seen.recoveries
    );
}
