//! The latch on the exact programs that smart wallets run on mainnet. The bytes are
//! fetched by their hash (`node scripts/programs.mjs`) and are not part of this
//! repository, so these tests are ignored until they are there.
extern crate std;

use super::*;

fn program(hash: &str, library: u32) {
    let path = std::format!(
        "{}/../../.cache/programs/{}.wasm",
        env!("CARGO_MANIFEST_DIR"),
        &hash[..8]
    );
    let wasm = std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run `node scripts/programs.mjs` first: {path}"));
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
    story(s);
}

/// The whole story of one wallet with $100: before, after, the wait, the freeze, the new key.
pub fn story(s: Scene) {
    let e = &s.e;
    // One key sends anything. The owner signs once. The same key sends $15 a day.
    assert_eq!(s.pay(20), OK);
    s.protect();
    for (rule, _) in &s.rules {
        let said = s.act(*rule, &[&s.owner], &s.token, "transfer", s.payment(80).args);
        assert_eq!(said, no(LatchError::MustWait));
    }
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
    let off = s.off();
    let program = BytesN::from_array(e, &[7; 32]);
    let tries: List<(&Address, &str, Vec<Val>)> = std::vec![
        (&s.wallet, "remove_policy", off.args.clone()),
        (&s.wallet, "remove_context_rule", (s.main(),).into_val(e)),
        (&s.wallet, "add_signer", (s.main(), me.clone()).into_val(e)),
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
        (&s.wallet, "upgrade", (program, s.thief.clone()).into_val(e)),
        (
            &s.token,
            "approve",
            (s.wallet.clone(), s.thief.clone(), 80 * USD, 100_000u32).into_val(e)
        ),
    ];
    for (contract, name, args) in &tries {
        assert_eq!(
            s.act(s.main(), &[&s.owner], contract, name, args.clone()),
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
    for part in s.plan(&new).chunks(MAX_RESCUE_CALLS as usize) {
        assert!(s.freeze(&s.paper));
        for helper in &s.helpers[1..] {
            assert_eq!(s.vote(helper, &s.rescue(part)), OK);
        }
        assert!(!s.unsigned(&part[0]));
        s.pass(2 * DELAY);
        assert!(part.iter().all(|call| s.unsigned(call)));
    }
    assert!(s.pay(1).is_err());
    assert_eq!(s.pay_with(&new, &s.token, 5 * USD), OK);
    assert_eq!((s.balance(&s.wallet), s.balance(&s.thief)), (30, 70));

    // And whoever owns it can take the latch off again.
    let s = Scene { owner: new, ..s };
    assert_eq!(s.announce(&off), OK);
    s.pass(DELAY);
    assert_eq!(
        s.act(s.main(), &[&s.owner], &s.wallet, "remove_policy", off.args),
        OK
    );
    assert_eq!(s.pay(30), OK);
}

#[test]
#[ignore = "needs the programs: node scripts/programs.mjs"]
fn program_c514d35e() {
    program(
        "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
        8,
    );
}

#[test]
#[ignore = "needs the programs: node scripts/programs.mjs"]
fn program_1b5f4534() {
    program(
        "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a",
        7,
    );
}

#[test]
#[ignore = "needs the programs: node scripts/programs.mjs"]
fn program_3e51f5b2() {
    program(
        "3e51f5b222dec74650f0b33367acb42a41ce497f72639230463070e666abba2c",
        7,
    );
}

#[test]
#[ignore = "needs the programs: node scripts/programs.mjs"]
fn program_91a2cd56() {
    program(
        "91a2cd56ba1a75d78eeb8ddc5d1841c5d439b7726a140bc84c850f73396298a9",
        7,
    );
}

/// The oldest of them, built with OpenZeppelin 0.5.
#[test]
#[ignore = "needs the programs: node scripts/programs.mjs"]
fn program_f340242d() {
    program(
        "f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783",
        5,
    );
}
