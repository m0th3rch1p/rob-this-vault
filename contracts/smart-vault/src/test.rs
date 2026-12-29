//! Signatures, the owner's instant payments, session keys, the oracle and costs.
extern crate std;

use p256::ecdsa::{signature::Signer as _, Signature};
use soroban_sdk::{
    auth::Context,
    testutils::{storage::Instance as _, Address as _, Events as _, Ledger as _},
    vec, Address, Bytes, BytesN, Event as _, IntoVal, Val, Vec,
};

use crate::{test_utils::*, *};

const OZ_UNVALIDATED_CONTEXT: u32 = 3002;
const OZ_UNAUTHORIZED_SIGNER: u32 = 3016;
const OZ_IDS_MISMATCH: u32 = 3014;

/// A vault with a short delay, so that a session is quick to add.
fn quick() -> Setup {
    Setup {
        transfer_delay: MIN_DELAY_LEDGERS,
        ..Setup::full()
    }
}

/// A funded vault with one live session and a fresh price.
fn with_session() -> (Fixture, u32) {
    let f = quick().build();
    let rule = f.add_session(&f.grant());
    f.set_price(PEG, f.e.ledger().timestamp());
    (f, rule)
}

#[test]
fn owner_and_session_spend_within_their_caps_and_a_depeg_stops_only_the_session() {
    let (f, rule) = with_session();

    // A valid low-S owner payment, end to end through the real token.
    assert!(f.owner_send(10 * USDC));
    assert_eq!(f.balance(&f.dest), 10 * USDC);

    // A bounded session payment.
    assert!(f.send(rule, &f.session, 5 * USDC));
    assert_eq!(f.balance(&f.dest), 15 * USDC);

    // Over the per-transaction cap.
    assert_eq!(
        f.check(
            &[rule],
            &[&f.session],
            &[f.transfer(&f.dest, 10 * USDC + 1)]
        ),
        err(VaultError::PerTxCapExceeded)
    );
    assert!(!f.send(rule, &f.session, 10 * USDC + 1));

    // A 0.97 depeg: the session is blocked, the owner is not.
    f.set_price(PEG * 97 / 100, f.e.ledger().timestamp());
    assert_eq!(
        f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, USDC)]),
        err(VaultError::OracleCircuitBreakerTripped)
    );
    assert!(!f.send(rule, &f.session, USDC));
    assert!(f.owner_send(5 * USDC));
    assert_eq!(f.balance(&f.vault), FUNDS - 20 * USDC);
}

#[test]
fn high_s_signature_is_rejected() {
    let f = Fixture::bare();
    let hash = BytesN::from_array(&f.e, &[9; 32]);
    let rule = f.owner_rule();
    let contexts = [f.transfer(&f.dest, USDC)];
    let mut payload = f.payload(&[rule], &[&f.owner], &hash);
    assert_eq!(f.check_raw(&hash, payload.clone(), &contexts), Ok(()));

    // Same signature with s replaced by n - s: mathematically valid ECDSA.
    let signer = f.signer(&f.owner);
    let mut raw = [0u8; 64];
    payload
        .signers
        .get_unchecked(signer.clone())
        .copy_into_slice(&mut raw);
    let low = Signature::from_slice(&raw).unwrap();
    let (r, s) = low.split_scalars();
    let high = Signature::from_scalars(r.to_bytes(), (-*s).to_bytes()).unwrap();
    assert!(high.normalize_s().is_some(), "must really be high-S");
    let high_bytes: [u8; 64] = high.to_bytes().into();
    payload
        .signers
        .set(signer, Bytes::from_array(&f.e, &high_bytes));
    assert!(f.check_raw(&hash, payload, &contexts).is_err());
}

