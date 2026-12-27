extern crate std;

use soroban_sdk::{vec, IntoVal, Val, Vec};

use crate::{test_utils::*, *};

#[test]
fn t_r9_72_001_freeze_key_can_freeze_and_nothing_else() {
    let f = Fixture::enrolled();
    f.add_session(&f.grant());
    let rule = f.rule(Role::Freeze);
    let freeze = [&f.freeze];
    let e = &f.e;
    let denied = err(VaultError::UnauthorizedFreezeOnlyRule);

    // Not on its own rule, for any vault function other than set_frozen(true).
    let no_args: Vec<Val> = Vec::new(e);
    let mut own: std::vec::Vec<_> = [
        "veto_recovery",
        "finalize_recovery",
        "initiate_recovery",
        "add_session",
        "revoke_session",
        "add_freeze_key",
        "remove_freeze_key",
        "set_recovery_key",
        "set_guardians",
        "set_oracle",
        "upgrade",
        "add_signer",
        "add_context_rule",
        "execute",
    ]
    .iter()
    .map(|name| f.own(name, no_args.clone()))
    .collect();
    own.push(f.own("set_frozen", (false,).into_val(e)));
    own.push(f.own("set_frozen", no_args.clone()));
    for context in own {
        assert_eq!(f.check(&[rule], &freeze, &[context]), denied);
    }
    // Not outside the vault at all (OpenZeppelin rule type).
    assert_eq!(f.check(&[rule], &freeze, &[f.transfer(&f.dest, 1)]), Err(3002));

    // Not by batching it with a legitimate freeze.
    let ok = f.own("set_frozen", (true,).into_val(e));
    let unfreeze = f.own("set_frozen", (false,).into_val(e));
    assert_eq!(f.check(&[rule, rule], &freeze, &[ok.clone(), unfreeze]), denied);
    for ids in [
        [rule, rule],
        [rule, f.owner_rule()],
        [rule, f.unfreeze_rule()],
    ] {
        assert!(f
            .check(&ids, &freeze, &[ok.clone(), f.transfer(&f.dest, 1)])
            .is_err());
    }
    // Not under any other rule.
    for (id, role) in f.client().get_rules().iter() {
        if role != Role::Freeze {
            assert!(f.check(&[id], &freeze, core::slice::from_ref(&ok)).is_err(), "{role:?}");
        }
    }

    // End to end: freezing works and revokes sessions.
    assert_eq!(f.set_frozen(rule, &freeze, true, 1), Ok(()));
    assert!(f.client().is_frozen());
    assert!(f.client().get_sessions().is_empty());
    // Unfreezing with the freeze key does not.
    assert!(f.set_frozen(rule, &freeze, false, 2).is_err());
    let unfreeze = f.own("set_frozen", (false,).into_val(e));
    assert_eq!(f.check(&[rule], &freeze, &[unfreeze]), denied);
    assert!(!f.send(rule, &f.freeze, 1, 3));
    assert!(f.client().is_frozen());
}

#[test]
fn a_frozen_vault_needs_owner_plus_second_factor() {
    let f = Fixture::enrolled();
    let session = f.add_session(&f.grant());
    assert_eq!(f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, 1), Ok(()));
    let e = &f.e;
    let owner = [&f.owner];

    // The owner key alone is what a phone thief holds.
    assert!(!f.send(f.owner_rule(), &f.owner, 1, 2));
    assert!(f.set_frozen(f.owner_rule(), &owner, false, 3).is_err());
    assert_eq!(
        f.check(
            &[f.owner_rule()],
            &owner,
            &[f.own("set_frozen", (false,).into_val(e))]
        ),
        err(VaultError::Frozen)
    );
    let no_args: Vec<Val> = Vec::new(e);
    for name in [
        "add_session",
        "set_recovery_key",
        "set_guardians",
        "add_freeze_key",
        "remove_freeze_key",
        "set_oracle",
    ] {
        assert_eq!(
            f.check(&[f.owner_rule()], &owner, &[f.own(name, no_args.clone())]),
            err(VaultError::Frozen)
        );
    }
    // The dropped session stays dead.
    assert_eq!(
        f.check(&[session], &[&f.session], &[f.transfer(&f.dest, 1)]),
        err(VaultError::UnknownRule)
    );

    // Owner + second factor may unfreeze, but not spend while frozen.
    let both = [&f.owner, &f.recovery];
    let rule = f.unfreeze_rule();
    assert_eq!(
        f.check(&[rule], &both, &[f.own("set_recovery_key", no_args)]),
        err(VaultError::UnauthorizedUnfreezeRule)
    );
    assert!(f.check(&[rule], &both, &[f.transfer(&f.dest, 1)]).is_err());
    assert!(f.set_frozen(rule, &[&f.recovery], false, 4).is_err());
    assert_eq!(f.set_frozen(rule, &both, false, 5), Ok(()));
    assert!(!f.client().is_frozen());
    assert!(f.send(f.owner_rule(), &f.owner, 1, 6));
}

