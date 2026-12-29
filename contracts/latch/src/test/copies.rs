//! The latch on copies of the smart wallets that exist on mainnet, each at its own
//! address with its own program, rules and history, next to the real USDC contract.
//! `npx tsx scripts/copies.ts` asks the network for what the copies need and runs this.
//!
//! Two things in a copy are ours. The wallet's own functions put our key in the place
//! of the owner's, because we cannot sign with theirs, and it gets $100.
extern crate std;

use std::{
    any::Any,
    cell::RefCell,
    collections::{BTreeSet, HashMap},
    panic::{catch_unwind, set_hook, take_hook, AssertUnwindSafe},
    path::PathBuf,
    rc::Rc,
    string::String as Text,
};

use soroban_sdk::{
    testutils::{EnvTestConfig, HostError, SnapshotSource, SnapshotSourceInput},
    xdr::{LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, ReadXdr},
};

use super::{mainnet::story, *};

type Entry = (Rc<LedgerEntry>, Option<u32>);

std::thread_local! {
    /// Where the last story stopped.
    static PLACE: RefCell<Text> = RefCell::default();
}

/// What mainnet says about each part of the ledger that was asked for so far.
struct Mainnet {
    sequence: u32,
    timestamp: u64,
    known: HashMap<Text, Option<Entry>>,
    /// Not known yet. The script asks the network and runs this again.
    unknown: RefCell<BTreeSet<Text>>,
    misses: Cell<u32>,
}

impl SnapshotSource for Mainnet {
    fn get(&self, key: &Rc<LedgerKey>) -> Result<Option<Entry>, HostError> {
        // The number of a signature is new every time.
        if let LedgerKey::ContractData(data) = &**key {
            if matches!(data.key, ScVal::LedgerKeyNonce(_)) {
                return Ok(None);
            }
        }
        let name = key.to_xdr_base64(Limits::none()).unwrap();
        let entry = self.known.get(&name).cloned();
        if entry.is_none() {
            self.unknown.borrow_mut().insert(name);
            self.misses.set(self.misses.get() + 1);
        }
        Ok(entry.flatten())
    }
}

fn file(name: &str) -> PathBuf {
    std::format!("{}/../../.cache/copies/{name}", env!("CARGO_MANIFEST_DIR")).into()
}

fn read() -> Mainnet {
    let text = std::fs::read_to_string(file("ledger.txt")).expect("npx tsx scripts/copies.ts");
    let mut lines = text.lines().map(|l| l.split(' ').collect::<List<_>>());
    let now = lines.next().unwrap();
    let known = lines.map(|l| {
        let entry = (l[1] != "-").then(|| {
            let entry = LedgerEntry {
                last_modified_ledger_seq: 0,
                data: LedgerEntryData::from_xdr_base64(l[1], Limits::none()).unwrap(),
                ext: LedgerEntryExt::V0,
            };
            (Rc::new(entry), l[2].parse().ok())
        });
        (l[0].into(), entry)
    });
    Mainnet {
        sequence: now[0].parse().unwrap(),
        timestamp: now[1].parse().unwrap(),
        known: known.collect(),
        unknown: RefCell::default(),
        misses: Cell::new(0),
    }
}

/// The wallet as it is on mainnet, with our key and $100.
fn copy(mainnet: &Rc<Mainnet>, wallet: &str, library: u32) -> Scene {
    let base = Env::default();
    let passphrase = "Public Global Stellar Network ; September 2015";
    let mut info = base.ledger().get();
    info.sequence_number = mainnet.sequence;
    info.timestamp = mainnet.timestamp;
    info.network_id = base
        .crypto()
        .sha256(&Bytes::from_slice(&base, passphrase.as_bytes()))
        .to_array();
    let mut e = Env::from_ledger_snapshot(SnapshotSourceInput {
        source: mainnet.clone(),
        ledger_info: Some(info),
        snapshot: None,
    });
    e.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let usdc = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
    let address = || Address::generate(&e);
    let mut s = Scene {
        thief: address(),
        helpers: [address(), address(), address()],
        latch: e.register(LatchContract, ()),
        wallet: Address::from_str(&e, wallet),
        p256: e.register(p256_verifier::P256Verifier, ()),
        token: Address::from_str(&e, usdc),
        owner: key(1),
        paper: key(6),
        alarm: key(7),
        nonce: Cell::new(1),
        library,
        rules: List::new(),
        others: List::new(),
        way_out: Cell::new(0),
        e: e.clone(),
    };
    e.mock_all_auths();
    // Some accounts announce their rules in the same way and yet work differently.
    for name in ["add_policy", "add_signer", "execute"] {
        let (name, none) = (Symbol::new(&e, name), Vec::new(&e));
        let ask = || e.invoke_contract::<Val>(&s.wallet, &name, none);
        let said = catch_unwind(AssertUnwindSafe(ask)).map_or_else(message, |_| Text::new());
        assert!(
            !said.contains("non-existent contract function"),
            "no {name:?}"
        );
    }
    let keys = |rule: u32| field::<Vec<Signer>>(&e, &s.rule(rule), "signers");
    let all = rules(&s);
    let phone = keys(all[0]);
    assert_eq!(phone.len(), 1);
    let phone = phone.get_unchecked(0);
    let (mine, others) = all.iter().partition(|rule| keys(**rule).contains(&phone));
    let swap = |rule: u32| (rule, swap_key(&s, rule, &phone));
    let mine = List::into_iter(mine).map(swap).collect();
    (s.rules, s.others) = (mine, others);
    s.way_out.set(s.main());
    let money = TokenClient::new(&e, &s.token);
    money.transfer(&s.wallet, address(), &money.balance(&s.wallet));
    StellarAssetClient::new(&e, &s.token).mint(&s.wallet, &(100 * USD));
    e.set_auths(&[]);
    s
}

