extern crate std;

use soroban_sdk::{
    testutils::{Events as _, Ledger as _},
    vec, Event as _, IntoVal, Vec,
};

use crate::{test_utils::*, *};

fn finalize(f: &Fixture) -> Result<(), u32> {
    code(f.client().try_finalize_recovery())
}

fn recovery_only() -> Fixture {
    Setup {
        guardians: false,
        ..Setup::full()
    }
    .build()
}

#[test]
fn the_timelock_boundary_is_exact_and_rotation_is_complete() {
    let f = Fixture::enrolled();
    let new = TestKey::new(30);
    assert!(f.owner_send(CAP));
    assert_eq!(f.now(), START_LEDGER);
    assert_eq!(f.recover_with_key(&new), Ok(()));
    assert_eq!(f.config().freeze_kind, FreezeKind::RecoveryAuto);
    assert_eq!(
        f.client().get_pending_recovery().unwrap().executable_at_ledger,
        START_LEDGER + PRODUCTION_RECOVERY_DELAY
    );

    f.advance(PRODUCTION_RECOVERY_DELAY - 1);
    assert_eq!(finalize(&f), err(VaultError::TimelockNotExpired));
    f.advance(1);
    assert_eq!(finalize(&f), Ok(()));

    assert_eq!(f.config().owner, new.key(&f.e));
    assert!(!f.client().is_frozen());
    assert!(f.client().is_revoked(&f.owner.public(&f.e)));
    assert_eq!(f.client().instant_remaining(), CAP);
    assert!(!f.send(f.owner_rule(), &f.owner, 1), "old owner");
    assert!(f.send(f.owner_rule(), &new, 1), "new owner");
    // The new owner is paired with the second factors.
    let frozen = |value: bool| (value,).into_val(&f.e);
    assert_eq!(
        f.run(f.owner_rule(), &[&new], "set_frozen", frozen(true)),
        Ok(())
    );
    assert_eq!(
        f.run(
            f.unfreeze_rule(),
            &[&new, &f.recovery],
            "set_frozen",
            frozen(false)
        ),
        Ok(())
    );
    assert_eq!(finalize(&f), err(VaultError::NoPendingRecovery));
}

/// With a short delay, the thief's day is not over yet when the vault gets its new owner.
#[test]
fn the_new_owner_starts_with_a_clean_day() {
    let f = Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
    .build();
    assert!(f.owner_send(CAP));
    // The thief stops the guardians, which also ends instant payments for a while.
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    let new = TestKey::new(31);
    assert_eq!(f.recover_with_key(&new), Ok(()));
    f.advance(12);
    assert_eq!(f.client().instant_remaining(), 0);
    assert_eq!(finalize(&f), Ok(()));
    assert_eq!(f.client().instant_remaining(), CAP);
    assert!(f.send(f.owner_rule(), &new, CAP));
}

#[test]
fn setting_the_same_recovery_key_again_changes_nothing() {
    let f = Fixture::enrolled();
    let (config, rules) = (f.config(), f.client().get_rules());
    let same = Change::SetRecoveryKey(vec![&f.e, f.recovery.key(&f.e)]);
    let id = f.queue_change(same).unwrap();
    f.advance(PRODUCTION_TRANSFER_DELAY);
    assert_eq!(code(f.client().try_execute_change(&id)), Ok(()));
    let news = SettingsChanged {}.to_xdr(&f.e, &f.vault);
    assert!(!f.e.events().all().events().contains(&news));
    assert_eq!((f.config(), f.client().get_rules()), (config, rules));
    assert_eq!(f.recover_with_key(&TestKey::new(30)), Ok(()));
}

