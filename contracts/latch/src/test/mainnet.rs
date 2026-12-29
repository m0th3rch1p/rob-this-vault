//! The latch on the exact programs that smart wallets run on mainnet. The bytes are
//! fetched by their hash (`npx tsx scripts/programs.ts`) and are not part of this
//! repository, so these tests are ignored until they are there.
extern crate std;

use super::*;

/// A whole story on one program: before, after, the wait, the freeze, the new key.
fn story(hash: &str, library: u32) {
    let path = std::format!(
        "{}/../../.cache/programs/{}.wasm",
        env!("CARGO_MANIFEST_DIR"),
        &hash[..8]
    );
    let wasm = std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run `npx tsx scripts/programs.ts` first: {path}"));
    let s = Scene::running(Some(&wasm), library);
    let e = &s.e;
    let digest = e.crypto().sha256(&Bytes::from_slice(e, &wasm)).to_array();
    assert_eq!(
        digest
            .iter()
            .map(|b| std::format!("{b:02x}"))
            .collect::<std::string::String>(),
        hash
    );

    // One key sends anything. The owner signs once. The same key sends $15 a day.
    assert_eq!(s.pay(20), OK);
    assert_eq!(s.attach(0, &s.settings()), OK);
    assert_eq!(s.pay(80), no(LatchError::MustWait));
    assert_eq!(s.pay(10), OK);
    assert_eq!(s.pay(6), no(LatchError::MustWait));
    assert_eq!(s.execute(&s.token, "transfer", s.payment(5).args), OK);
    assert_eq!(
        s.execute(&s.token, "transfer", s.payment(1).args),
        no(LatchError::MustWait)
    );

    // Nothing else goes at once either.
    let me = s.signer(&key(66));
    let none = Map::<Address, Val>::new(e);
    let tries: List<(&Address, &str, Vec<Val>)> = std::vec![
        (
            &s.wallet,
            "remove_policy",
            if library == 5 {
                (0u32, s.latch.clone()).into_val(e)
            } else {
                (0u32, 0u32).into_val(e)
            }
        ),
        (&s.wallet, "remove_context_rule", (0u32,).into_val(e)),
        (&s.wallet, "add_signer", (0u32, me.clone()).into_val(e)),
        (
            &s.wallet,
            "add_context_rule",
            (
                ContextRuleType::Default,
                String::from_str(e, "mine"),
                None::<u32>,
                vec![e, me],
                none
            )
                .into_val(e)
        ),
        (
            &s.wallet,
            "upgrade",
            (BytesN::from_array(e, &digest), s.thief.clone()).into_val(e)
        ),
        (
            &s.token,
            "approve",
            (s.wallet.clone(), s.thief.clone(), 80 * USD, 100_000u32).into_val(e)
        ),
    ];
    for (contract, name, args) in &tries {
        assert_eq!(
            s.act(0, &[&s.owner], contract, name, args.clone()),
            no(LatchError::MustWait),
            "{name}"
        );
    }

    // Announced, it goes after the wait.
    assert_eq!(s.announce(&s.payment(30)), OK);
    s.pass(DELAY);
    assert_eq!(s.pay(30), OK);
    assert_eq!(s.pay(30), no(LatchError::MustWait));

    // The phone is gone: the paper code stops it, two helpers give the wallet a new key.
    assert_eq!(s.announce(&s.payment(35)), OK);
    assert!(s.freeze(&s.paper));
    assert_eq!(s.pay(1), no(LatchError::Frozen));
    let new = key(9);
    let plan = s.plan(&new);
    for helper in &s.helpers[1..] {
        assert_eq!(s.vote(helper, &s.rescue(&plan)), OK);
    }
    assert!(!s.unsigned(&plan[0]));
    s.pass(2 * DELAY);
    assert!(s.unsigned(&plan[0]) && s.unsigned(&plan[1]));
    assert!(s.pay(1).is_err());
    assert_eq!(s.pay_with(&new, &s.token, 5 * USD), OK);
    assert_eq!((s.balance(&s.wallet), s.balance(&s.thief)), (30, 70));

    // And whoever owns it can take the latch off again.
    let off = s.call(&s.wallet, "remove_policy", tries[0].2.clone());
    let s = Scene { owner: new, ..s };
    assert_eq!(s.announce(&off), OK);
    s.pass(DELAY);
    assert_eq!(
        s.act(0, &[&s.owner], &s.wallet, "remove_policy", off.args),
        OK
    );
    assert_eq!(s.pay(30), OK);
}

#[test]
#[ignore = "needs the programs: npx tsx scripts/programs.ts"]
fn program_c514d35e() {
    story(
        "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
        8,
    );
}

#[test]
#[ignore = "needs the programs: npx tsx scripts/programs.ts"]
fn program_1b5f4534() {
    story(
        "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a",
        7,
    );
}

#[test]
#[ignore = "needs the programs: npx tsx scripts/programs.ts"]
fn program_3e51f5b2() {
    story(
        "3e51f5b222dec74650f0b33367acb42a41ce497f72639230463070e666abba2c",
        7,
    );
}

#[test]
#[ignore = "needs the programs: npx tsx scripts/programs.ts"]
fn program_91a2cd56() {
    story(
        "91a2cd56ba1a75d78eeb8ddc5d1841c5d439b7726a140bc84c850f73396298a9",
        7,
    );
}

/// The oldest of them, built with OpenZeppelin 0.5.
#[test]
#[ignore = "needs the programs: npx tsx scripts/programs.ts"]
fn program_f340242d() {
    story(
        "f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783",
        5,
    );
}
