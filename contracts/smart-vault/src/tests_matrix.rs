//! PIVOT-SEC-1 compromise matrix, contract side. Each attacker is the set of
//! vault keys they hold; signatures are real and checked by `__check_auth`.
//!
//! (b) email, (c) Google, (d) SIM, (h) Maweng server and (a) the unlocked phone
//! without the fingerprint hold no vault key: they are "stranger" here.
extern crate std;

use std::{format, string::String, vec::Vec as StdVec};

use soroban_sdk::{testutils::Ledger as _, vec, IntoVal, Val, Vec};

use crate::{test_utils::*, *};

const STRANGER: u8 = 0x40;
const NEW_OWNER: u8 = 0x41;

struct Ctx {
    name: &'static str,
    context: soroban_sdk::auth::Context,
}

/// Every call a vault signature could be asked to cover.
fn contexts(f: &Fixture) -> StdVec<Ctx> {
    let e = &f.e;
    let key = TestKey::new(STRANGER).key(e);
    let none = || Vec::<Val>::new(e);
    let c = |name, context| Ctx { name, context };
    let initiate = |i: Initiator| f.own("initiate_recovery", (i,).into_val(e));
    let elsewhere = soroban_sdk::Address::from_str(
        e,
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    );
    std::vec![
        c("transfer_dest", f.transfer(&f.dest, USDC)),
        c("transfer_elsewhere", f.transfer(&elsewhere, USDC)),
        c("token_approve", f.ctx(&f.token, "approve", none())),
        c("pact_approve", f.ctx(&elsewhere, "approve", none())),
        c("freeze", f.own("set_frozen", (true,).into_val(e))),
        c("unfreeze", f.own("set_frozen", (false,).into_val(e))),
        c(
            "add_freeze_key",
            f.own("add_freeze_key", (key.clone(),).into_val(e))
        ),
        c(
            "remove_freeze_key",
            f.own("remove_freeze_key", (key.clone(),).into_val(e))
        ),
        c(
            "set_recovery_key",
            f.own("set_recovery_key", (Some(key.clone()),).into_val(e))
        ),
        c("set_guardians", f.own("set_guardians", none())),
        c("initiate_by_recovery_key", initiate(Initiator::RecoveryKey)),
        c(
            "initiate_by_guardians_01",
            initiate(Initiator::Guardians(0, 1))
        ),
        c(
            "initiate_by_guardians_02",
            initiate(Initiator::Guardians(0, 2))
        ),
        c(
            "initiate_by_guardians_12",
            initiate(Initiator::Guardians(1, 2))
        ),
        c("veto", f.own("veto_recovery", none())),
        c("add_session", f.own("add_session", none())),
        c("revoke_session", f.own("revoke_session", none())),
        c("set_oracle", f.own("set_oracle", none())),
    ]
}

/// Every context `key` alone can authorize, trying every rule the vault has.
fn allowed(f: &Fixture, key: &TestKey, rules: &[u32]) -> StdVec<&'static str> {
    contexts(f)
        .into_iter()
        .filter(|c| {
            rules.iter().any(|r| {
                f.check(&[*r], &[key], std::slice::from_ref(&c.context))
                    .is_ok()
            })
        })
        .map(|c| c.name)
        .collect()
}

/// Enrolled vault with a session key; returns every rule id, dead ones included.
fn setup() -> (Fixture, StdVec<u32>) {
    let f = Fixture::enrolled();
    let session = f.add_session(&f.grant());
    let mut rules: StdVec<u32> = f.client().get_rules().keys().iter().collect();
    rules.push(session);
    (f, rules)
}