/// The numbers of the wallet's rules. The first is the one with full control.
fn rules(s: &Scene) -> List<u32> {
    let e = &s.e;
    let ask = |name: &str, args: Vec<Val>| {
        let name = Symbol::new(e, name);
        e.try_invoke_contract::<Val, soroban_sdk::Error>(&s.wallet, &name, args)
            .ok()
            .map(|value| value.unwrap())
    };
    let count = ask("get_context_rules_count", Vec::new(e)).unwrap();
    let count = u32::try_from_val(e, &count).unwrap() as usize;
    // A rule that was removed leaves a gap.
    let found: List<u32> = (0..40)
        .filter(|id: &u32| ask("get_context_rule", (*id,).into_val(e)).is_some())
        .take(count)
        .collect();
    let kind: ContextRuleType = field(e, &s.rule(found[0]), "context_type");
    assert_eq!((found.len(), kind), (count, ContextRuleType::Default));
    found
}

/// Puts our key in the place of the owner's in this rule. Its number there.
fn swap_key(s: &Scene, rule: u32, old: &Signer) -> u32 {
    let e = &s.e;
    let run = |name: &str, args: Vec<Val>| -> Val {
        e.invoke_contract(&s.wallet, &Symbol::new(e, name), args)
    };
    let new = s.signer(&s.owner);
    run("add_signer", (rule, new.clone()).into_val(e));
    if s.library == 5 {
        run("remove_signer", (rule, old).into_val(e));
        return 0;
    }
    let now = s.rule(rule);
    let signers: Vec<Signer> = field(e, &now, "signers");
    let ids: Vec<u32> = field(e, &now, "signer_ids");
    let number = |key: &Signer| ids.get(signers.first_index_of(key).unwrap()).unwrap();
    run("remove_signer", (rule, number(old)).into_val(e));
    number(&new)
}

/// What became of the $100: without the latch, and through the whole story with it.
fn robbed(mainnet: &Rc<Mainnet>, wallet: &str, library: u32) {
    let s = copy(mainnet, wallet, library);
    assert_eq!(s.pay(100), OK);
    assert_eq!((s.balance(&s.wallet), s.balance(&s.thief)), (0, 100));
    story(copy(mainnet, wallet, library));
}

/// "ok", what went wrong, or "again" when the copy lacks something the network may have.
fn outcome(mainnet: &Rc<Mainnet>, wallet: &str, library: u32) -> Text {
    mainnet.misses.set(0);
    let run = || robbed(mainnet, wallet, library);
    let went = catch_unwind(AssertUnwindSafe(run));
    if mainnet.misses.get() > 0 {
        return "again".into();
    }
    went.err().map_or("ok".into(), |why| {
        let said = message(why).replace('\n', " ");
        std::format!("at {}: {said}", PLACE.with(RefCell::take))
    })
}

fn message(panic: std::boxed::Box<dyn Any + Send>) -> Text {
    let text = panic.downcast_ref::<Text>().cloned();
    text.or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string()))
        .unwrap_or_default()
}

#[test]
#[ignore = "needs a copy of the network's data: npx tsx scripts/copies.ts"]
fn copies_of_real_wallets() {
    let wallets = std::fs::read_to_string(file("wallets.txt")).unwrap();
    let wallets: List<(&str, u32)> = wallets
        .lines()
        .map(|l| l.split_once(' ').unwrap())
        .map(|(address, library)| (address, library.parse().unwrap()))
        .collect();
    // Each failure is written down below; the panics themselves would fill the screen.
    let print = take_hook();
    set_hook(std::boxed::Box::new(|panic| {
        let place = panic.location().map(|l| l.to_string()).unwrap_or_default();
        PLACE.with(|p| p.replace(place));
    }));
    let run = |part: &[(&str, u32)]| {
        let mainnet = Rc::new(read());
        let mut results = List::new();
        for (wallet, library) in part {
            results.push(std::format!(
                "{wallet} {library} {}",
                outcome(&mainnet, wallet, *library)
            ));
        }
        (results, mainnet.unknown.take())
    };
    let (results, unknown): (List<_>, List<_>) = std::thread::scope(|scope| {
        let parts: List<_> = wallets
            .chunks(wallets.len().div_ceil(4))
            .map(|part| scope.spawn(move || run(part)))
            .collect();
        parts.into_iter().map(|p| p.join().unwrap()).unzip()
    });
    set_hook(print);
    let unknown: BTreeSet<Text> = unknown.into_iter().flatten().collect();
    std::fs::write(file("results.txt"), results.concat().join("\n")).unwrap();
    std::fs::write(
        file("unknown.txt"),
        unknown.into_iter().collect::<List<_>>().join("\n"),
    )
    .unwrap();
}
