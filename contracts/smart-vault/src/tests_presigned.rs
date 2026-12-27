//! Pre-signed theft: with the phone in hand for a few minutes, a thief signs
//! entries with the owner key that stay valid for weeks, to submit after the
//! owner has the vault back. Entering and leaving a freeze both have to void
//! them.
extern crate std;

use soroban_sdk::{testutils::Address as _, Address, IntoVal, Val, Vec};

use crate::{test_utils::*, *};

const VICTIM: u8 = 0x61;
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

/// The control: the entries are good signatures until a freeze is entered.
#[test]
fn old_entries_work_while_nothing_has_been_left() {
    let thief = |f: &Fixture| Address::generate(&f.e);
    for index in 0..5 {
        let f = demo();
        let entries = stash(&f, &thief(&f));
        assert_eq!(f.submit(&entries[index]), Ok(()), "entry {index}");
    }
}

/// The thief who keeps a veto for the day the owner recovers.
#[test]
fn a_veto_signed_before_a_recovery_is_refused_against_it() {
    let f = demo();
    let entries = stash(&f, &Address::generate(&f.e));
    assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
    assert_all_refused(&f, &entries, "signed before the recovery");
    assert!(f.client().is_frozen());
    assert_eq!(f.veto(), Ok(()), "a fresh veto");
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
    let finalize: Route = |f| {
        assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
        f.advance(12);
        f.client().finalize_recovery();
    };
    for (name, leave) in [
        ("unfreeze", unfreeze),
        ("solo veto", solo_veto),
        ("cosigned veto", cosigned_veto),
        ("finalize", finalize),
    ] {
        let mut f = demo();
        let thief = Address::generate(&f.e);
        let entries = stash(&f, &thief);
        let epoch = f.client().get_auth_epoch();
        leave(&f);
        assert!(!f.client().is_frozen(), "{name}");
        assert_ne!(f.client().get_auth_epoch(), epoch, "{name}");

        assert_all_refused(&f, &entries, name);
        assert_eq!(f.balance(&thief), 0);
        if name == "finalize" {
            f.owner = TestKey::new(VICTIM);
        }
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

/// The thief who still had the phone when the panic landed, and signed after it.
#[test]
fn entries_signed_while_frozen_die_with_the_unfreeze() {
    let f = demo();
    let thief = Address::generate(&f.e);
    assert_eq!(f.owner_run("set_frozen", (true,).into_val(&f.e)), Ok(()));
    let entries = stash(&f, &thief);
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert_all_refused(&f, &entries, "signed while frozen");
    assert_eq!(f.balance(&thief), 0);
    assert!(f.owner_send(USDC));
}

#[test]
fn the_epoch_changes_exactly_when_a_freeze_is_entered_or_left() {
    let f = demo();
    let mut epoch = f.client().get_auth_epoch();
    let mut changed = || {
        let now = f.client().get_auth_epoch();
        let changed = now != epoch;
        epoch = now;
        changed
    };
    assert_eq!(f.unfreeze_with(&f.recovery), Ok(()));
    assert!(!changed(), "unfreezing an open vault");
    assert_eq!(f.panic_with_code(), Ok(()));
    assert!(changed(), "panic");
    assert_eq!(f.panic_with_code(), Ok(()));
    assert_eq!(f.owner_run("set_frozen", (true,).into_val(&f.e)), Ok(()));
    assert!(!changed(), "a repeated panic");
    assert_eq!(f.recover_with_key(&TestKey::new(VICTIM)), Ok(()));
    assert!(!changed(), "a recovery starting during a panic");
    // Revokes the recovery key; the guardians remain.
    assert_eq!(f.veto_cosigned(&f.guardians[0]), Ok(()));
    assert!(changed(), "cosigned veto");

    let victim = TestKey::new(VICTIM + 1);
    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
    assert!(changed(), "a recovery starting on an open vault");
    assert_eq!(f.panic_with_code(), Ok(()));
    assert!(!changed(), "a panic during a recovery");
    assert_eq!(f.veto_cosigned(&f.guardians[2]), Ok(()));
    assert!(changed(), "cosigned veto after the panic");

    assert_eq!(f.panic_with_code(), Ok(()));
    assert!(changed(), "panic again");
    assert_eq!(f.unfreeze_with(&f.guardians[0]), Ok(()));
    assert!(changed(), "unfreeze");

    f.advance(240);
    assert_eq!(f.recover_with_guardians(0, 1, &victim), Ok(()));
    assert!(changed(), "a later recovery");
    assert_eq!(f.veto(), Ok(()));
    assert!(changed(), "solo veto");
}

/// A signature over the host's payload alone, without the epoch, is worthless.
#[test]
fn a_signature_that_ignores_the_epoch_is_refused() {
    use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload};
    let f = demo();
    let hash = soroban_sdk::BytesN::from_array(&f.e, &[9; 32]);
    let rule_ids = soroban_sdk::vec![&f.e, f.owner_rule()];
    let digest = AuthDigestPreimage {
        account: f.vault.clone(),
        signature_payload: hash.clone(),
        context_rule_ids: rule_ids.clone(),
    }
    .digest(&f.e)
    .to_array();
    let mut signers = soroban_sdk::Map::new(&f.e);
    signers.set(f.signer(&f.owner), f.owner.sig_data(&f.e, &digest));
    let payload = AuthPayload {
        signers,
        context_rule_ids: rule_ids,
    };
    assert!(f
        .check_raw(&hash, payload, &[f.transfer(&f.dest, USDC)])
        .is_err());
    assert_eq!(f.owner_check(USDC), Ok(()));
}
