//! Outside review: attacks that must keep failing. Real signatures throughout.
extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short, testutils::Address as _, token::TokenClient, Address,
    Env, IntoVal, TryFromVal, Vec,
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

/// A freeze key holder can keep redrawing the rule id skip, which changes what a
/// pending unfreeze or cosigned veto will write. Removing the key uses no skip,
/// works while frozen with a recovery pending, and ends it.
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
