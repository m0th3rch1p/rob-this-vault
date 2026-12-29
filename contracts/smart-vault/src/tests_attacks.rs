//! Attacks, by name. Every refusal is checked through `__check_auth` with real
//! signatures, or end to end through the host's authorization.
extern crate std;

use soroban_sdk::{
    auth::{
        Context, ContractExecutable, CreateContractHostFnContext,
        CreateContractWithConstructorHostFnContext,
    },
    testutils::{Address as _, Events as _},
    vec, Address, BytesN, Event as _, IntoVal, Val, Vec,
};

use crate::{test_utils::*, *};

const THIEF: u8 = 0x60;
const VICTIM: u8 = 0x61;
const OZ_UNVALIDATED_CONTEXT: u32 = 3002;

fn demo() -> Setup {
    Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
}

/// The owner key asks `__check_auth` for one context.
fn owner_asks(f: &Fixture, context: Context) -> Result<(), u32> {
    f.check(&[f.owner_rule()], &[&f.owner], &[context])
}

fn finalize(f: &Fixture) -> Result<(), u32> {
    code(f.client().try_finalize_recovery())
}

/// The owner key is gone for good and the new one owns the money.
fn assert_recovered(f: &Fixture, victim: &TestKey) {
    assert_eq!(f.config().owner, victim.key(&f.e));
    assert!(f.client().is_revoked(&f.owner.public(&f.e)));
    assert!(!f.client().is_frozen());
}

// ---- what the owner key may not call ------------------------------------

#[test]
fn approve_backdoor_is_blocked() {
    let f = Fixture::enrolled();
    let thief = Address::generate(&f.e);
    let args: Vec<Val> = (f.vault.clone(), thief.clone(), FUNDS, f.now() + 100_000).into_val(&f.e);
    assert_eq!(
        owner_asks(&f, f.ctx(&f.token, "approve", args.clone())),
        err(VaultError::OwnerExternalCallBlocked)
    );
    // And end to end through the real token.
    f.sign_call(
        &[f.owner_rule()],
        &[&f.owner],
        &f.token,
        "approve",
        args,
        500,
        f.now() + 100,
    );
    let token = soroban_sdk::token::TokenClient::new(&f.e, &f.token);
    assert!(token
        .try_approve(&f.vault, &thief, &FUNDS, &(f.now() + 100_000))
        .is_err());
    assert_eq!(token.allowance(&f.vault, &thief), 0);
}

#[test]
fn burn_and_every_other_token_function_is_blocked() {
    let f = Fixture::enrolled();
    let vault = f.vault.to_val();
    let amount: Val = 1_i128.into_val(&f.e);
    let e = &f.e;
    for context in [
        f.ctx(&f.token, "burn", vec![e, vault, amount]),
        f.ctx(&f.token, "burn_from", vec![e, vault, vault, amount]),
        f.ctx(
            &f.token,
            "transfer_from",
            vec![e, vault, vault, vault, amount],
        ),
        f.ctx(&f.token, "set_admin", vec![e, vault]),
        f.ctx(&f.token, "clawback", vec![e, vault, amount]),
    ] {
        assert_eq!(
            owner_asks(&f, context),
            err(VaultError::OwnerExternalCallBlocked)
        );
    }
}

#[test]
fn malformed_transfers_are_blocked() {
    let f = Fixture::enrolled();
    let vault = f.vault.to_val();
    let dest = f.dest.to_val();
    let amount: Val = 1_i128.into_val(&f.e);
    let e = &f.e;
    for args in [
        vec![e, dest, dest, amount],
        vec![e, vault, dest],
        vec![e, vault, dest, amount, amount],
        vec![e, vault, amount, amount],
        vec![e, vault, dest, dest],
    ] {
        assert_eq!(
            owner_asks(&f, f.ctx(&f.token, "transfer", args)),
            err(VaultError::OwnerExternalCallBlocked)
        );
    }
    for bad in [0, -1, i128::MIN] {
        assert_eq!(f.owner_check(bad), err(VaultError::InvalidAmount));
    }
    assert_eq!(f.owner_check(i128::MAX), err(VaultError::ExceedsInstantCap));
}

#[test]
fn unknown_contract_is_blocked() {
    let f = Fixture::enrolled();
    let other = Address::generate(&f.e);
    for name in [
        "transfer",
        "approve",
        "swap",
        "set_frozen",
        "queue_transfer",
    ] {
        assert_eq!(
            owner_asks(&f, f.ctx(&other, name, Vec::new(&f.e))),
            err(VaultError::OwnerExternalCallBlocked)
        );
    }
}

#[test]
fn another_token_cannot_be_moved_instantly() {
    let f = Fixture::enrolled();
    let admin = Address::generate(&f.e);
    let other = f.e.register_stellar_asset_contract_v2(admin).address();
    let args = (f.vault.clone(), f.dest.clone(), 1_i128).into_val(&f.e);
    assert_eq!(
        owner_asks(&f, f.ctx(&other, "transfer", args)),
        err(VaultError::OwnerExternalCallBlocked)
    );
}