fn attackers(f: &Fixture) -> [(&'static str, TestKey); 7] {
    [
        ("stranger", TestKey::new(STRANGER)),
        ("guardian_0", f.guardians[0].clone()),
        ("guardian_1", f.guardians[1].clone()),
        ("guardian_2", f.guardians[2].clone()),
        ("recovery_file", f.recovery.clone()),
        ("freeze_code", f.freeze.clone()),
        ("session_key", f.session.clone()),
    ]
}

fn expect(f: &Fixture, rules: &[u32], table: &[(&str, &[&str])], state: &str) {
    for (name, key) in attackers(f) {
        let want = table
            .iter()
            .find(|(n, _)| *n == name)
            .map_or(&[][..], |(_, w)| *w);
        assert_eq!(allowed(f, &key, rules), want, "{name} while {state}");
    }
}

#[test]
fn matrix_unfrozen_each_attacker_key_can_do_exactly_this() {
    let (f, rules) = setup();
    expect(
        &f,
        &rules,
        &[
            ("recovery_file", &["initiate_by_recovery_key"]),
            ("freeze_code", &["freeze"]),
            ("session_key", &["transfer_dest"]),
        ],
        "unfrozen",
    );
    // The control: the same harness lets the owner do everything.
    assert_eq!(allowed(&f, &f.owner, &rules).len(), contexts(&f).len());
}

#[test]
fn matrix_frozen_no_single_key_can_spend_unfreeze_or_change_signers() {
    let (f, rules) = setup();
    assert_eq!(
        f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, 1),
        Ok(())
    );
    expect(
        &f,
        &rules,
        &[
            ("recovery_file", &["initiate_by_recovery_key"]),
            ("freeze_code", &["freeze"]),
        ],
        "frozen",
    );
    // The owner alone (a phone thief who could sign) is held too.
    assert_eq!(allowed(&f, &f.owner, &rules), ["freeze", "veto"]);
}

#[test]
fn matrix_recovery_pending_only_the_owner_can_veto() {
    let (f, rules) = setup();
    let rule = f.rule(Role::Guardians(0, 1));
    let signers = [&f.guardians[0], &f.guardians[1]];
    let new_owner = TestKey::new(NEW_OWNER);
    assert_eq!(
        f.initiate(rule, &signers, Initiator::Guardians(0, 1), &new_owner),
        Ok(())
    );
    expect(
        &f,
        &rules,
        &[
            // Passes the signature check; the vault then refuses a second recovery.
            ("recovery_file", &["initiate_by_recovery_key"]),
            ("freeze_code", &["freeze"]),
        ],
        "a recovery is pending",
    );
    // The proposed key has no rights until the wait is over.
    assert_eq!(allowed(&f, &new_owner, &rules), [""; 0]);
    // The next ledger, so the second request has a nonce of its own.
    f.advance(1);
    assert_eq!(
        f.initiate(
            f.rule(Role::Recovery),
            &[&f.recovery],
            Initiator::RecoveryKey,
            &TestKey::new(0x42)
        ),
        Err(VaultError::RecoveryAlreadyPending as u32)
    );
}

/// The Maweng server, or anyone with no signature at all.
#[test]
fn matrix_without_a_signature_no_state_changes() {
    let (f, _) = setup();
    let session = f.client().get_sessions().keys().get_unchecked(0);
    let key = TestKey::new(STRANGER).key(&f.e);
    let before = f.client().get_config();
    f.e.set_auths(&[]);
    let v = f.client();
    assert!(v.try_set_frozen(&true).is_err());
    assert!(v.try_set_frozen(&false).is_err());
    assert!(v.try_add_freeze_key(&key).is_err());
    assert!(v.try_remove_freeze_key(&f.freeze.key(&f.e)).is_err());
    assert!(v.try_set_recovery_key(&None).is_err());
    assert!(v.try_set_guardians(&vec![&f.e]).is_err());
    assert!(v
        .try_initiate_recovery(
            &Initiator::RecoveryKey,
            &key,
            &f.proof(&TestKey::new(STRANGER))
        )
        .is_err());
    assert!(v.try_veto_recovery().is_err());
    assert!(v.try_add_session(&f.grant()).is_err());
    assert!(v.try_revoke_session(&session).is_err());
    assert!(v.try_set_oracle(&before.oracle).is_err());
    // Nothing is waiting, so "anyone may finalize" finishes nothing.
    assert_eq!(
        code(v.try_finalize_recovery()),
        err(VaultError::NoPendingRecovery)
    );
    v.extend_ttl();
    assert!(soroban_sdk::token::TokenClient::new(&f.e, &f.token)
        .try_transfer(&f.vault, &f.dest, &1)
        .is_err());
    assert_eq!(v.get_config(), before);
    assert_eq!(f.balance(&f.vault), 1_000 * USDC);
}