#[test]
fn bad_signatures_and_payload_shapes_are_rejected() {
    let f = Fixture::bare();
    let rule = f.owner_rule();
    let contexts = [f.transfer(&f.dest, USDC)];
    let stranger = TestKey::new(40);

    assert_eq!(
        f.check(&[rule], &[], &contexts),
        Err(OZ_UNVALIDATED_CONTEXT)
    );
    assert_eq!(
        f.check(&[rule], &[&stranger], &contexts),
        Err(OZ_UNVALIDATED_CONTEXT)
    );
    assert_eq!(
        f.check(&[rule], &[&f.owner, &stranger], &contexts),
        Err(OZ_UNAUTHORIZED_SIGNER)
    );
    assert_eq!(f.check(&[], &[&f.owner], &contexts), Err(OZ_IDS_MISMATCH));
    assert!(f.check(&[99], &[&f.owner], &contexts).is_err());

    // A signature over another payload hash.
    let signed = BytesN::from_array(&f.e, &[1; 32]);
    let other = BytesN::from_array(&f.e, &[2; 32]);
    let payload = f.payload(&[rule], &[&f.owner], &signed);
    assert!(f.check_raw(&other, payload, &contexts).is_err());

    // The stranger's signature under the owner's signer entry.
    let mut payload = f.payload(&[rule], &[&f.owner], &signed);
    let digest = [3u8; 32];
    let forged: Signature = stranger.secret.sign(&digest);
    let forged: [u8; 64] = forged.normalize_s().unwrap_or(forged).to_bytes().into();
    payload
        .signers
        .set(f.signer(&f.owner), Bytes::from_array(&f.e, &forged));
    assert!(f.check_raw(&signed, payload, &contexts).is_err());
}

#[test]
fn expired_signature_and_replayed_nonce_are_rejected() {
    let f = Fixture::bare();
    let args: Vec<Val> = (f.vault.clone(), f.dest.clone(), USDC).into_val(&f.e);
    let token = soroban_sdk::token::TokenClient::new(&f.e, &f.token);
    let sign = |nonce| {
        f.sign_call(
            &[f.owner_rule()],
            &[&f.owner],
            &f.token,
            "transfer",
            args.clone(),
            nonce,
            f.now() + 10,
        );
    };

    sign(1_000);
    f.advance(11);
    assert!(token.try_transfer(&f.vault, &f.dest, &USDC).is_err());

    sign(1_001);
    assert!(token.try_transfer(&f.vault, &f.dest, &USDC).is_ok());
    sign(1_001);
    assert!(
        token.try_transfer(&f.vault, &f.dest, &USDC).is_err(),
        "nonce replay"
    );
    assert_eq!(f.balance(&f.dest), USDC);
}

#[test]
fn passkey_owner_signs_with_webauthn() {
    let f = Setup {
        owner: TestKey::passkey(11),
        ..Setup::bare()
    }
    .build();
    assert!(f.owner_send(USDC));
    assert_eq!(f.queue_transfer(&f.dest, USDC), Ok(0));

    let hash = BytesN::from_array(&f.e, &[9; 32]);
    let payload = f.payload(&[f.owner_rule()], &[&f.owner], &hash);
    assert!(f
        .check_raw(
            &BytesN::from_array(&f.e, &[8; 32]),
            payload,
            &[f.transfer(&f.dest, USDC)]
        )
        .is_err());
}