#[test]
fn a_solo_veto_revokes_the_credential_when_another_remains() {
    let f = Fixture::enrolled();
    let recovery_rule = f.rule(Role::Recovery);
    assert_eq!(f.recover_with_key(&TestKey::new(30)), Ok(()));

    assert_eq!(f.veto(), Ok(()));
    assert_eq!(f.client().get_pending_recovery(), None);
    assert!(!f.client().is_frozen(), "only the recovery had frozen it");
    assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    assert!(f.config().recovery_key.is_empty());
    assert_eq!(finalize(&f), err(VaultError::NoPendingRecovery));
    assert!(f
        .initiate(
            recovery_rule,
            &[&f.recovery],
            Initiator::RecoveryKey,
            &TestKey::new(31)
        )
        .is_err());
    assert_eq!(
        f.queue_change(Change::SetRecoveryKey(vec![&f.e, f.recovery.key(&f.e)])),
        Err(VaultError::KeyRevoked as u32)
    );
    assert_eq!(f.config().owner, f.owner.key(&f.e));
}

#[test]
fn guardians_need_two_of_three() {
    let f = Fixture::enrolled();
    let new = TestKey::new(30);
    let [a, b, c] = &f.guardians;
    for (i, j, x, y) in [(0, 1, a, b), (0, 2, a, c), (1, 2, b, c)] {
        let rule = f.rule(Role::Guardians(i, j));
        let context = f.own(
            "initiate_recovery",
            (Initiator::Guardians(i, j), new.key(&f.e), f.proof(&new)).into_val(&f.e),
        );
        assert_eq!(
            f.check(&[rule], &[x, y], core::slice::from_ref(&context)),
            Ok(())
        );
        assert!(f
            .check(&[rule], &[x], core::slice::from_ref(&context))
            .is_err());
        assert!(f.check(&[rule], &[y], &[context]).is_err());
    }
    // An outsider cannot stand in.
    assert!(f
        .initiate(
            f.rule(Role::Guardians(0, 1)),
            &[a, &TestKey::new(40)],
            Initiator::Guardians(0, 1),
            &new
        )
        .is_err());
    assert_eq!(f.recover_with_guardians(0, 2, &new), Ok(()));
}

#[test]
fn guardian_sets_are_validated() {
    let f = Setup {
        guardians: false,
        ..Setup::full()
    }
    .build();
    let [a, b, _] = &f.guardians;
    let set = |keys: Vec<Key>| f.queue_change(Change::SetGuardians(keys)).map(|_| ());
    let (a, b) = (a.key(&f.e), b.key(&f.e));
    assert_eq!(
        set(vec![&f.e, a.clone(), b.clone(), a.clone()]),
        err(VaultError::KeyInUse)
    );
    // The same point under the other verifier is still the same key.
    let mut twin = a.clone();
    twin.kind = KeyKind::WebAuthn;
    assert_eq!(
        set(vec![&f.e, a.clone(), b.clone(), twin]),
        err(VaultError::KeyInUse)
    );
    assert_eq!(
        set(vec![&f.e, a.clone(), b.clone(), f.owner.key(&f.e)]),
        err(VaultError::KeyInUse)
    );
    assert_eq!(set(vec![&f.e, a, b]), err(VaultError::GuardianCount));
    assert!(f.config().guardians.is_empty());
    // Keeping keys across a change is allowed.
    assert_eq!(set(f.guardian_keys()), Ok(()));
}

#[test]
fn each_recovery_credential_can_only_start_its_own_recovery() {
    let f = Fixture::enrolled();
    let new = TestKey::new(30);
    let denied = err(VaultError::UnauthorizedRecoveryRule);
    let initiate = |who: Initiator| {
        f.own(
            "initiate_recovery",
            (who, new.key(&f.e), f.proof(&new)).into_val(&f.e),
        )
    };
    let rule = f.rule(Role::Recovery);
    let recovery = [&f.recovery];
    assert_eq!(
        f.check(&[rule], &recovery, &[initiate(Initiator::Guardians(0, 1))]),
        denied
    );
    for name in ["veto_recovery", "set_frozen", "queue_change"] {
        let context = f.own(name, Vec::new(&f.e));
        assert_eq!(f.check(&[rule], &recovery, &[context]), denied);
    }
    assert!(f
        .check(&[rule], &recovery, &[f.transfer(&f.dest, 1)])
        .is_err());
    let pair = f.rule(Role::Guardians(0, 1));
    let guardians = [&f.guardians[0], &f.guardians[1]];
    assert_eq!(
        f.check(&[pair], &guardians, &[initiate(Initiator::Guardians(1, 2))]),
        denied
    );
    assert_eq!(
        f.check(&[pair], &guardians, &[initiate(Initiator::RecoveryKey)]),
        denied
    );
}

