//! Pre-signed theft: with the phone in hand for a few minutes, a thief signs
//! entries with the owner key that stay valid for weeks, to submit after the
//! owner has the vault back. Leaving a freeze has to void them.
extern crate std;

use soroban_sdk::{testutils::Address as _, vec, Address, IntoVal, Val, Vec};
use stellar_accounts::smart_account::SmartAccountStorageKey;

use crate::{
    keys::{LAST_SKIPPING_RULE_ID, MAX_RULE_ID_SKIP},
    test_utils::*,
    *,
};

const VICTIM: u8 = 0x61;
const OZ_RULE_NOT_FOUND: u32 = 3000;
/// The host refused the authorization; the function never ran.
const REFUSED: Result<(), u32> = Err(u32::MAX);

fn demo() -> Fixture {
    Setup {
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
    .build()
}

fn next_rule_id(f: &Fixture) -> u32 {
    f.e.as_contract(&f.vault, || {
        f.e.storage()
            .instance()
            .get(&SmartAccountStorageKey::NextId)
            .unwrap()
    })
}

fn pay(f: &Fixture, rule: u32, to: &Address) -> Signed {
    let args = (f.vault.clone(), to.clone(), USDC).into_val(&f.e);
    f.presign(rule, &[&f.owner], &f.token, "transfer", args)
}

/// Everything a thief (owner key) might sign ahead, and everything the owner
/// and a factor might have signed and not sent.
fn stash(f: &Fixture, thief: &Address) -> std::vec::Vec<Signed> {
    let e = &f.e;
    let none = || Vec::<Val>::new(e);
    let own = |name: &'static str, args: Vec<Val>| {
        f.presign(f.owner_rule(), &[&f.owner], &f.vault, name, args)
    };
    let mut out = std::vec![
        pay(f, f.owner_rule(), thief),
        own(
            "queue_transfer",
            (f.token.clone(), thief.clone(), FUNDS).into_val(e)
        ),
        own("queue_change", (Change::RaiseDailyCap(FUNDS),).into_val(e)),
        own("lower_daily_cap", (0_i128,).into_val(e)),
        own("set_frozen", (true,).into_val(e)),
        own("veto_recovery", none()),
    ];
    for factor in [&f.recovery, &f.guardians[0]] {
        let both = |name: &'static str, args: Vec<Val>| {
            f.presign(
                f.unfreeze_rule_for(factor),
                &[&f.owner, factor],
                &f.vault,
                name,
                args,
            )
        };
        out.push(both("set_frozen", (false,).into_val(e)));
        out.push(both(
            "veto_recovery_cosigned",
            (factor.public(e),).into_val(e),
        ));
        out.push(both("remove_freeze_key", (f.freeze.key(e),).into_val(e)));
    }
    out
}

fn assert_all_refused(f: &Fixture, entries: &[Signed], when: &str) {
    for (i, entry) in entries.iter().enumerate() {
        assert_eq!(f.submit(entry), REFUSED, "entry {i} {when}");
    }
}

/// The control: the entries are good signatures until the vault renews.
#[test]
fn old_entries_work_while_nothing_has_been_left() {
    let thief = |f: &Fixture| Address::generate(&f.e);
    for index in 0..5 {
        let f = demo();
        let entries = stash(&f, &thief(&f));
        assert_eq!(f.submit(&entries[index]), Ok(()), "entry {index}");
    }
    // A veto signed before the recovery still works against it.
    let f = demo();
    let entries = stash(&f, &thief(&f));
    assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
    assert_eq!(f.submit(&entries[5]), Ok(()));
}

#[test]
fn leaving_a_freeze_voids_every_earlier_owner_signature() {
    type Route = fn(&Fixture);
    let unfreeze: Route = |f| {
        assert_eq!(f.panic_with_code(), Ok(()));
        // The entry that performs the unfreeze succeeds.
        assert_eq!(f.unfreeze_with(&f.guardians[0]), Ok(()));
    };
    let solo_veto: Route = |f| {
        assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
        assert_eq!(f.veto(), Ok(()));
    };
    let cosigned_veto: Route = |f| {
        assert_eq!(
            f.recover_with_guardians(0, 1, &TestKey::new(VICTIM)),
            Ok(())
        );
        assert_eq!(f.veto_cosigned(&f.recovery), Ok(()));
    };
    for (name, leave) in [
        ("unfreeze", unfreeze),
        ("solo veto", solo_veto),
        ("cosigned veto", cosigned_veto),
    ] {
        let f = demo();
        let thief = Address::generate(&f.e);
        let old_rule = f.owner_rule();
        let entries = stash(&f, &thief);
        leave(&f);
        assert!(!f.client().is_frozen(), "{name}");

        assert_all_refused(&f, &entries, name);
        // Because the rule they name is gone.
        assert_eq!(
            f.check(&[old_rule], &[&f.owner], &[f.transfer(&thief, 1)]),
            Err(OZ_RULE_NOT_FOUND),
            "{name}"
        );
        assert_eq!(f.balance(&thief), 0);
        // A fresh signature works.
        assert!(f.queue_transfer(&f.dest, USDC).is_ok(), "{name}");

        // Also against a later recovery, where an old veto would matter.
        let victim = TestKey::new(VICTIM + 1);
        let again = if f.config().recovery_key.is_empty() {
            f.recover_with_guardians(0, 1, &victim)
        } else {
            f.recover_with_key(&victim)
        };
        assert_eq!(again, Ok(()), "{name}");
        assert_all_refused(&f, &entries, name);
        assert_eq!(f.veto(), Ok(()), "a fresh veto, {name}");
    }
}