#[test]
fn session_may_only_transfer_its_token() {
    let (f, rule) = with_session();
    let vault: Val = f.vault.to_val();
    let dest: Val = f.dest.to_val();
    let amount: Val = USDC.into_val(&f.e);
    let expiry: Val = (START_LEDGER + 10).into_val(&f.e);
    let e = &f.e;

    let attempts = [
        f.ctx(&f.token, "approve", vec![e, vault, dest, amount, expiry]),
        f.ctx(
            &f.token,
            "transfer_from",
            vec![e, vault, vault, dest, amount],
        ),
        f.ctx(&f.token, "burn", vec![e, vault, amount]),
        f.ctx(&f.token, "burn_from", vec![e, vault, vault, amount]),
        // `from` is not this vault.
        f.ctx(&f.token, "transfer", vec![e, dest, dest, amount]),
        f.ctx(&f.token, "transfer", vec![e, vault, dest, amount, amount]),
    ];
    for context in attempts {
        assert_eq!(
            f.check(&[rule], &[&f.session], &[context]),
            err(VaultError::SessionContextNotAllowed)
        );
    }

    // Anything outside the token contract fails OpenZeppelin's rule type match.
    let other_token = Address::generate(&f.e);
    let elsewhere = [
        f.ctx(&other_token, "transfer", vec![e, vault, dest, amount]),
        f.own("set_frozen", (false,).into_val(e)),
        f.own("queue_change", Vec::new(e)),
        f.own("queue_transfer", Vec::new(e)),
    ];
    for context in elsewhere {
        assert_eq!(
            f.check(&[rule], &[&f.session], &[context]),
            Err(OZ_UNVALIDATED_CONTEXT)
        );
    }

    // Nor can the session key borrow the owner's rule.
    assert!(f
        .check(
            &[f.owner_rule()],
            &[&f.session],
            &[f.transfer(&f.dest, USDC)]
        )
        .is_err());

    assert_eq!(
        f.check(
            &[rule],
            &[&f.session],
            &[f.transfer(&Address::generate(&f.e), USDC)]
        ),
        err(VaultError::DestinationNotAllowed)
    );
    for bad in [0, -1, i128::MIN] {
        assert_eq!(
            f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, bad)]),
            err(VaultError::InvalidAmount)
        );
    }
    assert!(f
        .check(&[rule], &[&f.session], &[f.transfer(&f.dest, i128::MAX)])
        .is_err());
}

#[test]
fn session_daily_cap_counts_every_context_and_rolls_over_24_hours() {
    let (f, rule) = with_session(); // 10 per tx, 25 per day
    let ten = f.transfer(&f.dest, 10 * USDC);
    let session = [&f.session];

    // Three contexts in one authorization: 30 > 25.
    assert_eq!(
        f.check(
            &[rule, rule, rule],
            &session,
            &[ten.clone(), ten.clone(), ten.clone()]
        ),
        err(VaultError::DailyCapExceeded)
    );
    // The failed attempt recorded nothing.
    assert_eq!(
        f.check(&[rule, rule], &session, &[ten.clone(), ten.clone()]),
        Ok(())
    );
    assert_eq!(
        f.check(&[rule], &session, &[f.transfer(&f.dest, 5 * USDC + 1)]),
        err(VaultError::DailyCapExceeded)
    );
    assert_eq!(
        f.check(&[rule], &session, &[f.transfer(&f.dest, 5 * USDC)]),
        Ok(())
    );

    f.e.ledger()
        .with_mut(|l| l.timestamp += SPEND_WINDOW_SECS - 1);
    f.set_price(PEG, f.e.ledger().timestamp());
    assert_eq!(
        f.check(&[rule], &session, &[f.transfer(&f.dest, 1)]),
        err(VaultError::DailyCapExceeded)
    );
    f.e.ledger().with_mut(|l| l.timestamp += 1);
    assert_eq!(f.check(&[rule], &session, &[ten]), Ok(()));
}

#[test]
fn spend_history_is_bounded() {
    let (f, rule) = with_session();
    for _ in 0..MAX_SPENDS_PER_WINDOW {
        assert_eq!(
            f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, 1)]),
            Ok(())
        );
    }
    assert_eq!(
        f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, 1)]),
        err(VaultError::SpendHistoryFull)
    );
    // The owner's window is separate and bounded the same way.
    for _ in 0..MAX_SPENDS_PER_WINDOW {
        assert_eq!(f.owner_check(1), Ok(()));
    }
    assert_eq!(f.owner_check(1), err(VaultError::SpendHistoryFull));
}