#[test]
fn contract_creation_is_blocked() {
    let f = Fixture::enrolled();
    let executable = ContractExecutable::Wasm(BytesN::from_array(&f.e, &[1; 32]));
    let salt = BytesN::from_array(&f.e, &[2; 32]);
    for context in [
        Context::CreateContractHostFn(CreateContractHostFnContext {
            executable: executable.clone(),
            salt: salt.clone(),
        }),
        Context::CreateContractWithCtorHostFn(CreateContractWithConstructorHostFnContext {
            executable: executable.clone(),
            salt: salt.clone(),
            constructor_args: Vec::new(&f.e),
        }),
    ] {
        assert_eq!(
            owner_asks(&f, context),
            err(VaultError::OwnerExternalCallBlocked)
        );
    }
}

#[test]
fn own_calls_that_need_more_than_the_owner_are_blocked() {
    let f = Fixture::enrolled();
    let key = TestKey::new(THIEF).key(&f.e);
    for context in [
        f.own("set_frozen", (false,).into_val(&f.e)),
        f.own("remove_freeze_key", (f.freeze.key(&f.e),).into_val(&f.e)),
        f.own(
            "veto_recovery_cosigned",
            (f.recovery.public(&f.e),).into_val(&f.e),
        ),
        f.own(
            "initiate_recovery",
            (Initiator::RecoveryKey,).into_val(&f.e),
        ),
        f.own("add_freeze_key", (key,).into_val(&f.e)),
    ] {
        assert_eq!(
            owner_asks(&f, context),
            err(VaultError::OwnerExternalCallBlocked)
        );
    }
}

// ---- the cap -------------------------------------------------------------

#[test]
fn split_transfer_in_one_transaction_adds_up() {
    let f = Fixture::enrolled();
    let rule = f.owner_rule();
    let ten = f.transfer(&f.dest, 10 * USDC);
    assert_eq!(
        f.check(&[rule, rule], &[&f.owner], &[ten.clone(), ten.clone()]),
        err(VaultError::ExceedsInstantCap)
    );
    // The refused transaction recorded nothing.
    assert_eq!(f.client().instant_remaining(), CAP);
    // A blocked call cannot ride along with an allowed payment.
    let approve = f.ctx(&f.token, "approve", Vec::new(&f.e));
    assert_eq!(
        f.check(&[rule, rule], &[&f.owner], &[ten, approve]),
        err(VaultError::OwnerExternalCallBlocked)
    );
    assert_eq!(f.client().instant_remaining(), CAP);
}

#[test]
fn cap_window_rolls_over_after_24_hours_and_not_before() {
    let f = Fixture::enrolled();
    assert!(f.owner_send(10 * USDC));
    f.advance(1_000);
    assert!(f.owner_send(5 * USDC));
    assert_eq!(f.client().instant_remaining(), 0);

    let tick = |secs| f.e.ledger().with_mut(|l| l.timestamp += secs);
    use soroban_sdk::testutils::Ledger as _;
    // One second short of 24 hours after the first payment.
    tick(SPEND_WINDOW_SECS - 5_000 - 1);
    assert_eq!(f.owner_check(1), err(VaultError::ExceedsInstantCap));
    tick(1);
    assert_eq!(f.client().instant_remaining(), 10 * USDC);
    assert_eq!(
        f.owner_check(10 * USDC + 1),
        err(VaultError::ExceedsInstantCap)
    );
    assert!(f.owner_send(10 * USDC));
    assert_eq!(f.balance(&f.dest), 25 * USDC);
}

#[test]
fn lowering_the_cap_is_instant_and_raising_it_waits() {
    let f = demo().build();
    let lower = |cap: i128| f.owner_run("lower_daily_cap", (cap,).into_val(&f.e));
    assert_eq!(lower(CAP), err(VaultError::CapNotLower));
    assert_eq!(lower(-1), err(VaultError::InvalidPolicy));
    assert!(f.owner_send(8 * USDC));
    assert_eq!(lower(5 * USDC), Ok(()));
    // Already over the new cap: nothing left, not a negative number.
    assert_eq!(f.client().instant_remaining(), 0);

    assert_eq!(
        f.queue_change(Change::RaiseDailyCap(5 * USDC)),
        Err(VaultError::InvalidPolicy as u32)
    );
    let id = f.queue_change(Change::RaiseDailyCap(FUNDS)).unwrap();
    assert_eq!(f.owner_check(1), err(VaultError::ExceedsInstantCap));
    assert_eq!(
        code(f.client().try_execute_change(&id)),
        err(VaultError::TimelockNotExpired)
    );
    f.advance(120);
    f.client().execute_change(&id);
    assert_eq!(f.config().policy.instant_daily_cap, FUNDS);
}

// ---- growing the thief's power ------------------------------------------