/// A signature made for one network is worthless on another.
#[test]
fn a_signature_for_another_network_is_rejected() {
    let f = Fixture::bare();
    let rule = f.owner_rule();
    let here = f.e.ledger().network_id().to_array();
    let args = || (f.vault.clone(), f.dest.clone(), USDC).into_val(&f.e);
    let expiry = f.e.ledger().sequence() + 100;
    let token = soroban_sdk::token::TokenClient::new(&f.e, &f.token);

    f.e.ledger().with_mut(|l| l.network_id = [7; 32]);
    f.sign_call(
        &[rule],
        &[&f.owner],
        &f.token,
        "transfer",
        args(),
        1,
        expiry,
    );
    f.e.ledger().with_mut(|l| l.network_id = here);
    assert!(token.try_transfer(&f.vault, &f.dest, &USDC).is_err());

    assert!(f.send(rule, &f.owner, USDC, 1));
}

/// A signature over one vault's digest does not open another vault.
#[test]
fn an_owner_signature_is_bound_to_its_vault() {
    let f = Fixture::bare();
    let hash = soroban_sdk::BytesN::from_array(&f.e, &[9; 32]);
    let rule = f.owner_rule();
    let good = f.payload(&[rule], &[&f.owner], &hash);
    let context = [f.transfer(&f.dest, USDC)];
    assert_eq!(f.check_raw(&hash, good.clone(), &context), Ok(()));
    // Same signature, different signed payload hash.
    let other = soroban_sdk::BytesN::from_array(&f.e, &[10; 32]);
    assert!(f.check_raw(&other, good, &context).is_err());
}

/// (f) The recovery file and its password: nothing for 48 hours, everything
/// after them unless the owner vetoes.
#[test]
fn a_stolen_recovery_file_cannot_spend_or_finish_inside_48_hours() {
    let f = Fixture::enrolled();
    let thief = TestKey::new(NEW_OWNER);
    let rule = f.rule(Role::Recovery);
    assert!(!f.send(rule, &f.recovery, USDC, 1));
    assert_eq!(
        f.initiate(rule, &[&f.recovery], Initiator::RecoveryKey, &thief),
        Ok(())
    );
    f.advance(RECOVERY_DELAY_LEDGERS - 1);
    assert_eq!(
        code(f.client().try_finalize_recovery()),
        err(VaultError::TimelockNotExpired)
    );
    assert_ne!(f.client().get_config().owner, thief.key(&f.e));
    // The last ledger of the wait: the owner can still stop it.
    assert_eq!(f.veto(&f.owner, 2), Ok(()));
    f.advance(1);
    assert_eq!(
        code(f.client().try_finalize_recovery()),
        err(VaultError::NoPendingRecovery)
    );
    assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    assert!(f.send(f.owner_rule(), &f.owner, USDC, 3));
}

/// The veto stays open after the wait until somebody finalizes.
#[test]
fn a_late_veto_still_works_until_someone_finalizes() {
    let f = Fixture::enrolled();
    let thief = TestKey::new(NEW_OWNER);
    assert_eq!(
        f.initiate(
            f.rule(Role::Recovery),
            &[&f.recovery],
            Initiator::RecoveryKey,
            &thief
        ),
        Ok(())
    );
    f.advance(RECOVERY_DELAY_LEDGERS + 1);
    assert_eq!(f.veto(&f.owner, 2), Ok(()));
    assert_eq!(f.client().get_config().owner, f.owner.key(&f.e));
}