#[test]
fn a_second_initiate_cannot_reset_the_timer() {
    let f = Fixture::enrolled();
    assert_eq!(f.recover_with_key(&TestKey::new(30)), Ok(()));
    let first = f.client().get_pending_recovery();
    f.advance(1_000);
    let pending = err(VaultError::RecoveryAlreadyPending);
    assert_eq!(f.recover_with_key(&TestKey::new(31)), pending);
    assert_eq!(f.recover_with_guardians(0, 2, &TestKey::new(31)), pending);
    assert_eq!(f.client().get_pending_recovery(), first);
}

#[test]
fn new_owner_must_prove_possession_and_be_unused() {
    let f = Fixture::enrolled();
    let new = TestKey::new(30);
    f.arrange(|v| {
        let wrong = f.proof(&TestKey::new(31));
        assert!(v
            .try_initiate_recovery(&Initiator::RecoveryKey, &new.key(&f.e), &wrong)
            .is_err());
        for used in [&f.owner, &f.freeze, &f.recovery] {
            assert_eq!(
                code(v.try_initiate_recovery(
                    &Initiator::RecoveryKey,
                    &used.key(&f.e),
                    &f.proof(used)
                )),
                err(VaultError::KeyInUse)
            );
        }
    });
    assert_eq!(f.client().get_pending_recovery(), None);
    assert!(!f.client().is_frozen());
}

#[test]
fn a_veto_stays_open_until_somebody_finalizes() {
    let f = Fixture::enrolled();
    assert_eq!(f.recover_with_guardians(0, 2, &TestKey::new(30)), Ok(()));
    assert!(!f.owner_send(1));
    f.advance(PRODUCTION_RECOVERY_DELAY + 5);
    assert_eq!(f.veto(), Ok(()));
    assert!(!f.client().is_frozen());
    assert!(f.config().guardians.is_empty());
    assert!(f.client().is_revoked(&f.guardians[0].public(&f.e)));
    assert!(f.client().is_revoked(&f.guardians[2].public(&f.e)));
    assert!(!f.client().is_revoked(&f.guardians[1].public(&f.e)));
    assert_eq!(f.veto(), err(VaultError::NoPendingRecovery));
    assert_eq!(finalize(&f), err(VaultError::NoPendingRecovery));
}