#[test]
fn enrolling_into_an_empty_factor_slot_is_blocked() {
    let thief = TestKey::new(THIEF);
    // Guardians only, so the recovery key slot is empty, and the other way round.
    for (recovery, guardians) in [(false, true), (true, false), (true, true)] {
        let f = Setup {
            recovery,
            guardians,
            ..Setup::full()
        }
        .build();
        let protection = Protection {
            recovery_key: vec![&f.e, thief.key(&f.e)],
            guardians: Vec::new(&f.e),
            freeze_keys: Vec::new(&f.e),
        };
        assert_eq!(
            f.owner_run("enroll_protection", (protection,).into_val(&f.e)),
            err(VaultError::AlreadyProtected)
        );
        // Through the queue it waits, in public, where a panic wipes it.
        let id = f
            .queue_change(Change::SetRecoveryKey(vec![&f.e, thief.key(&f.e)]))
            .unwrap();
        assert_eq!(
            code(f.client().try_execute_change(&id)),
            err(VaultError::TimelockNotExpired)
        );
        assert!(!f
            .client()
            .get_config()
            .recovery_key
            .contains(thief.key(&f.e)));
    }
}

#[test]
fn an_unprotected_vault_can_enroll_once_and_must_add_a_factor() {
    let f = Fixture::bare();
    let none = Vec::new(&f.e);
    let enroll = |recovery_key: Vec<Key>, freeze_keys: Vec<Key>| {
        let protection = Protection {
            recovery_key,
            guardians: none.clone(),
            freeze_keys,
        };
        f.owner_run("enroll_protection", (protection,).into_val(&f.e))
    };
    let recovery = vec![&f.e, f.recovery.key(&f.e)];
    let freeze = vec![&f.e, f.freeze.key(&f.e)];
    // Nobody could unfreeze, so nobody can freeze.
    assert_eq!(
        f.owner_run("set_frozen", (true,).into_val(&f.e)),
        err(VaultError::NoUnfreezePath)
    );
    assert_eq!(
        enroll(none.clone(), freeze.clone()),
        err(VaultError::NoUnfreezePath)
    );
    assert_eq!(
        enroll(none.clone(), none.clone()),
        err(VaultError::NoUnfreezePath)
    );
    assert_eq!(enroll(recovery.clone(), freeze), Ok(()));
    assert_eq!(f.config().recovery_key, recovery);
    assert_eq!(
        enroll(recovery, none.clone()),
        err(VaultError::AlreadyProtected)
    );
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
}

// ---- vetoes ----------------------------------------------------------------

#[test]
fn thief_solo_veto_without_panic_stops_recovery_but_locks_instant_spending() {
    let f = demo().build();
    let victim = TestKey::new(VICTIM);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    let config = f.config();
    assert_eq!(config.freeze_kind, FreezeKind::None);
    assert_eq!(config.lockdown_until_ledger, f.now() + 120);
    // Guardians remain, so the recovery key is spent.
    assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    assert_eq!(f.client().instant_remaining(), 0);
    assert_eq!(f.owner_check(1), err(VaultError::ExceedsInstantCap));
    // The victim panics and uses the other factor; now the thief cannot veto.
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
    assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
    f.advance(12);
    assert_eq!(finalize(&f), Ok(()));
    assert_recovered(&f, &victim);
}

#[test]
fn thief_solo_veto_after_panic_is_blocked() {
    for initiate_first in [false, true] {
        let f = demo().build();
        let victim = TestKey::new(VICTIM);
        if initiate_first {
            assert_eq!(f.recover_with_key(&victim), Ok(()));
            assert_eq!(f.panic_with_code(), Ok(()));
        } else {
            assert_eq!(f.panic_with_code(), Ok(()));
            assert_eq!(f.recover_with_key(&victim), Ok(()));
        }
        assert!(f.client().get_pending_recovery().unwrap().hold_freeze);
        assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
        f.advance(12);
        assert_eq!(finalize(&f), Ok(()));
        assert_recovered(&f, &victim);
        assert_eq!(f.balance(&f.vault), FUNDS);
    }
}

#[test]
fn solo_veto_then_instant_drain_fails() {
    let f = demo().build();
    assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    assert!(!f.owner_send(1));
    f.advance(119);
    assert!(!f.owner_send(1));
    f.advance(1);
    // Back to the ordinary cap, never more.
    assert!(!f.owner_send(CAP + 1));
    assert!(f.owner_send(CAP));
}

#[test]
fn solo_veto_then_queued_drain_is_beaten_by_starting_again() {
    // The recovery key is the only factor, so the veto has to keep it.
    let f = Setup {
        guardians: false,
        ..demo()
    }
    .build();
    let victim = TestKey::new(VICTIM);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    assert!(!f.client().is_revoked(&f.recovery.public(&f.e)));
    let thief = Address::generate(&f.e);
    let drain = f.queue_transfer(&thief, FUNDS).unwrap();

    assert_eq!(
        f.recover_with_key(&victim),
        err(VaultError::RecoveryTooSoon)
    );
    f.advance(60);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    assert!(f.client().get_queue().transfers.is_empty());
    f.advance(60);
    assert_eq!(
        code(f.client().try_execute_transfer(&drain)),
        err(VaultError::Frozen)
    );
    assert_eq!(finalize(&f), Ok(()));
    assert_eq!(
        code(f.client().try_execute_transfer(&drain)),
        err(VaultError::QueuedItemNotFound)
    );
    assert_eq!(f.balance(&thief), 0);
    assert_recovered(&f, &victim);
}