#[test]
fn session_expires_after_its_last_ledger() {
    let f = quick().build();
    let mut grant = f.grant();
    grant.expires_at_ledger = START_LEDGER + 50;
    let rule = f.add_session(&grant);
    let contexts = [f.transfer(&f.dest, USDC)];

    f.e.ledger()
        .with_mut(|l| l.sequence_number = START_LEDGER + 50);
    assert_eq!(f.check(&[rule], &[&f.session], &contexts), Ok(()));
    f.e.ledger()
        .with_mut(|l| l.sequence_number = START_LEDGER + 51);
    assert_eq!(
        f.check(&[rule], &[&f.session], &contexts),
        Err(OZ_UNVALIDATED_CONTEXT)
    );
}

#[test]
fn a_session_may_last_30_days_and_keeps_its_place_to_the_last_ledger() {
    let f = quick().build();
    let until = |ledger: u32, seed: u8| SessionGrant {
        key: TestKey::new(seed).key(&f.e),
        expires_at_ledger: ledger,
        ..f.grant()
    };
    let longest = until(f.now() + MAX_SESSION_LEDGERS, 60);
    assert!(f.queue_change(Change::AddSession(longest)).is_ok());

    // The second is added in the last ledger of the first.
    let delay = f.setup.transfer_delay;
    let first = f.add_session(&until(f.now() + 2 * delay, 61));
    f.add_session(&until(f.now() + 1_000, 62));
    let pays = || f.check(&[first], &[&TestKey::new(61)], &[f.transfer(&f.dest, 1)]);
    assert_eq!(pays(), Ok(()));
    assert!(f.client().get_sessions().contains_key(first));
    f.advance(1);
    assert!(pays().is_err());
}

#[test]
fn oracle_failures_block_sessions_and_never_the_owner() {
    let (f, rule) = with_session();
    let now = f.e.ledger().timestamp();
    let oracle = MockOracleClient::new(&f.e, &f.oracle);
    let spend = || f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, 1)]);
    let owner_can_exit = || {
        assert_eq!(f.owner_check(1), Ok(()));
    };
    let expect = |error: VaultError| {
        assert_eq!(spend(), err(error));
        owner_can_exit();
    };

    oracle.set(&None);
    expect(VaultError::OraclePriceMissing);

    f.set_price(PEG, now - 900);
    assert_eq!(spend(), Ok(()));
    f.set_price(PEG, now - 901);
    expect(VaultError::OraclePriceStale);
    f.set_price(PEG, now + 1);
    expect(VaultError::OraclePriceFromFuture);
    for price in [0, -PEG] {
        f.set_price(price, now);
        expect(VaultError::OraclePriceNotPositive);
    }

    let band = PEG * 150 / 10_000;
    for price in [PEG - band, PEG + band] {
        f.set_price(price, now);
        assert_eq!(spend(), Ok(()));
    }
    for price in [PEG - band - 1, PEG + band + 1] {
        f.set_price(price, now);
        expect(VaultError::OracleCircuitBreakerTripped);
    }
    f.set_price(i128::MAX, now);
    expect(VaultError::Overflow);

    f.set_price(PEG, now);
    oracle.set_decimals(&7);
    expect(VaultError::OracleDecimalsMismatch);
    oracle.set_decimals(&14);
    oracle.set_broken(&true);
    expect(VaultError::OracleUnavailable);

    // As many decimals as the peg can be worked out with, and no more.
    oracle.set_broken(&false);
    let mut config = f.config().oracle;
    config.decimals = 18;
    f.apply_change(Change::SetOracle(config.clone()));
    let now = f.e.ledger().timestamp();
    oracle.set_decimals(&18);
    f.set_price(10_i128.pow(18), now);
    assert_eq!(spend(), Ok(()));
    config.decimals = 19;
    f.apply_change(Change::SetOracle(config.clone()));
    let now = f.e.ledger().timestamp();
    oracle.set_decimals(&19);
    f.set_price(10_i128.pow(19), now);
    expect(VaultError::OracleDecimalsMismatch);

    // An address that is not an oracle at all.
    config.oracle = Address::generate(&f.e);
    f.apply_change(Change::SetOracle(config));
    expect(VaultError::OracleUnavailable);
}