#[test]
fn signing_ahead_for_the_next_rule_ids_does_not_work() {
    let f = demo();
    let thief = Address::generate(&f.e);
    let next = next_rule_id(&f);
    // The ids the renewal would take if ids simply counted up.
    let guesses: std::vec::Vec<Signed> = (next..next + 40).map(|id| pay(&f, id, &thief)).collect();
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert!(f.owner_rule() >= next + 40, "rule {}", f.owner_rule());
    assert!(f.owner_rule() <= next + MAX_RULE_ID_SKIP);
    assert_all_refused(&f, &guesses, "guessed ids");
    assert_eq!(f.balance(&thief), 0);
}

/// The documented limit, and the way out of it: whoever froze the vault last can
/// read how far the ids will skip.
#[test]
fn an_owner_who_freezes_again_voids_entries_signed_after_the_thiefs_freeze() {
    for freeze_again in [false, true] {
        let f = demo();
        let thief = Address::generate(&f.e);
        assert_eq!(f.owner_run("set_frozen", (true,).into_val(&f.e)), Ok(()));
        let skip: u32 = f.e.as_contract(&f.vault, || {
            f.e.storage()
                .instance()
                .get(&crate::keys::DataKey::RuleIdSkip)
                .unwrap()
        });
        let ahead = pay(&f, next_rule_id(&f) + skip, &thief);
        if freeze_again {
            assert_eq!(f.panic_with_code(), Ok(()));
        }
        assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
        let want = if freeze_again { REFUSED } else { Ok(()) };
        assert_eq!(f.submit(&ahead), want, "froze again: {freeze_again}");
    }
}

/// Skipping must never use up the ids that unfreezing and recovery need.
#[test]
fn near_the_end_of_the_id_space_nothing_is_skipped_and_nothing_locks() {
    let at = |f: &Fixture, id: u32| {
        f.e.as_contract(&f.vault, || {
            f.e.storage()
                .instance()
                .set(&SmartAccountStorageKey::NextId, &id);
        });
    };
    let high = LAST_SKIPPING_RULE_ID + 1;
    let victim = TestKey::new(VICTIM);

    let f = demo();
    at(&f, high);
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert_eq!(f.owner_rule(), high);
    assert!(f.owner_send(USDC));

    let f = demo();
    at(&f, high);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    assert_eq!(f.veto(), Ok(()));
    assert_eq!(f.owner_rule(), high);

    let f = demo();
    at(&f, high);
    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
    assert_eq!(f.veto_cosigned(&f.recovery), Ok(()));
    assert_eq!(f.owner_rule(), high);

    let f = demo();
    at(&f, high);
    assert_eq!(f.recover_with_key(&victim), Ok(()));
    f.advance(12);
    f.client().finalize_recovery();
    assert!(f.send(f.owner_rule(), &victim, USDC));
    assert_eq!(f.panic_with_code(), Ok(()));
}

#[test]
fn rule_ids_are_never_reused() {
    let f = demo();
    let mut highest = *f
        .client()
        .get_rules()
        .keys()
        .iter()
        .collect::<std::vec::Vec<_>>()
        .iter()
        .max()
        .unwrap();
    for _ in 0..5 {
        let before = f.client().get_rules();
        assert_eq!(f.panic_with_code(), Ok(()));
        assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
        let added = f.rule_ids_since(&before);
        // The owner rule and one unfreeze rule per factor, all new.
        assert_eq!(added.len(), 5);
        assert!(added.iter().all(|id| *id > highest), "{added:?}");
        highest = added.into_iter().max().unwrap();
    }
    // Unfreezing an open vault renews nothing.
    let rules = f.client().get_rules();
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert_eq!(f.client().get_rules(), rules);
    assert_eq!(f.config().freeze_keys, vec![&f.e, f.freeze.key(&f.e)]);
}