#[test]
fn single_factor_vault_under_panic_keeps_the_factor_and_stays_frozen() {
    let f = Setup {
        guardians: false,
        ..demo()
    }
    .build();
    let victim = TestKey::new(VICTIM);
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    assert_eq!(f.config().freeze_kind, FreezeKind::Panic);
    assert!(!f.client().is_revoked(&f.recovery.public(&f.e)));
    assert!(!f.owner_send(1));
    assert_eq!(
        f.recover_with_key(&victim),
        err(VaultError::RecoveryTooSoon)
    );
    f.advance(60);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    f.advance(12);
    assert_eq!(finalize(&f), Ok(()));
    assert_recovered(&f, &victim);
}

#[test]
fn a_cosigned_veto_needs_an_independent_factor_that_really_signed() {
    let f = demo().build();
    let victim = TestKey::new(VICTIM);
    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
    for starter in [&f.guardians[0], &f.guardians[1]] {
        assert_eq!(
            f.veto_cosigned(starter),
            err(VaultError::CosignerNotIndependent)
        );
    }
    // Signed with one factor while naming another.
    let borrowed = f.own(
        "veto_recovery_cosigned",
        (f.recovery.public(&f.e),).into_val(&f.e),
    );
    assert_eq!(
        f.check(
            &[f.unfreeze_rule_for(&f.guardians[2])],
            &[&f.owner, &f.guardians[2]],
            core::slice::from_ref(&borrowed)
        ),
        err(VaultError::UnauthorizedUnfreezeRule)
    );
    // The factor alone, or the owner alone, is not enough.
    assert_eq!(
        f.check(
            &[f.unfreeze_rule()],
            &[&f.recovery],
            core::slice::from_ref(&borrowed)
        ),
        Err(OZ_UNVALIDATED_CONTEXT)
    );
    assert_eq!(owner_asks(&f, borrowed), err(VaultError::Frozen));
    assert_eq!(f.veto_cosigned(&f.recovery), Ok(()));
    assert!(!f.client().is_frozen());
    assert_eq!(f.config().lockdown_until_ledger, 0);
    assert_eq!(
        f.veto_cosigned(&f.recovery),
        err(VaultError::NoPendingRecovery)
    );
}

/// The thief has the paper card: the freeze code and the recovery key.
#[test]
fn stolen_card_cannot_beat_an_honest_owner() {
    let f = demo().build();
    let thief = TestKey::new(THIEF);
    assert_eq!(f.recover_with_key(&thief), Ok(()));
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.veto(), err(VaultError::SoloVetoBlocked));
    assert_eq!(
        f.veto_cosigned(&f.recovery),
        err(VaultError::CosignerNotIndependent)
    );
    assert_eq!(f.veto_cosigned(&f.guardians[0]), Ok(()));
    assert!(f.client().is_revoked(&f.recovery.public(&f.e)));
    let args = (f.freeze.key(&f.e),).into_val(&f.e);
    assert_eq!(
        f.run(
            f.unfreeze_rule_for(&f.guardians[0]),
            &[&f.owner, &f.guardians[0]],
            "remove_freeze_key",
            args,
        ),
        Ok(())
    );
    f.advance(12);
    assert_eq!(finalize(&f), err(VaultError::NoPendingRecovery));
    assert!(f.owner_send(CAP));
    assert!(f.client().get_config().freeze_keys.is_empty());
}

