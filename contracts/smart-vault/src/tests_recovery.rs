extern crate std;

use soroban_sdk::{
    testutils::{Events as _, Ledger as _},
    vec, Event as _, IntoVal, Vec,
};

use crate::{test_utils::*, *};

fn by_recovery_key(f: &Fixture, new_owner: &TestKey) -> Result<(), u32> {
    f.initiate(
        f.rule(Role::Recovery),
        &[&f.recovery],
        Initiator::RecoveryKey,
        new_owner,
    )
}

fn by_guardians(f: &Fixture, new_owner: &TestKey) -> Result<(), u32> {
    f.initiate(
        f.rule(Role::Guardians(0, 2)),
        &[&f.guardians[0], &f.guardians[2]],
        Initiator::Guardians(0, 2),
        new_owner,
    )
}

fn finalize(f: &Fixture) -> Result<(), u32> {
    code(f.client().try_finalize_recovery())
}

#[test]
fn t_r9_72_002_timelock_boundary() {
    let f = Fixture::enrolled();
    let new = TestKey::new(30);
    assert_eq!(f.e.ledger().sequence(), 1_000);
    assert_eq!(by_recovery_key(&f, &new), Ok(()));
    assert!(f.client().is_frozen());
    assert_eq!(
        f.client().get_pending_recovery().unwrap().executable_at_ledger,
        35_560
    );

    f.e.ledger().with_mut(|l| l.sequence_number = 35_559);
    assert_eq!(finalize(&f), err(VaultError::TimelockNotExpired));
    f.e.ledger().with_mut(|l| l.sequence_number = 35_560);
    assert_eq!(finalize(&f), Ok(()));

    assert_eq!(f.client().get_config().owner, new.key(&f.e));
    assert!(!f.client().is_frozen());
    assert!(f.client().is_revoked(&f.owner.public(&f.e)));
    assert!(!f.send(f.owner_rule(), &f.owner, 1, 1), "old owner");
    assert!(f.send(f.owner_rule(), &new, 1, 2), "new owner");
    // The new owner is paired with the second factors.
    assert_eq!(f.set_frozen(f.owner_rule(), &[&new], true, 3), Ok(()));
    assert_eq!(
        f.set_frozen(f.unfreeze_rule(), &[&new, &f.recovery], false, 4),
        Ok(())
    );
    assert_eq!(finalize(&f), err(VaultError::NoPendingRecovery));
}

#[test]
fn t_r9_72_003_owner_veto_revokes_the_credential() {
    let f = Fixture::enrolled();
    f.e.ledger().with_mut(|l| l.sequence_number = 10_000);
    let recovery_rule = f.rule(Role::Recovery);
    assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));

    assert_eq!(f.veto(&f.owner, 1), Ok(()));
    assert_eq!(f.client().get_pending_recovery(), None);
    assert!(!f.client().is_frozen(), "only the recovery had frozen it");
    assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    assert!(f.client().get_config().recovery_key.is_empty());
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
        f.arrange(|v| code(v.try_set_recovery_key(&Some(f.recovery.key(&f.e))))),
        err(VaultError::KeyRevoked)
    );
    assert_eq!(f.client().get_config().owner, f.owner.key(&f.e));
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
        assert_eq!(f.check(&[rule], &[x, y], core::slice::from_ref(&context)), Ok(()));
        assert!(f.check(&[rule], &[x], core::slice::from_ref(&context)).is_err());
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
    assert_eq!(by_guardians(&f, &new), Ok(()));
}

#[test]
fn duplicate_guardians_and_wrong_counts_are_rejected() {
    let f = Fixture::bare();
    let [a, b, _] = &f.guardians;
    let set = |keys: Vec<Key>| f.arrange(|v| code(v.try_set_guardians(&keys)));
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
    assert!(f.client().get_config().guardians.is_empty());
    // Keeping keys across a change is allowed.
    assert_eq!(set(f.guardian_keys()), Ok(()));
    assert_eq!(set(f.guardian_keys()), Ok(()));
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
    for name in ["veto_recovery", "set_frozen", "add_session"] {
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
    assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));
    let first = f.client().get_pending_recovery();
    f.advance(1_000);
    let pending = err(VaultError::RecoveryAlreadyPending);
    assert_eq!(by_recovery_key(&f, &TestKey::new(31)), pending);
    assert_eq!(by_guardians(&f, &TestKey::new(31)), pending);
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
fn owner_cannot_be_locked_out_of_the_veto() {
    let f = Fixture::enrolled();
    assert_eq!(by_guardians(&f, &TestKey::new(30)), Ok(()));
    // Frozen: owner cannot spend or unfreeze alone, but can veto even after
    // the timelock has passed, until someone finalizes.
    assert!(!f.send(f.owner_rule(), &f.owner, 1, 1));
    f.advance(RECOVERY_DELAY_LEDGERS + 5);
    assert_eq!(f.veto(&f.owner, 2), Ok(()));
    assert!(!f.client().is_frozen());
    assert!(f.client().get_config().guardians.is_empty());
    assert!(f.client().is_revoked(&f.guardians[0].public(&f.e)));
    assert!(f.client().is_revoked(&f.guardians[2].public(&f.e)));
    assert!(!f.client().is_revoked(&f.guardians[1].public(&f.e)));
    assert!(f.send(f.owner_rule(), &f.owner, 1, 3));
    assert_eq!(f.veto(&f.owner, 4), err(VaultError::NoPendingRecovery));
}