#[test]
fn session_grants_are_validated_bounded_and_revocable() {
    let f = quick().build();
    let bad = |change: &dyn Fn(&mut SessionGrant)| {
        let mut grant = f.grant();
        change(&mut grant);
        f.queue_change(Change::AddSession(grant)).map(|_| ())
    };
    let invalid = err(VaultError::InvalidSessionGrant);
    assert_eq!(bad(&|g| g.max_per_tx = 0), invalid);
    assert_eq!(bad(&|g| g.max_per_tx = -1), invalid);
    assert_eq!(bad(&|g| g.daily_cap = g.max_per_tx - 1), invalid);
    assert_eq!(bad(&|g| g.expires_at_ledger = f.now()), invalid);
    assert_eq!(
        bad(&|g| g.expires_at_ledger = f.now() + MAX_SESSION_LEDGERS + 1),
        invalid
    );
    assert_eq!(bad(&|g| g.token = f.vault.clone()), invalid);
    assert_eq!(bad(&|g| g.destinations = Vec::new(&f.e)), invalid);
    assert_eq!(
        bad(&|g| g.destinations = vec![&f.e, f.vault.clone()]),
        invalid
    );
    // A session key may not double as any other key.
    for other in [&f.owner, &f.recovery, &f.guardians[0], &f.freeze] {
        assert_eq!(bad(&|g| g.key = other.key(&f.e)), err(VaultError::KeyInUse));
    }

    let mut ids = std::vec::Vec::new();
    for seed in 0..MAX_SESSIONS as u8 {
        let mut grant = f.grant();
        grant.key = TestKey::new(50 + seed).key(&f.e);
        ids.push(f.add_session(&grant));
    }
    assert_eq!(bad(&|_| {}), err(VaultError::SessionLimit));

    let revoke = |id: u32| f.owner_run("revoke_session", (id,).into_val(&f.e));
    assert_eq!(revoke(ids[0]), Ok(()));
    assert!(f
        .check(&[ids[0]], &[&TestKey::new(50)], &[f.transfer(&f.dest, 1)])
        .is_err());
    assert_eq!(revoke(ids[0]), err(VaultError::SessionNotFound));
    f.add_session(&f.grant());

    // Expired sessions free their slots.
    f.advance(100_001);
    let mut grant = f.grant();
    grant.expires_at_ledger = f.now() + 1_000;
    f.add_session(&grant);
    assert_eq!(f.client().get_sessions().len(), 1);
}

#[test]
fn state_outlives_long_idle_periods() {
    let f = Fixture::enrolled();
    assert_eq!(f.panic_with_code(), Ok(()));
    f.client().extend_ttl();
    let ttl =
        f.e.as_contract(&f.vault, || f.e.storage().instance().get_ttl());
    assert!(ttl >= 60 * 17_280, "instance ttl {ttl}");

    f.advance(ttl - 1);
    assert!(f.client().is_frozen());
    f.client().extend_ttl();
    assert_eq!(f.config().owner, f.owner.key(&f.e));
}