#[test]
fn two_rogue_guardians_cannot_beat_an_owner_with_the_third() {
    let f = demo().build();
    let thief = TestKey::new(THIEF);
    assert_eq!(f.recover_with_guardians(0, 1, &thief), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    for rogue in [&f.guardians[0], &f.guardians[1]] {
        assert!(f.client().is_revoked(&rogue.public(&f.e)));
    }
    assert!(!f.client().is_revoked(&f.guardians[2].public(&f.e)));
    assert!(f.config().guardians.is_empty());
    assert!(!f.client().is_frozen());
    assert!(f.owner_send(CAP));
}

/// Guardians are the only factor, so the veto keeps them and makes them wait
/// long enough for the owner to replace them.
#[test]
fn rogue_guardians_can_be_replaced_before_they_may_try_again() {
    let f = Setup {
        recovery: false,
        ..demo()
    }
    .build();
    let thief = TestKey::new(THIEF);
    let rogues = |f: &Fixture| f.recover_with_guardians(0, 1, &thief);
    assert_eq!(rogues(&f), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    let kept = RecoveryVetoed {
        initiator: Initiator::Guardians(0, 1),
        credential_revoked: false,
        frozen: false,
    };
    assert!(f
        .e
        .events()
        .all()
        .events()
        .contains(&kept.to_xdr(&f.e, &f.vault)));
    assert_eq!(f.config().guardians, f.guardian_keys());
    assert!(!f.client().is_revoked(&f.guardians[0].public(&f.e)));
    assert!(!f.client().is_frozen());
    assert_eq!(rogues(&f), err(VaultError::RecoveryTooSoon));

    let new = |seed: u8| TestKey::new(seed).key(&f.e);
    let replacement = vec![&f.e, new(70), new(71), f.guardians[2].key(&f.e)];
    // Another change running first must not end the wait.
    let code_change = f.queue_change(Change::AddFreezeKey(new(72))).unwrap();
    let guardians = f
        .queue_change(Change::SetGuardians(replacement.clone()))
        .unwrap();
    f.advance(119);
    assert_eq!(rogues(&f), err(VaultError::RecoveryTooSoon));
    assert_eq!(
        code(f.client().try_execute_change(&guardians)),
        err(VaultError::TimelockNotExpired)
    );
    f.advance(1);
    f.client().execute_change(&code_change);
    assert_eq!(rogues(&f), err(VaultError::RecoveryTooSoon));
    f.client().execute_change(&guardians);
    assert_eq!(f.config().guardians, replacement);
    // As early as they can, and later: their pair no longer exists.
    for wait in [0, 120, 1_000] {
        f.advance(wait);
        assert!(rogues(&f).is_err(), "after {wait}");
    }
    assert!(f.client().get_pending_recovery().is_none());
}

/// The wait was for the guardians who tried. Those who replace them can start at once.
#[test]
fn replacing_the_guardians_ends_the_wait() {
    let f = Setup {
        recovery: false,
        ..demo()
    }
    .build();
    let start = |pair: [&TestKey; 2]| {
        let by = Initiator::Guardians(0, 1);
        let rule = f.rule(Role::Guardians(0, 1));
        f.initiate(rule, &pair, by, &TestKey::new(THIEF))
    };
    let old = [&f.guardians[0], &f.guardians[1]];
    assert_eq!(start(old), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    let new = [70, 71, 72].map(TestKey::new);
    let set = Vec::from_array(&f.e, [0, 1, 2].map(|i: usize| new[i].key(&f.e)));
    let change = f.queue_change(Change::SetGuardians(set)).unwrap();
    f.advance(120);
    assert_eq!(start(old), err(VaultError::RecoveryTooSoon));
    f.client().execute_change(&change);
    let told = SettingsChanged {}.to_xdr(&f.e, &f.vault);
    assert!(f.e.events().all().events().contains(&told));
    assert_eq!(start([&new[0], &new[1]]), Ok(()));
}

#[test]
fn rogue_guardians_may_try_again_only_after_two_transfer_delays() {
    let f = Setup {
        recovery: false,
        ..demo()
    }
    .build();
    let thief = TestKey::new(THIEF);
    assert_eq!(f.recover_with_guardians(0, 1, &thief), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    f.advance(239);
    assert_eq!(
        f.recover_with_guardians(0, 1, &thief),
        err(VaultError::RecoveryTooSoon)
    );
    f.advance(1);
    assert_eq!(f.recover_with_guardians(0, 1, &thief), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
}

// ---- the queue -------------------------------------------------------------

#[test]
fn a_queued_transfer_pays_after_the_delay_and_only_once() {
    let f = demo().build();
    let id = f.queue_transfer(&f.dest, 85 * USDC).unwrap();
    let execute = || code(f.client().try_execute_transfer(&id));
    f.advance(119);
    assert_eq!(execute(), err(VaultError::TimelockNotExpired));
    f.advance(1);
    assert_eq!(execute(), Ok(()));
    assert_eq!(f.balance(&f.dest), 85 * USDC);
    assert_eq!(execute(), err(VaultError::QueuedItemNotFound));
}

#[test]
fn expired_queue_items_cannot_execute_and_free_their_slot() {
    let f = demo().build();
    let id = f.queue_transfer(&f.dest, USDC).unwrap();
    let change = f.queue_change(Change::RaiseDailyCap(FUNDS)).unwrap();
    for _ in 1..MAX_QUEUED {
        f.queue_transfer(&f.dest, USDC).unwrap();
    }
    f.advance(120 + QUEUE_EXPIRY_LEDGERS + 1);
    assert_eq!(
        code(f.client().try_execute_transfer(&id)),
        err(VaultError::QueuedItemExpired)
    );
    assert_eq!(
        code(f.client().try_execute_change(&change)),
        err(VaultError::QueuedItemExpired)
    );
    let fresh = f.queue_transfer(&f.dest, USDC).unwrap();
    assert_eq!(f.client().get_queue().transfers.len(), 1);
    // The last ledger it is still good for.
    f.advance(120 + QUEUE_EXPIRY_LEDGERS);
    assert_eq!(code(f.client().try_execute_transfer(&fresh)), Ok(()));
}

#[test]
fn an_item_keeps_its_place_until_its_last_ledger_is_over() {
    let f = demo().build();
    let transfer = f.queue_transfer(&f.dest, USDC).unwrap();
    let change = f.queue_change(Change::RaiseDailyCap(FUNDS)).unwrap();
    let waiting = |after: u32| {
        f.advance(after);
        // Whatever is queued next clears away what has expired.
        f.queue_transfer(&f.dest, USDC).unwrap();
        let queue = f.client().get_queue();
        [
            queue.transfers.contains_key(transfer),
            queue.changes.contains_key(change),
        ]
    };
    assert_eq!(waiting(120 + QUEUE_EXPIRY_LEDGERS), [true, true]);
    assert_eq!(waiting(1), [false, false]);
}

#[test]
fn queue_overflow_is_refused_per_kind() {
    let f = demo().build();
    let change = || f.queue_change(Change::RaiseDailyCap(FUNDS));
    for _ in 0..MAX_QUEUED {
        f.queue_transfer(&f.dest, 1).unwrap();
        change().unwrap();
    }
    assert_eq!(
        f.queue_transfer(&f.dest, 1),
        Err(VaultError::QueueFull as u32)
    );
    assert_eq!(change(), Err(VaultError::QueueFull as u32));
    let cancel = |id: u32| f.owner_run("cancel_queued", (id,).into_val(&f.e));
    assert_eq!(cancel(0), Ok(()));
    assert_eq!(cancel(0), err(VaultError::QueuedItemNotFound));
    assert_eq!(cancel(1), Ok(()));
    f.queue_transfer(&f.dest, 1).unwrap();
    change().unwrap();
}

#[test]
fn queue_ids_do_not_collide_with_context_rule_ids() {
    let f = demo().build();
    let rules = f.client().get_rules();
    assert_eq!(f.queue_transfer(&f.dest, 1), Ok(0));
    f.apply_change(Change::AddFreezeKey(TestKey::new(THIEF).key(&f.e)));
    assert_eq!(f.queue_transfer(&f.dest, 1), Ok(2));
    // The next rule follows the last one, however many items were queued.
    let added = f.rule_ids_since(&rules);
    assert_eq!(added, std::vec![rules.keys().last().unwrap() + 1]);
}

#[test]
fn nonsense_queued_transfers_are_refused() {
    let f = demo().build();
    assert_eq!(
        f.queue_transfer(&f.dest, 0),
        Err(VaultError::InvalidAmount as u32)
    );
    assert_eq!(
        f.queue_transfer(&f.dest, -1),
        Err(VaultError::InvalidAmount as u32)
    );
    let args = (f.vault.clone(), f.dest.clone(), 1_i128).into_val(&f.e);
    assert_eq!(
        f.owner_run("queue_transfer", args),
        err(VaultError::OwnerExternalCallBlocked)
    );
}

#[test]
fn nothing_executes_and_nothing_is_queued_while_frozen() {
    let f = demo().build();
    let transfer = f.queue_transfer(&f.dest, USDC).unwrap();
    let change = f.queue_change(Change::RaiseDailyCap(FUNDS)).unwrap();
    f.advance(120);
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(
        code(f.client().try_execute_transfer(&transfer)),
        err(VaultError::Frozen)
    );
    assert_eq!(
        code(f.client().try_execute_change(&change)),
        err(VaultError::Frozen)
    );
    // Refused at authorization, and by the function itself.
    assert_eq!(
        owner_asks(&f, f.own("queue_transfer", Vec::new(&f.e))),
        err(VaultError::Frozen)
    );
    assert!(f.queue_transfer(&f.dest, 1).is_err());
    assert_eq!(
        f.arrange(|v| code(v.try_queue_transfer(&f.token, &f.dest, &1))),
        err(VaultError::Frozen)
    );
    assert_eq!(f.owner_check(1), err(VaultError::Frozen));
    assert_eq!(f.client().instant_remaining(), 0);
}

#[test]
fn a_change_that_became_invalid_fails_at_execution() {
    let f = Setup {
        guardians: false,
        ..demo()
    }
    .build();
    let new = TestKey::new(THIEF).key(&f.e);
    // With the freeze key gone, removing the only factor can be queued.
    let args = (f.freeze.key(&f.e),).into_val(&f.e);
    assert_eq!(
        f.run(
            f.unfreeze_rule(),
            &[&f.owner, &f.recovery],
            "remove_freeze_key",
            args
        ),
        Ok(())
    );
    // Valid when queued, but the key is taken by the time it is due.
    let as_recovery = f
        .queue_change(Change::SetRecoveryKey(vec![&f.e, new.clone()]))
        .unwrap();
    let as_freeze = f.queue_change(Change::AddFreezeKey(new)).unwrap();
    // Valid while there is no freeze key, not once there is one.
    let remove_last = f
        .queue_change(Change::SetRecoveryKey(Vec::new(&f.e)))
        .unwrap();
    f.advance(120);
    let execute = |id: u32| code(f.client().try_execute_change(&id));
    assert_eq!(execute(as_freeze), Ok(()));
    assert_eq!(execute(as_recovery), err(VaultError::KeyInUse));
    assert_eq!(execute(remove_last), err(VaultError::NoUnfreezePath));
    // A failed execution changes nothing and leaves the item queued.
    assert_eq!(f.config().recovery_key, vec![&f.e, f.recovery.key(&f.e)]);
    assert_eq!(f.client().get_queue().changes.len(), 2);
}

#[test]
fn the_queue_never_leaves_a_factor_without_a_freeze_key() {
    let f = demo().build();
    let remove = |key: &TestKey| f.queue_change(Change::RemoveFreezeKey(key.public(&f.e)));
    let required = Err(VaultError::FreezeKeyRequired as u32);
    // The only one.
    assert_eq!(remove(&f.freeze), required);
    // Two removals, each fine on its own: the second is refused when due.
    let second = TestKey::new(THIEF);
    f.apply_change(Change::AddFreezeKey(second.key(&f.e)));
    let a = remove(&f.freeze).unwrap();
    let b = remove(&second).unwrap();
    f.advance(120);
    assert_eq!(code(f.client().try_execute_change(&a)), Ok(()));
    assert_eq!(
        code(f.client().try_execute_change(&b)),
        err(VaultError::FreezeKeyRequired)
    );
    assert_eq!(f.config().freeze_keys.len(), 1);

    // An unprotected vault cannot gain its first factor through the queue.
    let bare = Setup {
        transfer_delay: 120,
        ..Setup::bare()
    }
    .build();
    let factor = TestKey::new(VICTIM).key(&bare.e);
    assert_eq!(
        bare.queue_change(Change::SetRecoveryKey(vec![&bare.e, factor])),
        required
    );
    assert_eq!(
        bare.queue_change(Change::SetGuardians(bare.guardian_keys())),
        required
    );
}

#[test]
fn a_factor_cannot_be_enrolled_without_a_freeze_key() {
    for (recovery, guardians) in [(true, false), (false, true), (true, true)] {
        let f = Fixture::bare();
        let protection = Protection {
            recovery_key: if recovery {
                vec![&f.e, f.recovery.key(&f.e)]
            } else {
                Vec::new(&f.e)
            },
            guardians: if guardians {
                f.guardian_keys()
            } else {
                Vec::new(&f.e)
            },
            freeze_keys: Vec::new(&f.e),
        };
        assert!(deploy_fails(&f, f.config().policy, protection.clone()));
        assert_eq!(
            f.owner_run("enroll_protection", (protection,).into_val(&f.e)),
            err(VaultError::FreezeKeyRequired)
        );
        assert!(f.config().recovery_key.is_empty() && f.config().guardians.is_empty());
    }
}

#[test]
fn every_change_can_be_applied_after_the_delay() {
    let f = demo().build();
    let new = |seed: u8| TestKey::new(seed).key(&f.e);
    f.apply_change(Change::AddFreezeKey(new(70)));
    assert_eq!(f.config().freeze_keys.len(), 2);
    f.apply_change(Change::RemoveFreezeKey(f.freeze.public(&f.e)));
    assert_eq!(f.config().freeze_keys, vec![&f.e, new(70)]);
    let set = vec![&f.e, new(71), new(72), new(73)];
    f.apply_change(Change::SetGuardians(set.clone()));
    assert_eq!(f.config().guardians, set);
    f.apply_change(Change::SetRecoveryKey(vec![&f.e, new(74)]));
    assert_eq!(f.config().recovery_key, vec![&f.e, new(74)]);
    f.apply_change(Change::SetRecoveryKey(Vec::new(&f.e)));
    assert!(f.config().recovery_key.is_empty());
    assert_eq!(
        f.queue_change(Change::SetGuardians(Vec::new(&f.e))),
        Err(VaultError::NoUnfreezePath as u32)
    );
    assert_eq!(
        f.queue_change(Change::SetGuardians(vec![&f.e, new(75)])),
        Err(VaultError::GuardianCount as u32)
    );
    assert_eq!(
        f.queue_change(Change::RemoveFreezeKey(f.freeze.public(&f.e))),
        Err(VaultError::FreezeKeyNotFound as u32)
    );
}

// ---- deployment ------------------------------------------------------------

fn deploy_fails(f: &Fixture, policy: Policy, protection: Protection) -> bool {
    deploy_fails_for(f, f.owner.key(&f.e), policy, protection)
}

fn deploy_fails_for(f: &Fixture, owner: Key, policy: Policy, protection: Protection) -> bool {
    let config = f.config();
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        f.e.register(
            SmartVault,
            (owner, config.verifiers, config.oracle, policy, protection),
        )
    }))
    .is_err()
}

#[test]
fn constructor_rejects_a_bad_policy_and_bad_or_duplicate_keys() {
    let f = Fixture::bare();
    let good = f.config().policy;
    let none = Vec::new(&f.e);
    let empty = Protection {
        recovery_key: none.clone(),
        guardians: none.clone(),
        freeze_keys: none.clone(),
    };
    assert!(!deploy_fails(&f, good.clone(), empty.clone()));
    let bad = |change: &dyn Fn(&mut Policy)| {
        let mut policy = good.clone();
        change(&mut policy);
        deploy_fails(&f, policy, empty.clone())
    };
    assert!(bad(&|p| p.instant_daily_cap = -1));
    assert!(bad(&|p| p.transfer_delay_ledgers = MIN_DELAY_LEDGERS - 1));
    assert!(bad(&|p| p.transfer_delay_ledgers = MAX_DELAY_LEDGERS + 1));
    assert!(bad(&|p| p.recovery_delay_ledgers = MIN_DELAY_LEDGERS - 1));
    assert!(bad(&|p| p.recovery_delay_ledgers = MAX_DELAY_LEDGERS + 1));

    let k = |seed: u8| TestKey::new(seed).key(&f.e);
    let mut malformed = k(2);
    malformed.public_key = BytesN::from_array(&f.e, &[2; 65]);
    let owner = f.owner.key(&f.e);
    let list = |keys: &[Key]| {
        let mut out = Vec::new(&f.e);
        for key in keys {
            out.push_back(key.clone());
        }
        out
    };
    let code = [k(20)];
    let cases: [(&[Key], &[Key], &[Key]); 12] = [
        (core::slice::from_ref(&owner), &[], &code),
        (core::slice::from_ref(&malformed), &[], &code),
        (&[k(2), k(3)], &[], &code),
        (&[], &[k(3), k(4)], &code),
        (&[], &[k(3), k(3), k(4)], &code),
        (&[], &[k(3), k(4), owner.clone()], &code),
        (&[k(3)], &[k(3), k(4), k(5)], &code),
        (&[k(2)], &[], &[k(2)]),
        (&[k(2)], &[], core::slice::from_ref(&owner)),
        (&[k(2)], &[], &[k(6), k(6)]),
        (&[k(2)], &[], &[k(6), k(7), k(8), k(9)]),
        (&[], &[], &[k(6)]),
    ];
    // The control: the same shape with good keys deploys.
    let good_protection = Protection {
        recovery_key: list(&[k(2)]),
        guardians: list(&[k(3), k(4), k(5)]),
        freeze_keys: list(&code),
    };
    assert!(!deploy_fails(&f, good.clone(), good_protection.clone()));
    // Nobody could ever sign for a vault whose own key is malformed.
    for kind in [KeyKind::P256, KeyKind::WebAuthn] {
        let owner = Key {
            kind,
            ..malformed.clone()
        };
        assert!(deploy_fails_for(
            &f,
            owner,
            good.clone(),
            good_protection.clone()
        ));
    }
    for (i, (recovery, guardians, freeze)) in cases.into_iter().enumerate() {
        let protection = Protection {
            recovery_key: list(recovery),
            guardians: list(guardians),
            freeze_keys: list(freeze),
        };
        assert!(deploy_fails(&f, good.clone(), protection), "case {i}");
    }
}

#[test]
fn minimum_and_maximum_delays_work_and_only_long_ones_count_as_production() {
    for (transfer, recovery, production) in [
        (MIN_DELAY_LEDGERS, MIN_DELAY_LEDGERS, false),
        (PRODUCTION_TRANSFER_DELAY, PRODUCTION_RECOVERY_DELAY, true),
        (
            PRODUCTION_TRANSFER_DELAY - 1,
            PRODUCTION_RECOVERY_DELAY,
            false,
        ),
        (
            PRODUCTION_TRANSFER_DELAY,
            PRODUCTION_RECOVERY_DELAY - 1,
            false,
        ),
        (MAX_DELAY_LEDGERS, MAX_DELAY_LEDGERS, true),
    ] {
        let f = Setup {
            transfer_delay: transfer,
            recovery_delay: recovery,
            ..Setup::full()
        }
        .build();
        assert_eq!(f.config().production_delays, production);
        let id = f.queue_transfer(&f.dest, USDC).unwrap();
        f.advance(transfer - 1);
        assert_eq!(
            code(f.client().try_execute_transfer(&id)),
            err(VaultError::TimelockNotExpired)
        );
        f.advance(1);
        assert_eq!(code(f.client().try_execute_transfer(&id)), Ok(()));
        let victim = TestKey::new(VICTIM);
        assert_eq!(f.recover_with_key(&victim), Ok(()));
        f.advance(recovery - 1);
        assert_eq!(finalize(&f), err(VaultError::TimelockNotExpired));
        f.advance(1);
        assert_eq!(finalize(&f), Ok(()));
        assert_recovered(&f, &victim);
    }
}
