//! Outside review: attacks that must keep failing. Real signatures throughout.
extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{storage::Instance as _, Address as _, Ledger as _},
    token::TokenClient,
    xdr::ToXdr as _,
    Address, Env, IntoVal, TryFromVal, Vec,
};

use crate::{test_utils::*, *};

fn demo() -> Setup {
    Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
}

/// A "token" whose `transfer` tries to move the real funds and to re-enter the
/// vault while the vault is in the middle of `execute_transfer`.
#[contract]
pub struct HostileToken;

#[contractimpl]
impl HostileToken {
    pub fn arm(e: Env, vault: Address, token: Address, thief: Address, amount: i128, other: u32) {
        let s = e.storage().instance();
        s.set(&symbol_short!("vault"), &vault);
        s.set(&symbol_short!("token"), &token);
        s.set(&symbol_short!("thief"), &thief);
        s.set(&symbol_short!("amount"), &amount);
        s.set(&symbol_short!("other"), &other);
    }

    pub fn result(e: Env) -> (bool, bool) {
        e.storage()
            .instance()
            .get(&symbol_short!("result"))
            .unwrap()
    }

    pub fn transfer(e: Env, _from: Address, _to: Address, _amount: i128) {
        let s = e.storage().instance();
        let vault: Address = s.get(&symbol_short!("vault")).unwrap();
        let token: Address = s.get(&symbol_short!("token")).unwrap();
        let thief: Address = s.get(&symbol_short!("thief")).unwrap();
        let amount: i128 = s.get(&symbol_short!("amount")).unwrap();
        let other: u32 = s.get(&symbol_short!("other")).unwrap();
        let moved = TokenClient::new(&e, &token)
            .try_transfer(&vault, &thief, &amount)
            .is_ok();
        let reentered = SmartVaultClient::new(&e, &vault)
            .try_execute_transfer(&other)
            .is_ok();
        s.set(&symbol_short!("result"), &(moved, reentered));
    }
}

/// A queued transfer of a hostile token runs attacker code inside the vault's
/// own call. It must not re-enter, and a signed payment made from in there must
/// not escape the cap accounting.
#[test]
fn a_hostile_token_cannot_reenter_or_lose_a_spend() {
    let f = demo().build();
    let thief = Address::generate(&f.e);
    let hostile = f.e.register(HostileToken, ());
    let queue = |token: &Address, amount: i128| {
        let args = (token.clone(), thief.clone(), amount).into_val(&f.e);
        f.call(f.owner_rule(), &[&f.owner], "queue_transfer", args)
            .map(|v| u32::try_from_val(&f.e, &v).unwrap())
            .unwrap()
    };
    let bait = queue(&hostile, 1);
    let other = queue(&f.token, USDC);
    f.advance(120);
    HostileTokenClient::new(&f.e, &hostile).arm(&f.vault, &f.token, &thief, &CAP, &other);

    f.sign_call(
        &[f.owner_rule()],
        &[&f.owner],
        &f.token,
        "transfer",
        (f.vault.clone(), thief.clone(), CAP).into_val(&f.e),
        77,
        f.now() + 100,
    );
    f.client().execute_transfer(&bait);
    f.e.set_auths(&[]);

    let (moved, reentered) = HostileTokenClient::new(&f.e, &hostile).result();
    assert!(!reentered, "the vault was re-entered");
    // Whether or not the nested payment is possible, it must be counted.
    std::println!("nested payment went through: {moved}");
    let spent = f.balance(&thief);
    assert_eq!(spent, if moved { CAP } else { 0 });
    assert_eq!(
        f.client().instant_remaining(),
        CAP - spent,
        "moved: {moved}"
    );
}