#[test]
fn veto_keeps_a_panic_freeze() {
    // Frozen before the recovery, and frozen during it.
    for freeze_first in [true, false] {
        let f = Fixture::enrolled();
        let freeze = |nonce| f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, nonce);
        if freeze_first {
            assert_eq!(freeze(1), Ok(()));
        }
        assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));
        if !freeze_first {
            assert_eq!(freeze(1), Ok(()));
        }
        assert_eq!(f.veto(&f.owner, 2), Ok(()));
        assert!(f.client().is_frozen());
        assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    }
}

#[test]
fn veto_never_strands_a_frozen_vault() {
    let f = Fixture::bare();
    f.arrange(|v| {
        v.set_recovery_key(&Some(f.recovery.key(&f.e)));
        v.set_frozen(&true);
    });
    assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(&f.owner, 1), Ok(()));
    let expected = RecoveryVetoed {
        initiator: Initiator::RecoveryKey,
        credential_revoked: false,
        frozen: true,
    };
    assert!(f
        .e
        .events()
        .all()
        .events()
        .contains(&expected.to_xdr(&f.e, &f.vault)));
    assert!(!f.client().is_revoked(&f.recovery.public(&f.e)));
    assert_eq!(
        f.set_frozen(f.unfreeze_rule(), &[&f.owner, &f.recovery], false, 2),
        Ok(())
    );
}

#[test]
fn a_kept_credential_cannot_restart_at_once() {
    // Someone holding only the recovery file, against a frozen vault.
    let f = Fixture::bare();
    f.arrange(|v| {
        v.set_recovery_key(&Some(f.recovery.key(&f.e)));
        v.set_frozen(&true);
    });
    let rule = f.rule(Role::Recovery);
    let again = |nonce_owner: &TestKey| f.initiate(rule, &[&f.recovery], Initiator::RecoveryKey, nonce_owner);
    assert_eq!(again(&TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(&f.owner, 1), Ok(()));
    let vetoed_at = f.e.ledger().sequence();
    // Each request signs with the ledger as its nonce, so each needs a ledger of its own.
    f.e.ledger().with_mut(|l| l.sequence_number = vetoed_at + 1);
    assert_eq!(again(&TestKey::new(31)), err(VaultError::RecoveryTooSoon));
    f.e.ledger().with_mut(|l| l.sequence_number = vetoed_at + 17_279);
    assert_eq!(again(&TestKey::new(32)), err(VaultError::RecoveryTooSoon));
    // A real owner is delayed by a day, never shut out.
    f.e.ledger().with_mut(|l| l.sequence_number = vetoed_at + 17_280);
    assert_eq!(again(&TestKey::new(33)), Ok(()));
}

#[test]
fn replacing_the_recovery_key_ends_the_wait() {
    let f = Fixture::bare();
    f.arrange(|v| {
        v.set_recovery_key(&Some(f.recovery.key(&f.e)));
        v.set_frozen(&true);
    });
    assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(&f.owner, 1), Ok(()));
    assert_eq!(f.set_frozen(f.unfreeze_rule(), &[&f.owner, &f.recovery], false, 2), Ok(()));
    let fresh = TestKey::new(40);
    f.arrange(|v| v.set_recovery_key(&Some(fresh.key(&f.e))));
    f.e.ledger().with_mut(|l| l.sequence_number += 1);
    assert_eq!(
        f.initiate(f.rule(Role::Recovery), &[&fresh], Initiator::RecoveryKey, &TestKey::new(31)),
        Ok(())
    );
}

#[test]
fn no_unfreeze_while_a_recovery_is_pending() {
    let f = Fixture::enrolled();
    assert_eq!(by_guardians(&f, &TestKey::new(30)), Ok(()));
    assert_eq!(
        f.set_frozen(f.unfreeze_rule(), &[&f.owner, &f.recovery], false, 1),
        err(VaultError::RecoveryPending)
    );
}

#[test]
fn pending_recovery_survives_idle_time() {
    let f = Fixture::enrolled();
    assert_eq!(by_recovery_key(&f, &TestKey::new(30)), Ok(()));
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
    assert!(f.send(f.owner_rule(), &f.owner, 1, 1));
    assert!(instance_ttl(&f) < limit, "a spend");
    assert_eq!(f.set_frozen(f.owner_rule(), &[&f.owner], true, 2), Ok(()));
    assert!(instance_ttl(&f) < limit, "a freeze");
    assert_eq!(by_guardians(&f, &TestKey::new(30)), Ok(()));
    assert!(instance_ttl(&f) < limit, "a recovery");
    assert_eq!(f.veto(&f.owner, 3), Ok(()));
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
    assert_eq!(by_guardians(&f, &TestKey::new(30)), Ok(()));
    assert_eq!(f.veto(&f.owner, 1), Ok(()));
    let idle = f.e.ledger().get().min_persistent_entry_ttl + 100;
    f.advance(idle);

    let revoked = &f.guardians[0];
    assert!(f.client().is_revoked(&revoked.public(&f.e)));
    f.arrange(|v| {
        assert_eq!(
            code(v.try_set_recovery_key(&Some(revoked.key(&f.e)))),
            err(VaultError::KeyRevoked)
        );
    });
    f.advance(idle);
    assert!(f.client().is_revoked(&revoked.public(&f.e)));
    assert_eq!(f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, 2), Ok(()));
    assert!(f.client().is_frozen());
}