#[test]
fn every_second_factor_can_cosign_an_unfreeze() {
    let f = Fixture::enrolled();
    let factors = [&f.recovery, &f.guardians[0], &f.guardians[1], &f.guardians[2]];
    let unfreeze_rules = f
        .client()
        .get_rules()
        .values()
        .iter()
        .filter(|r| matches!(r, Role::Unfreeze(_)))
        .count();
    assert_eq!(unfreeze_rules, factors.len());
    for (nonce, factor) in factors.iter().enumerate() {
        f.arrange(|v| v.set_frozen(&true));
        let rule = f.unfreeze_rule_for(factor);
        assert_eq!(
            f.set_frozen(rule, &[&f.owner, factor], false, nonce as i64 + 1),
            Ok(())
        );
    }
}

#[test]
fn a_griefing_freeze_key_can_be_removed_while_frozen() {
    let f = Fixture::enrolled();
    let key = f.freeze.key(&f.e);
    assert_eq!(f.set_frozen(f.rule(Role::Freeze), &[&f.freeze], true, 1), Ok(()));
    let both = [&f.owner, &f.recovery];
    let context = f.own("remove_freeze_key", vec![&f.e, key.clone().into_val(&f.e)]);
    assert_eq!(f.check(&[f.unfreeze_rule()], &both, &[context]), Ok(()));
    f.arrange(|v| v.remove_freeze_key(&key));
    assert!(f.client().get_config().freeze_keys.is_empty());
    assert!(!f.client().get_rules().values().contains(Role::Freeze));
}

#[test]
fn nothing_can_freeze_a_vault_that_could_not_be_unfrozen() {
    let f = Fixture::bare();
    let none = err(VaultError::NoUnfreezePath);
    assert_eq!(f.arrange(|v| code(v.try_set_frozen(&true))), none);
    assert_eq!(
        f.arrange(|v| code(v.try_add_freeze_key(&f.freeze.key(&f.e)))),
        none
    );

    f.arrange(|v| {
        v.set_recovery_key(&Some(f.recovery.key(&f.e)));
        v.add_freeze_key(&f.freeze.key(&f.e));
    });
    assert_eq!(f.arrange(|v| code(v.try_set_recovery_key(&None))), none);
    f.arrange(|v| v.set_guardians(&f.guardian_keys()));
    f.arrange(|v| v.set_recovery_key(&None));
    assert_eq!(
        f.arrange(|v| code(v.try_set_guardians(&Vec::new(&f.e)))),
        none
    );
}

#[test]
fn freeze_keys_are_limited_and_distinct() {
    let f = Fixture::enrolled();
    let add = |key: &TestKey| f.arrange(|v| code(v.try_add_freeze_key(&key.key(&f.e))));
    assert_eq!(add(&f.owner), err(VaultError::KeyInUse));
    assert_eq!(add(&f.freeze), err(VaultError::KeyInUse));
    assert_eq!(add(&TestKey::new(20)), Ok(()));
    assert_eq!(add(&TestKey::new(21)), Ok(()));
    assert_eq!(add(&TestKey::new(22)), err(VaultError::FreezeKeyLimit));
    assert_eq!(
        f.arrange(|v| code(v.try_remove_freeze_key(&TestKey::new(22).key(&f.e)))),
        err(VaultError::FreezeKeyNotFound)
    );
}