/// A freeze holds money but does not stop the clock: only the veto does.
#[test]
fn a_freeze_does_not_stop_a_recovery() {
    let f = Fixture::enrolled();
    let thief = TestKey::new(NEW_OWNER);
    assert_eq!(
        f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, 1),
        Ok(())
    );
    assert_eq!(
        f.initiate(
            f.rule(Role::Recovery),
            &[&f.recovery],
            Initiator::RecoveryKey,
            &thief
        ),
        Ok(())
    );
    f.advance(RECOVERY_DELAY_LEDGERS);
    f.client().finalize_recovery();
    assert!(!f.client().is_frozen());
    assert!(f.send(f.owner_rule(), &thief, USDC, 2));
}

/// Random interleavings of what each single-key attacker and the owner can do.
/// The owner key only ever changes after an unvetoed 48 hours, and nothing
/// leaves the vault except a session key's capped spend.
#[test]
fn seeded_interleavings_never_let_an_attacker_skip_the_wait() {
    for seed in 1u64..=12 {
        let mut state = seed;
        let mut next = move |n: u64| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (state >> 33) % n
        };
        let f = Fixture::enrolled();
        let session = f.add_session(&f.grant());
        let mut since: Option<u32> = None;
        let mut spent: i128 = 0;
        let mut trace = String::new();
        for step in 0..40u8 {
            let nonce = i64::from(step) * 10 + 100;
            let thief = TestKey::new(0x60 + step);
            let op = next(8);
            trace.push_str(&format!("{op} "));
            match op {
                0 => {
                    if let Some(rule) = f
                        .client()
                        .get_rules()
                        .iter()
                        .find(|(_, r)| *r == Role::Recovery)
                    {
                        let out =
                            f.initiate(rule.0, &[&f.recovery], Initiator::RecoveryKey, &thief);
                        assert_eq!(out.is_ok(), since.is_none(), "seed {seed}: {trace}");
                        if out.is_ok() {
                            since = Some(f.e.ledger().sequence());
                        }
                    }
                }
                1 => {
                    // One guardian, under any guardian rule that exists.
                    for (id, role) in f.client().get_rules().iter() {
                        if matches!(role, Role::Guardians(_, _)) {
                            assert!(f
                                .check(
                                    &[id],
                                    &[&f.guardians[0]],
                                    &[f.own(
                                        "initiate_recovery",
                                        (Initiator::Guardians(0, 1),).into_val(&f.e)
                                    )]
                                )
                                .is_err());
                        }
                    }
                }
                2 => {
                    if let Some(rule) = f
                        .client()
                        .get_rules()
                        .iter()
                        .find(|(_, r)| *r == Role::Freeze)
                    {
                        // Refused when no second factor is left.
                        let _ = f.set_frozen(rule.0, &[&f.freeze], true, nonce);
                    }
                }
                3 => {
                    let frozen = f.client().is_frozen();
                    for (id, _) in f.client().get_rules().iter() {
                        assert!(f
                            .check(
                                &[id],
                                &[&f.recovery],
                                &[f.own("set_frozen", (false,).into_val(&f.e))]
                            )
                            .is_err());
                    }
                    assert_eq!(f.client().is_frozen(), frozen);
                }
                4 => {
                    let ok = f.send(session, &f.session, USDC, nonce);
                    if ok {
                        assert!(since.is_none(), "seed {seed}: {trace}");
                        spent += USDC;
                    }
                }
                5 => {
                    let out = f.veto(&f.owner, nonce);
                    if f.client().get_config().owner == f.owner.key(&f.e) {
                        assert_eq!(out.is_ok(), since.is_some(), "seed {seed}: {trace}");
                        since = None;
                    }
                }
                6 => f.advance(next(20_000) as u32),
                _ => {
                    let now = f.e.ledger().sequence();
                    let due = since.is_some_and(|s| now - s >= RECOVERY_DELAY_LEDGERS);
                    let out = f.client().try_finalize_recovery();
                    assert_eq!(out.is_ok(), due, "seed {seed}: {trace}");
                    if out.is_ok() {
                        break;
                    }
                }
            }
            if since.is_some() {
                assert!(f.client().is_frozen(), "seed {seed}: {trace}");
                assert_eq!(f.client().get_config().owner, f.owner.key(&f.e));
            }
            assert_eq!(f.balance(&f.vault), 1_000 * USDC - spent);
        }
    }
}