/// Freezes, recoveries and solo vetoes must not hand the owner key a fresh cap.
#[test]
fn a_solo_veto_does_not_refill_the_spend_window() {
    let f = demo().build();
    assert!(f.owner_send(CAP));
    assert_eq!(f.recover_with_key(&TestKey::new(0x41)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    f.advance(121); // past the lockdown, well inside 24 hours
    assert_eq!(f.client().instant_remaining(), 0);
    assert!(!f.owner_send(1));
}

/// A freeze leaves the session's OpenZeppelin rule behind. Its key may later get
/// another role; the leftover rule must still be dead.
#[test]
fn a_leftover_session_rule_stays_dead_when_its_key_returns_as_a_factor() {
    let f = demo().build();
    let rule = f.add_session(&f.grant());
    f.set_price(PEG, f.e.ledger().timestamp());
    assert!(f.send(rule, &f.session, USDC));
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    let mut wanted = Vec::new(&f.e);
    wanted.push_back(f.session.key(&f.e));
    f.apply_change(Change::SetRecoveryKey(wanted));
    f.set_price(PEG, f.e.ledger().timestamp());
    assert!(!f.send(rule, &f.session, USDC));
}

/// One key queued for two roles gets only the first, in either order.
#[test]
fn queued_changes_cannot_give_one_key_two_roles() {
    for session_first in [true, false] {
        let f = demo().build();
        let mut wanted = Vec::new(&f.e);
        wanted.push_back(f.session.key(&f.e));
        let session = f.queue_change(Change::AddSession(f.grant())).unwrap();
        let factor = f.queue_change(Change::SetRecoveryKey(wanted)).unwrap();
        f.advance(120);
        let (first, second) = if session_first {
            (session, factor)
        } else {
            (factor, session)
        };
        assert!(f.client().try_execute_change(&first).is_ok());
        assert_eq!(
            code(f.client().try_execute_change(&second)),
            err(VaultError::KeyInUse)
        );
    }
}

/// Removing every protection by queued changes, in every order, never ends with
/// a freeze key that nothing could undo.
#[test]
fn no_execution_order_strands_a_freeze_key() {
    for order in [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ] {
        let f = demo().build();
        // Each change is valid when queued only while the others have not run.
        let ids = [
            f.queue_change(Change::RemoveFreezeKey(f.freeze.public(&f.e))),
            f.queue_change(Change::SetRecoveryKey(Vec::new(&f.e))),
            f.queue_change(Change::SetGuardians(Vec::new(&f.e))),
        ];
        f.advance(120);
        for i in order {
            if let Ok(id) = ids[i] {
                let _ = f.client().try_execute_change(&id);
            }
        }
        let config = f.config();
        assert!(
            config.freeze_keys.is_empty()
                || !config.recovery_key.is_empty()
                || !config.guardians.is_empty(),
            "{order:?}"
        );
    }
}

/// A hostile freeze key holder can be removed while a recovery is pending, and
/// the recovery then vetoed.
#[test]
fn a_hostile_freeze_key_can_be_removed_during_a_recovery_and_then_vetoed() {
    let f = demo().build();
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.recover_with_key(&TestKey::new(0x42)), Ok(()));
    let g = &f.guardians[0];
    assert_eq!(
        f.run(
            f.unfreeze_rule_for(g),
            &[&f.owner, g],
            "remove_freeze_key",
            (f.freeze.key(&f.e),).into_val(&f.e),
        ),
        Ok(())
    );
    assert!(!f
        .client()
        .get_rules()
        .values()
        .iter()
        .any(|r| r == Role::Freeze));
    assert_eq!(f.veto_cosigned(g), Ok(()));
    assert!(!f.client().is_frozen());
}

/// Without a panic the owner key alone stops every recovery, so a second factor
/// without a freeze key cannot be deployed. With one, the panic ends the loop.
#[test]
fn the_phone_thief_cannot_stop_a_recovery_after_the_panic_that_is_always_there() {
    let deploy = std::panic::catch_unwind(|| {
        Setup {
            freeze: false,
            ..demo()
        }
        .build();
    });
    assert!(deploy.is_err());

    let f = demo().build();
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.recover_with_key(&TestKey::new(0x50)), Ok(()));
    assert_eq!(f.veto(), Err(VaultError::SoloVetoBlocked as u32));
}