#[test]
fn a_vetoed_single_factor_is_kept_and_waits_half_a_transfer_delay() {
    let f = recovery_only();
    let again = |seed: u8| f.recover_with_key(&TestKey::new(seed));
    assert_eq!(again(30), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    let expected = RecoveryVetoed {
        initiator: Initiator::RecoveryKey,
        credential_revoked: false,
        frozen: false,
    };
    assert!(f
        .e
        .events()
        .all()
        .events()
        .contains(&expected.to_xdr(&f.e, &f.vault)));
    assert!(!f.client().is_revoked(&f.recovery.public(&f.e)));
    f.advance(PRODUCTION_TRANSFER_DELAY / 2 - 1);
    assert_eq!(again(31), err(VaultError::RecoveryTooSoon));
    f.advance(1);
    assert_eq!(again(32), Ok(()));
}

#[test]
fn replacing_the_recovery_key_ends_the_wait() {
    let f = Setup {
        guardians: false,
        transfer_delay: 1_000,
        ..Setup::full()
    }
    .build();
    let fresh = TestKey::new(40);
    let id = f
        .queue_change(Change::SetRecoveryKey(vec![&f.e, fresh.key(&f.e)]))
        .unwrap();
    f.advance(999);
    assert_eq!(f.recover_with_key(&TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    // The recovery wiped the queue, so the change is queued again.
    assert!(f.client().try_execute_change(&id).is_err());
    f.apply_change(Change::SetRecoveryKey(vec![&f.e, fresh.key(&f.e)]));
    assert_eq!(
        f.initiate(
            f.rule(Role::Recovery),
            &[&fresh],
            Initiator::RecoveryKey,
            &TestKey::new(31)
        ),
        Ok(())
    );
}

#[test]
fn no_unfreeze_while_a_recovery_is_pending() {
    let f = Fixture::enrolled();
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(30)), Ok(()));
    assert_eq!(
        f.unfreeze_with(&f.recovery),
        err(VaultError::RecoveryPending)
    );
}

#[test]
fn pending_recovery_survives_idle_time() {
    let f = Fixture::enrolled();
    assert_eq!(f.recover_with_key(&TestKey::new(30)), Ok(()));
    let pending = f.client().get_pending_recovery();
    f.advance(30 * 17_280);
    assert_eq!(f.client().get_pending_recovery(), pending);
    assert!(f.client().is_frozen());
    assert_eq!(finalize(&f), Ok(()));
}

// ---- rent: none of it rides on a user action --------------------------------

fn instance_ttl(f: &Fixture) -> u32 {
    use soroban_sdk::testutils::storage::Instance as _;
    f.e.as_contract(&f.vault, || f.e.storage().instance().get_ttl())
}

/// At a high network price a long lifetime paid inside an action could push a freeze or a veto
/// over the fee limit. Actions leave lifetimes alone; `extend_ttl` is where they are paid for.
#[test]
fn no_user_action_pays_for_a_long_lifetime() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let f = Fixture::enrolled();
    let limit = f.e.ledger().get().min_persistent_entry_ttl;
    assert!(instance_ttl(&f) < limit, "constructor and settings");
    assert!(f.owner_send(1));
    assert!(instance_ttl(&f) < limit, "a spend");
    f.queue_transfer(&f.dest, 1).unwrap();
    assert!(instance_ttl(&f) < limit, "a queued transfer");
    assert_eq!(f.recover_with_guardians(0, 2, &TestKey::new(30)), Ok(()));
    assert!(instance_ttl(&f) < limit, "a recovery");
    assert_eq!(f.veto(), Ok(()));
    assert!(instance_ttl(&f) < limit, "a veto");
    let revoked = f.guardians[0].public(&f.e);
    let ttl = f.e.as_contract(&f.vault, || {
        f.e.storage()
            .persistent()
            .get_ttl(&crate::keys::DataKey::Revoked(revoked))
    });
    assert!(ttl < limit, "a revoked entry");
    f.client().extend_ttl();
    assert!(instance_ttl(&f) >= 60 * 17_280, "extend_ttl still pays");
}

/// Archived is not deleted: the network restores an archived persistent entry before it is read,
/// and never reports it as absent.
#[test]
fn an_archived_vault_still_freezes_and_a_revoked_key_stays_revoked() {
    let f = Fixture::enrolled();
    assert_eq!(f.recover_with_guardians(0, 2, &TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    let idle = f.e.ledger().get().min_persistent_entry_ttl + 100;
    f.advance(idle);

    let revoked = &f.guardians[0];
    assert!(f.client().is_revoked(&revoked.public(&f.e)));
    assert_eq!(
        f.arrange(|v| code(v.try_queue_change(&Change::SetRecoveryKey(vec![
            &f.e,
            revoked.key(&f.e)
        ])))),
        err(VaultError::KeyRevoked)
    );
    f.advance(idle);
    assert!(f.client().is_revoked(&revoked.public(&f.e)));
    assert_eq!(f.panic_with_code(), Ok(()));
    assert!(f.client().is_frozen());
}