/// Anyone can pay to keep a vault from being archived: 90 days ahead, for everything a
/// signature needs. Paying again before a month of that is gone does nothing.
#[test]
fn keeping_a_vault_alive_covers_its_rules_and_signers_and_is_not_paid_twice() {
    use soroban_sdk::testutils::storage::Persistent as _;
    use stellar_accounts::smart_account::{get_context_rule, SmartAccountStorageKey as Stored};
    const DAY: u32 = 17_280;
    let (f, _) = with_session();
    let paid = || {
        let rules = f.client().get_rules().keys();
        f.e.as_contract(&f.vault, || {
            let stored = f.e.storage().persistent();
            let mut days = std::vec![f.e.storage().instance().get_ttl()];
            for id in rules.iter() {
                days.push(stored.get_ttl(&Stored::ContextRuleData(id)));
                for signer in get_context_rule(&f.e, id).signer_ids.iter() {
                    days.push(stored.get_ttl(&Stored::SignerData(signer)));
                }
            }
            days.sort_unstable();
            (days.len(), days[0], days[days.len() - 1])
        })
    };
    f.client().extend_ttl();
    let (entries, first, last) = paid();
    assert!(entries > 10, "the instance, {entries} rules and signers");
    assert_eq!((first, last), (90 * DAY, 90 * DAY));
    f.advance(29 * DAY);
    f.client().extend_ttl();
    assert_eq!(paid(), (entries, 61 * DAY, 61 * DAY));
    f.advance(2 * DAY);
    f.client().extend_ttl();
    assert_eq!(paid(), (entries, 90 * DAY, 90 * DAY));
}

#[test]
fn payments_and_the_queue_emit_events() {
    let (f, rule) = with_session();
    let emitted = |event: soroban_sdk::xdr::ContractEvent| {
        assert!(
            f.e.events().all().events().contains(&event),
            "missing {event:?}"
        );
    };
    let to = f.dest.clone();

    assert!(f
        .check(&[rule], &[&f.session], &[f.transfer(&to, 5)])
        .is_ok());
    emitted(
        SessionSpend {
            rule_id: rule,
            to: to.clone(),
            amount: 5,
        }
        .to_xdr(&f.e, &f.vault),
    );

    assert_eq!(f.owner_check(USDC), Ok(()));
    emitted(
        OwnerSpend {
            to: to.clone(),
            amount: USDC,
            remaining: CAP - USDC,
        }
        .to_xdr(&f.e, &f.vault),
    );

    let id = f.queue_transfer(&to, USDC).unwrap();
    emitted(
        TransferQueued {
            id,
            token: f.token.clone(),
            to: to.clone(),
            amount: USDC,
            executable_at_ledger: f.now() + MIN_DELAY_LEDGERS,
        }
        .to_xdr(&f.e, &f.vault),
    );
    assert_eq!(f.panic_with_code(), Ok(()));
    emitted(QueueWiped {}.to_xdr(&f.e, &f.vault));
}

