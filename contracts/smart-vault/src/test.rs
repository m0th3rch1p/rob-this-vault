//! Owner, session key and oracle behaviour. Includes T-R9-71-004.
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

#[test]
fn t_r9_71_004_owner_spend_session_cap_and_depeg() {
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant());

    // (a) Valid low-S owner spend, end to end through the real token.
    assert!(f.send(f.owner_rule(), &f.owner, 100 * USDC, 1));
    assert_eq!(f.balance(&f.dest), 100 * USDC);

    // Bounded session spend succeeds.
    assert!(f.send(rule, &f.session, 5 * USDC, 2));
    assert_eq!(f.balance(&f.dest), 105 * USDC);

    // (b) Over the per-transaction cap.
    assert_eq!(
        f.check(
            &[rule],
            &[&f.session],
            &[f.transfer(&f.dest, 10 * USDC + 1)]
        ),
        err(VaultError::PerTxCapExceeded)
    );
    assert!(!f.send(rule, &f.session, 10 * USDC + 1, 3));

    // (c) 0.97 depeg: session blocked, owner exit untouched.
    f.set_price(PEG * 97 / 100, START_TIME);
    assert_eq!(
        f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, USDC)]),
        err(VaultError::OracleCircuitBreakerTripped)
    );
    assert!(!f.send(rule, &f.session, USDC, 4));
    assert!(f.send(f.owner_rule(), &f.owner, 895 * USDC, 5));
    assert_eq!(f.balance(&f.vault), 0);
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

    f.sign_call(
        &[f.owner_rule()],
        &[&f.owner],
        &f.token,
        "transfer",
        args,
        1,
        START_LEDGER + 10,
    );
    f.advance(11);
    assert!(token.try_transfer(&f.vault, &f.dest, &USDC).is_err());

    assert!(f.send(f.owner_rule(), &f.owner, USDC, 2));
    assert!(!f.send(f.owner_rule(), &f.owner, USDC, 2), "nonce replay");
    assert_eq!(f.balance(&f.dest), USDC);
}

#[test]
fn passkey_owner_signs_with_webauthn() {
    let f = Fixture::with_owner(TestKey::passkey(11));
    assert!(f.send(f.owner_rule(), &f.owner, USDC, 1));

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
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant());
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
        f.own("add_session", Vec::new(e)),
        f.own("set_recovery_key", Vec::new(e)),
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
fn daily_cap_counts_every_context_and_rolls_over_24_hours() {
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant()); // 10 per tx, 25 per day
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
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant());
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
}

#[test]
fn session_expires_after_its_last_ledger() {
    let f = Fixture::bare();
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
fn oracle_failures_block_sessions_and_never_the_owner() {
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant());
    let oracle = MockOracleClient::new(&f.e, &f.oracle);
    let spend = || f.check(&[rule], &[&f.session], &[f.transfer(&f.dest, 1)]);
    let owner_can_exit = || {
        assert_eq!(
            f.check(
                &[f.owner_rule()],
                &[&f.owner],
                &[f.transfer(&f.dest, 1_000 * USDC)]
            ),
            Ok(())
        );
    };
    let expect = |error: VaultError| {
        assert_eq!(spend(), err(error));
        owner_can_exit();
    };

    oracle.set(&None);
    expect(VaultError::OraclePriceMissing);

    f.set_price(PEG, START_TIME - 900);
    assert_eq!(spend(), Ok(()));
    f.set_price(PEG, START_TIME - 901);
    expect(VaultError::OraclePriceStale);
    f.set_price(PEG, START_TIME + 1);
    expect(VaultError::OraclePriceFromFuture);
    for price in [0, -PEG] {
        f.set_price(price, START_TIME);
        expect(VaultError::OraclePriceNotPositive);
    }

    let band = PEG * 150 / 10_000;
    for price in [PEG - band, PEG + band] {
        f.set_price(price, START_TIME);
        assert_eq!(spend(), Ok(()));
    }
    for price in [PEG - band - 1, PEG + band + 1] {
        f.set_price(price, START_TIME);
        expect(VaultError::OracleCircuitBreakerTripped);
    }
    f.set_price(i128::MAX, START_TIME);
    expect(VaultError::Overflow);

    f.set_price(PEG, START_TIME);
    oracle.set_decimals(&7);
    expect(VaultError::OracleDecimalsMismatch);
    oracle.set_decimals(&14);
    oracle.set_broken(&true);
    expect(VaultError::OracleUnavailable);

    // An address that is not an oracle at all.
    f.arrange(|v| {
        let mut config = v.get_config().oracle;
        config.oracle = Address::generate(&f.e);
        v.set_oracle(&config);
    });
    expect(VaultError::OracleUnavailable);
}