/// A table of entries signed for every rule id the vault might use: none
/// survives leaving a freeze, because the signed bytes cover the new epoch.
#[test]
fn a_table_of_presigned_entries_does_not_survive_an_unfreeze() {
    let f = demo().build();
    let thief = Address::generate(&f.e);
    let next: u32 = f.e.as_contract(&f.vault, || {
        f.e.storage()
            .instance()
            .get(&stellar_accounts::smart_account::SmartAccountStorageKey::NextId)
            .unwrap()
    });
    let pay: Vec<soroban_sdk::Val> = (f.vault.clone(), thief.clone(), CAP).into_val(&f.e);
    let table: std::vec::Vec<Signed> = (next..next + 64)
        .chain([f.owner_rule()])
        .map(|id| f.presign(id, &[&f.owner], &f.token, "transfer", pay.clone()))
        .collect();

    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));

    for entry in &table {
        assert_eq!(f.submit(entry), Err(u32::MAX));
    }
    assert_eq!(f.balance(&thief), 0);
}

/// A guardians-only vault keeps its guardians, so the freeze code keeps working
/// and nobody can enroll their own factors.
#[test]
fn a_cosigned_veto_never_disarms_the_freeze_code_or_opens_enrolment() {
    let f = Setup {
        recovery: false,
        ..demo()
    }
    .build();
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(0x60)), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    assert_eq!(f.config().guardians.len(), 3);
    let mine = TestKey::new(0x61);
    let mut recovery_key = Vec::new(&f.e);
    recovery_key.push_back(mine.key(&f.e));
    let protection = Protection {
        recovery_key,
        guardians: Vec::new(&f.e),
        freeze_keys: Vec::new(&f.e),
    };
    assert_eq!(
        f.owner_run("enroll_protection", (protection,).into_val(&f.e)),
        Err(VaultError::AlreadyProtected as u32)
    );
    assert_eq!(f.panic_with_code(), Ok(()));
}

/// Every bounded collection at its largest: 5 sessions with 8 destinations and
/// a full history each, a full owner history, both queues, 3 freeze keys.
fn largest_state() -> Fixture {
    let f = Setup {
        wasm: true,
        ..demo()
    }
    .build();
    for seed in [20, 21] {
        f.apply_change(Change::AddFreezeKey(TestKey::new(seed).key(&f.e)));
    }
    let mut grant = f.grant();
    for _ in 1..MAX_DESTINATIONS {
        grant.destinations.push_front(Address::generate(&f.e));
    }
    let mut sessions = std::vec::Vec::new();
    for seed in 0..MAX_SESSIONS as u8 {
        let mut g = grant.clone();
        g.key = TestKey::new(50 + seed).key(&f.e);
        sessions.push((f.add_session(&g), TestKey::new(50 + seed)));
    }
    f.set_price(PEG, f.e.ledger().timestamp());
    for (rule, key) in &sessions {
        for _ in 0..MAX_SPENDS_PER_WINDOW {
            let pay = f.transfer(&f.dest, 1);
            assert_eq!(f.check(&[*rule], &[key], &[pay]), Ok(()));
        }
    }
    for _ in 0..MAX_SPENDS_PER_WINDOW {
        assert_eq!(f.owner_check(1), Ok(()));
    }
    for n in 0..MAX_QUEUED as u8 {
        f.queue_transfer(&f.dest, 1).unwrap();
        let mut next = Vec::new(&f.e);
        for k in 0..3 {
            next.push_back(TestKey::new(100 + 3 * n + k).key(&f.e));
        }
        f.queue_change(Change::SetGuardians(next)).unwrap();
    }
    f
}

fn report(f: &Fixture, label: &str) {
    // Read the meter before `as_contract` overwrites it.
    let used = f.e.cost_estimate().resources();
    let size = f.e.as_contract(&f.vault, || {
        f.e.storage().instance().all().to_xdr(&f.e).len()
    });
    std::println!("{label}: instance {size} B, {used:?}");
    // The host's bookkeeping of observed auths shares one budget with everything
    // before it; the per-call limits are enforced separately.
    f.e.cost_estimate().budget().reset_unlimited();
}

