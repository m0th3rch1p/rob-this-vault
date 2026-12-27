extern crate std;

use soroban_sdk::{vec, IntoVal, Val, Vec};

use crate::{test_utils::*, *};

fn demo() -> Fixture {
    Setup {
        transfer_delay: MIN_DELAY_LEDGERS,
        ..Setup::full()
    }
    .build()
}

/// Every vault function name a signature could be asked to cover.
const VAULT_CALLS: [&str; 16] = [
    "queue_transfer",
    "execute_transfer",
    "queue_change",
    "execute_change",
    "cancel_queued",
    "lower_daily_cap",
    "revoke_session",
    "enroll_protection",
    "remove_freeze_key",
    "initiate_recovery",
    "veto_recovery",
    "veto_recovery_cosigned",
    "finalize_recovery",
    "extend_ttl",
    "upgrade",
    "add_context_rule",
];

#[test]
fn freeze_key_can_freeze_and_nothing_else() {
    let f = demo();
    f.add_session(&f.grant());
    let rule = f.rule(Role::Freeze);
    let freeze = [&f.freeze];
    let e = &f.e;
    let denied = err(VaultError::UnauthorizedFreezeOnlyRule);

    let no_args: Vec<Val> = Vec::new(e);
    let mut own: std::vec::Vec<_> = VAULT_CALLS
        .iter()
        .map(|name| f.own(name, no_args.clone()))
        .collect();
    own.push(f.own("set_frozen", (false,).into_val(e)));
    own.push(f.own("set_frozen", no_args.clone()));
    for context in own {
        assert_eq!(f.check(&[rule], &freeze, &[context]), denied);
    }
    // Not outside the vault at all (OpenZeppelin rule type).
    assert_eq!(
        f.check(&[rule], &freeze, &[f.transfer(&f.dest, 1)]),
        Err(3002)
    );

    // Not by batching it with a legitimate freeze.
    let ok = f.own("set_frozen", (true,).into_val(e));
    let unfreeze = f.own("set_frozen", (false,).into_val(e));
    assert_eq!(
        f.check(&[rule, rule], &freeze, &[ok.clone(), unfreeze.clone()]),
        denied
    );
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
            assert!(
                f.check(&[id], &freeze, core::slice::from_ref(&ok)).is_err(),
                "{role:?}"
            );
        }
    }

    // End to end: freezing works and revokes sessions.
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.config().freeze_kind, FreezeKind::Panic);
    assert!(f.client().get_sessions().is_empty());
    // Unfreezing with the freeze key does not.
    assert_eq!(f.check(&[rule], &freeze, &[unfreeze]), denied);
    assert!(f
        .run(rule, &freeze, "set_frozen", (false,).into_val(e))
        .is_err());
    assert!(!f.send(rule, &f.freeze, 1));
    assert!(f.client().is_frozen());
}

#[test]
fn a_frozen_vault_needs_owner_plus_second_factor() {
    let f = demo();
    let session = f.add_session(&f.grant());
    assert_eq!(f.panic_with_code(), Ok(()));
    let e = &f.e;
    let owner = [&f.owner];

    // The owner key alone is what a phone thief holds.
    assert!(!f.owner_send(1));
    assert!(f.owner_run("set_frozen", (false,).into_val(e)).is_err());
    let no_args: Vec<Val> = Vec::new(e);
    let refused = VAULT_CALLS.iter().filter(|n| **n != "veto_recovery");
    for name in refused {
        assert_eq!(
            f.check(&[f.owner_rule()], &owner, &[f.own(name, no_args.clone())]),
            err(VaultError::Frozen),
            "{name}"
        );
    }
    // The dropped session stays dead.
    assert_eq!(
        f.check(&[session], &[&f.session], &[f.transfer(&f.dest, 1)]),
        err(VaultError::UnknownRule)
    );

    // Owner + second factor may unfreeze, but not spend or queue.
    let both = [&f.owner, &f.recovery];
    let rule = f.unfreeze_rule();
    for name in ["queue_transfer", "queue_change", "enroll_protection"] {
        assert_eq!(
            f.check(&[rule], &both, &[f.own(name, no_args.clone())]),
            err(VaultError::UnauthorizedUnfreezeRule)
        );
    }
    // The co-signer rule never widens external calls.
    assert!(f.check(&[rule], &both, &[f.transfer(&f.dest, 1)]).is_err());
    assert!(f
        .run(rule, &[&f.recovery], "set_frozen", (false,).into_val(e))
        .is_err());
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert!(!f.client().is_frozen());
    assert!(f.owner_send(1));
}

#[test]
fn every_second_factor_can_cosign_an_unfreeze() {
    let f = demo();
    let factors = [
        &f.recovery,
        &f.guardians[0],
        &f.guardians[1],
        &f.guardians[2],
    ];
    let unfreeze_rules = f
        .client()
        .get_rules()
        .values()
        .iter()
        .filter(|r| matches!(r, Role::Unfreeze(_)))
        .count();
    assert_eq!(unfreeze_rules, factors.len());
    for factor in factors {
        assert_eq!(f.panic_with_code(), Ok(()));
        assert_eq!(f.unfreeze_with(factor), Ok(()));
    }
}

#[test]
fn a_griefing_freeze_key_needs_the_owner_and_a_factor_to_remove_at_once() {
    let f = demo();
    let key = f.freeze.key(&f.e);
    assert_eq!(f.panic_with_code(), Ok(()));
    let args: Vec<Val> = vec![&f.e, key.into_val(&f.e)];
    assert_eq!(
        f.owner_run("remove_freeze_key", args.clone()),
        Err(u32::MAX),
        "refused at authorization"
    );
    assert_eq!(
        f.run(
            f.unfreeze_rule(),
            &[&f.owner, &f.recovery],
            "remove_freeze_key",
            args
        ),
        Ok(())
    );
    assert!(f.config().freeze_keys.is_empty());
    assert!(!f.client().get_rules().values().contains(Role::Freeze));
}

#[test]
fn nothing_can_freeze_a_vault_that_could_not_be_unfrozen() {
    let f = Setup {
        transfer_delay: MIN_DELAY_LEDGERS,
        ..Setup::bare()
    }
    .build();
    let none = err(VaultError::NoUnfreezePath);
    assert_eq!(f.arrange(|v| code(v.try_set_frozen(&true))), none);
    assert_eq!(
        f.queue_change(Change::AddFreezeKey(f.freeze.key(&f.e))),
        Err(VaultError::NoUnfreezePath as u32)
    );
}

#[test]
fn freeze_keys_are_limited_and_distinct() {
    let f = demo();
    let add = |key: &TestKey| {
        f.queue_change(Change::AddFreezeKey(key.key(&f.e)))
            .map(|_| ())
    };
    assert_eq!(add(&f.owner), err(VaultError::KeyInUse));
    assert_eq!(add(&f.freeze), err(VaultError::KeyInUse));
    for seed in [20, 21] {
        f.apply_change(Change::AddFreezeKey(TestKey::new(seed).key(&f.e)));
    }
    assert_eq!(add(&TestKey::new(22)), err(VaultError::FreezeKeyLimit));
    assert_eq!(
        f.arrange(|v| code(v.try_remove_freeze_key(&TestKey::new(22).key(&f.e)))),
        err(VaultError::FreezeKeyNotFound)
    );
}