/// Run by `scripts/verify.sh` after `stellar contract build`.
#[test]
#[ignore = "needs the built wasm files"]
fn wasm_limits() {
    const CPU_LIMIT: i64 = 40_000_000;
    const SIZE_LIMIT: usize = 128 * 1024;

    for name in ["smart_vault", "p256_verifier", "webauthn_verifier"] {
        std::println!("size {name}.wasm = {} bytes", wasm_file(name).len());
    }
    assert!(wasm_file("smart_vault").len() < SIZE_LIMIT);

    let measure =
        |label: &str, f: &Fixture, ids: &[u32], keys: &[&TestKey], contexts: &[Context]| {
            let hash = BytesN::from_array(&f.e, &[9; 32]);
            let payload = f.payload(ids, keys, &hash);
            assert_eq!(f.check_raw(&hash, payload, contexts), Ok(()), "{label}");
            let used = f.e.cost_estimate().resources();
            std::println!(
                "__check_auth {label}: {} instructions, {} bytes memory",
                used.instructions,
                used.mem_bytes
            );
            assert!(used.instructions < CPU_LIMIT, "{label}");
        };

    let wasm = |owner: TestKey| {
        Setup {
            owner,
            wasm: true,
            ..Setup::full()
        }
        .build()
    };

    for (label, owner) in [
        ("owner transfer", TestKey::new(1)),
        ("passkey owner transfer", TestKey::passkey(1)),
    ] {
        let f = wasm(owner);
        measure(
            label,
            &f,
            &[f.owner_rule()],
            &[&f.owner],
            &[f.transfer(&f.dest, 1)],
        );
    }

    // Worst case state: everything enrolled, both queues, all session slots and
    // both spend histories full.
    let f = wasm(TestKey::new(1));
    for seed in [20, 21] {
        f.apply_change(Change::AddFreezeKey(TestKey::new(seed).key(&f.e)));
    }
    let mut grant = f.grant();
    grant.expires_at_ledger = 500_000;
    for _ in 1..MAX_DESTINATIONS {
        grant.destinations.push_front(Address::generate(&f.e));
    }
    let mut rule = 0;
    for seed in 0..MAX_SESSIONS as u8 {
        let mut g = grant.clone();
        g.key = TestKey::new(50 + seed).key(&f.e);
        rule = f.add_session(&g);
    }
    f.set_price(PEG, f.e.ledger().timestamp());
    for _ in 0..MAX_QUEUED {
        f.queue_transfer(&f.dest, 1).unwrap();
        f.queue_change(Change::AddSession({
            let mut g = grant.clone();
            g.key = TestKey::new(90).key(&f.e);
            g
        }))
        .map(|_| ())
        .unwrap_err();
        f.queue_change(Change::SetOracle(f.config().oracle))
            .unwrap();
    }
    let session = TestKey::new(50 + MAX_SESSIONS as u8 - 1);
    for _ in 0..MAX_SPENDS_PER_WINDOW - 2 {
        assert_eq!(
            f.check(&[rule], &[&session], &[f.transfer(&f.dest, 1)]),
            Ok(())
        );
        assert_eq!(f.owner_check(1), Ok(()));
    }
    measure(
        "owner transfer, full state",
        &f,
        &[f.owner_rule()],
        &[&f.owner],
        &[f.transfer(&f.dest, 1)],
    );
    measure(
        "session spend, full state",
        &f,
        &[rule],
        &[&session],
        &[f.transfer(&f.dest, 1)],
    );
    measure(
        "guardian pair recovery, full state",
        &f,
        &[f.rule(Role::Guardians(0, 1))],
        &[&f.guardians[0], &f.guardians[1]],
        &[f.own(
            "initiate_recovery",
            (Initiator::Guardians(0, 1),).into_val(&f.e),
        )],
    );

    // What leaving a freeze costs, against the same call on an open vault, which
    // renews nothing. A separate vault with short delays: waiting out long ones
    // would let the test ledger archive the code, and count its restore.
    let f = Setup {
        wasm: true,
        transfer_delay: 120,
        recovery_delay: 12,
        ..Setup::full()
    }
    .build();
    f.add_session(&f.grant());
    f.queue_transfer(&f.dest, 1).unwrap();
    // The testnet minimum, so that rent for new rule entries is counted.
    f.e.ledger()
        .with_mut(|l| l.min_persistent_entry_ttl = 120_960);
    let args = |frozen: bool| (frozen,).into_val(&f.e);
    let unfreeze = |label: &str| {
        let run = f.run(
            f.unfreeze_rule(),
            &[&f.owner, &f.recovery],
            "set_frozen",
            args(false),
        );
        assert_eq!(run, Ok(()));
        let used = f.e.cost_estimate().resources();
        assert!(used.instructions < CPU_LIMIT * 2, "{label}");
        std::println!("{label}: {used:?}");
        std::println!("{label}: {:?}", f.e.cost_estimate().fee());
    };
    unfreeze("unfreeze, open vault");
    assert_eq!(f.panic_with_code(), Ok(()));
    std::println!("panic freeze: {:?}", f.e.cost_estimate().resources());
    std::println!("panic freeze: {:?}", f.e.cost_estimate().fee());
    unfreeze("unfreeze, frozen vault");

    assert_eq!(f.recover_with_key(&TestKey::new(40)), Ok(()));
    f.advance(f.setup.recovery_delay);
    f.client().finalize_recovery();
    std::println!("finalize recovery: {:?}", f.e.cost_estimate().resources());
    std::println!("finalize recovery: {:?}", f.e.cost_estimate().fee());
}