/// The test host enforces the mainnet per-transaction limits on every call, so
/// passing means each way out fits in one transaction with the largest state.
#[test]
#[ignore = "needs the built wasm files"]
fn wasm_limits_hold_for_the_largest_state() {
    let new = TestKey::new(0x70);

    let f = largest_state();
    report(&f, "largest state");
    let queued = f.client().get_queue().changes.keys().first().unwrap();
    f.advance(120);
    f.client().execute_change(&queued);
    report(&f, "execute SetGuardians");
    f.client().extend_ttl();
    report(&f, "extend_ttl");

    let f = largest_state();
    assert_eq!(f.panic_with_code(), Ok(()));
    report(&f, "panic freeze");
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    report(&f, "unfreeze");

    let f = largest_state();
    assert_eq!(f.recover_with_guardians(0, 1, &new), Ok(()));
    report(&f, "initiate by guardians");
    assert_eq!(f.veto_cosigned(&f.recovery), Ok(()));
    report(&f, "cosigned veto");

    let f = largest_state();
    assert_eq!(f.recover_with_key(&new), Ok(()));
    report(&f, "initiate by key");
    assert_eq!(f.veto(), Ok(()));
    report(&f, "solo veto");

    let f = largest_state();
    assert_eq!(f.recover_with_guardians(0, 1, &new), Ok(()));
    f.advance(12);
    f.client().finalize_recovery();
    report(&f, "finalize");
}

/// Long after every entry's rent has run out, the whole recovery story still
/// works, and revoked keys are still revoked. (The network restores archived
/// persistent entries before a call; it never reads them as absent.)
#[test]
fn an_archived_vault_can_still_be_recovered_and_vetoed() {
    let f = demo().build();
    let idle = f.e.ledger().get().min_persistent_entry_ttl + 100;
    f.advance(idle);
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(0x71)), Ok(()));
    f.advance(idle);
    assert_eq!(f.veto_cosigned(&f.recovery), Ok(()));
    f.advance(idle);
    let new = TestKey::new(0x72);
    assert_eq!(f.recover_with_key(&new), Ok(()));
    f.advance(idle);
    f.client().finalize_recovery();
    f.advance(idle);
    assert!(f.client().is_revoked(&f.owner.public(&f.e)));
    assert!(f.send(f.owner_rule(), &new, USDC));
}

/// The wait after a co-signed veto is longer than the transfer delay, so a
/// queued theft can mature inside it. The freeze code still stops it.
#[test]
fn the_freeze_code_still_works_while_restarts_are_blocked() {
    let f = Setup {
        recovery: false,
        ..demo()
    }
    .build();
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(0x73)), Ok(()));
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    let thief = Address::generate(&f.e);
    let drain = f.queue_transfer(&thief, FUNDS).unwrap();
    f.advance(120);
    assert_eq!(
        f.recover_with_guardians(0, 1, &TestKey::new(0x74)),
        Err(VaultError::RecoveryTooSoon as u32)
    );
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(
        code(f.client().try_execute_transfer(&drain)),
        err(VaultError::Frozen)
    );
    f.advance(120);
    assert_eq!(f.recover_with_guardians(0, 1, &TestKey::new(0x74)), Ok(()));
    assert_eq!(f.veto(), Err(VaultError::SoloVetoBlocked as u32));
}

// ---- Known limit, documented in docs/THREAT-MODEL.md ----

/// After owner plus a factor remove a stolen code, the replacement has to be
/// queued, and whoever then holds the phone can cancel it. Every recovery is
/// stoppable again. So: with a stolen code and a phone at risk, recover to a new
/// key while the old code is still enrolled, and replace the code afterwards.
#[test]
fn known_limit_a_phone_thief_can_cancel_the_replacement_freeze_key() {
    let f = demo().build();
    assert_eq!(
        f.run(
            f.unfreeze_rule(),
            &[&f.owner, &f.recovery],
            "remove_freeze_key",
            (f.freeze.key(&f.e),).into_val(&f.e),
        ),
        Ok(())
    );
    let id = f
        .queue_change(Change::AddFreezeKey(TestKey::new(0x75).key(&f.e)))
        .unwrap();
    // The phone is taken here.
    assert_eq!(f.owner_run("cancel_queued", (id,).into_val(&f.e)), Ok(()));
    assert_eq!(f.recover_with_key(&TestKey::new(0x76)), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    assert!(f.config().freeze_keys.is_empty());
}