#[test]
fn session_grants_are_validated_bounded_and_revocable() {
    let f = Fixture::enrolled();
    let bad = |change: &dyn Fn(&mut SessionGrant)| {
        let mut grant = f.grant();
        change(&mut grant);
        f.arrange(|v| code(v.try_add_session(&grant)))
    };
    let invalid = err(VaultError::InvalidSessionGrant);
    assert_eq!(bad(&|g| g.max_per_tx = 0), invalid);
    assert_eq!(bad(&|g| g.max_per_tx = -1), invalid);
    assert_eq!(bad(&|g| g.daily_cap = g.max_per_tx - 1), invalid);
    assert_eq!(bad(&|g| g.expires_at_ledger = START_LEDGER), invalid);
    assert_eq!(
        bad(&|g| g.expires_at_ledger = START_LEDGER + MAX_SESSION_LEDGERS + 1),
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

    f.arrange(|v| v.revoke_session(&ids[0]));
    assert!(f
        .check(&[ids[0]], &[&TestKey::new(50)], &[f.transfer(&f.dest, 1)])
        .is_err());
    assert_eq!(
        f.arrange(|v| code(v.try_revoke_session(&ids[0]))),
        err(VaultError::SessionNotFound)
    );
    f.add_session(&f.grant());

    // Expired sessions free their slots.
    f.advance(100_001);
    let mut grant = f.grant();
    grant.expires_at_ledger = f.e.ledger().sequence() + 10;
    f.add_session(&grant);
    assert_eq!(f.client().get_sessions().len(), 1);
}

#[test]
fn constructor_rejects_a_non_sec1_key() {
    let f = Fixture::bare();
    let mut owner = f.owner.key(&f.e);
    owner.public_key = BytesN::from_array(&f.e, &[2; 65]);
    let config = f.client().get_config();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        f.e.register(SmartVault, (owner, config.verifiers, config.oracle))
    }));
    assert!(result.is_err());
}

#[test]
fn state_outlives_long_idle_periods() {
    let f = Fixture::enrolled();
    f.arrange(|v| v.set_frozen(&true));
    f.client().extend_ttl();
    let ttl =
        f.e.as_contract(&f.vault, || f.e.storage().instance().get_ttl());
    assert!(ttl >= 60 * 17_280, "instance ttl {ttl}");

    f.advance(ttl - 1);
    assert!(f.client().is_frozen());
    f.client().extend_ttl();
    assert_eq!(f.client().get_config().owner, f.owner.key(&f.e));
}

#[test]
fn a_session_spend_emits_an_event() {
    let f = Fixture::bare();
    let rule = f.add_session(&f.grant());
    assert!(f
        .check(&[rule], &[&f.session], &[f.transfer(&f.dest, 5)])
        .is_ok());
    let expected = SessionSpend {
        rule_id: rule,
        to: f.dest.clone(),
        amount: 5,
    };
    assert!(f
        .e
        .events()
        .all()
        .events()
        .contains(&expected.to_xdr(&f.e, &f.vault)));
}

/// Run by `scripts/verify.sh` after `stellar contract build`.
#[test]
#[ignore = "needs the built wasm files"]
fn wasm_limits() {
    const CPU_LIMIT: i64 = 40_000_000;
    const SIZE_LIMIT: usize = 96 * 1024;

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

    let f = Fixture::build(TestKey::new(1), true);
    measure(
        "owner transfer",
        &f,
        &[f.owner_rule()],
        &[&f.owner],
        &[f.transfer(&f.dest, 1)],
    );

    let passkey = Fixture::build(TestKey::passkey(1), true);
    measure(
        "passkey owner transfer",
        &passkey,
        &[passkey.owner_rule()],
        &[&passkey.owner],
        &[passkey.transfer(&passkey.dest, 1)],
    );

    // Worst case state: everything enrolled, all session slots and the spend
    // history full.
    let f = Fixture::build(TestKey::new(1), true);
    f.arrange(|v| {
        v.set_recovery_key(&Some(f.recovery.key(&f.e)));
        v.set_guardians(&f.guardian_keys());
    });
    for seed in [20, 21, 22] {
        f.arrange(|v| v.add_freeze_key(&TestKey::new(seed).key(&f.e)));
    }
    let mut grant = f.grant();
    for _ in 1..MAX_DESTINATIONS {
        grant.destinations.push_front(Address::generate(&f.e));
    }
    let mut rule = 0;
    for seed in 0..MAX_SESSIONS as u8 {
        let mut g = grant.clone();
        g.key = TestKey::new(50 + seed).key(&f.e);
        rule = f.add_session(&g);
    }
    let session = TestKey::new(50 + MAX_SESSIONS as u8 - 1);
    for _ in 0..MAX_SPENDS_PER_WINDOW - 2 {
        assert_eq!(
            f.check(&[rule], &[&session], &[f.transfer(&f.dest, 1)]),
            Ok(())
        );
    }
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
}
