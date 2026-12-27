//! Encoding vectors shared with the TypeScript SDK. Both sides check themselves
//! against the JSON files in `golden/`, so they cannot drift apart.
//!
//! Every value is deterministic: fixed addresses, fixed key seeds and RFC 6979
//! signatures. To rewrite the files after an intended interface change:
//! `scripts/cargo.sh env UPDATE_GOLDEN=1 cargo test -p smart-vault golden`
extern crate std;

use std::{format, string::String, vec::Vec as StdVec};

use soroban_sdk::{
    testutils::Ledger as _,
    xdr::{
        HashIdPreimage, HashIdPreimageSorobanAuthorization,
        HashIdPreimageSorobanAuthorizationWithAddress, InvokeContractArgs, Limits, ScAddress,
        ScVal, SorobanAuthorizedFunction, SorobanAuthorizedInvocation, ToXdr, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Map, String as SorobanString, Symbol, TryFromVal, Vec,
};
use stellar_accounts::{
    smart_account::{AuthDigestPreimage, AuthPayload, Signer},
    verifiers::webauthn::WebAuthnSigData,
};

use crate::{recovery, test_utils::TestKey, *};

const PASSPHRASE: &str = "Test SDF Network ; September 2015";
const ACCOUNT_G: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn bytes_hex(b: &Bytes) -> String {
    hex(&b.iter().collect::<StdVec<u8>>())
}

fn contract_address(e: &Env, byte: u8) -> Address {
    let raw = ScAddress::Contract(soroban_sdk::xdr::ContractId(soroban_sdk::xdr::Hash(
        [byte; 32],
    )));
    Address::try_from_val(e, &ScVal::Address(raw)).unwrap()
}

fn strkey(a: &Address) -> String {
    let s = a.to_string();
    let mut out = std::vec![0u8; s.len() as usize];
    s.copy_into_slice(&mut out);
    String::from_utf8(out).unwrap()
}

/// `key: value` pairs as a JSON object, values already encoded.
fn object(pairs: &[(&str, String)], indent: usize) -> String {
    let pad = " ".repeat(indent + 2);
    let body: StdVec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{pad}\"{k}\": {v}"))
        .collect();
    format!("{{\n{}\n{}}}", body.join(",\n"), " ".repeat(indent))
}

fn text(s: impl std::fmt::Display) -> String {
    format!("\"{s}\"")
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.join(", "))
}

/// The XDR of a value as an `ScVal`, in hex.
fn xdr<T: ToXdr>(e: &Env, value: T) -> String {
    text(bytes_hex(&value.to_xdr(e)))
}

fn check(name: &str, actual: String) {
    let path = format!("{}/golden/{name}", env!("CARGO_MANIFEST_DIR"));
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        std::fs::write(&path, &actual).unwrap();
    }
    let expected = std::fs::read_to_string(&path).unwrap_or_default();
    assert_eq!(actual, expected, "{name} is out of date");
}

#[test]
fn auth_encodings_match_the_golden_file() {
    let e = Env::default();
    let account = contract_address(&e, 0x11);
    let token = contract_address(&e, 0x22);
    let verifier = contract_address(&e, 0x33);

    let network_id = e
        .crypto()
        .sha256(&Bytes::from_slice(&e, PASSPHRASE.as_bytes()))
        .to_array();
    let sc_address = |a: &Address| ScAddress::from(a);
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: sc_address(&token),
            function_name: "transfer".try_into().unwrap(),
            args: std::vec![
                ScVal::Address(sc_address(&account)),
                ScVal::Address(sc_address(&verifier)),
                ScVal::I128(soroban_sdk::xdr::Int128Parts {
                    hi: 0,
                    lo: 25_000_000
                }),
            ]
            .try_into()
            .unwrap(),
        }),
        sub_invocations: VecM::default(),
    };
    let nonce: i64 = -5_000_000_000_123;
    let expiration: u32 = 1_234_567;
    let v1 = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: soroban_sdk::xdr::Hash(network_id),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: invocation.clone(),
    })
    .to_xdr(Limits::none())
    .unwrap();
    let v2 = HashIdPreimage::SorobanAuthorizationWithAddress(
        HashIdPreimageSorobanAuthorizationWithAddress {
            network_id: soroban_sdk::xdr::Hash(network_id),
            nonce,
            signature_expiration_ledger: expiration,
            address: sc_address(&account),
            invocation: invocation.clone(),
        },
    )
    .to_xdr(Limits::none())
    .unwrap();
    let payload_v1 = e.crypto().sha256(&Bytes::from_slice(&e, &v1)).to_bytes();
    let payload_v2 = e.crypto().sha256(&Bytes::from_slice(&e, &v2)).to_bytes();

    let rules: Vec<u32> = Vec::from_array(&e, [7, 9]);
    // Signers sign over the payload bound to the vault's current epoch.
    let epoch = [0x77_u8; 32];
    let mut bound = Bytes::from_array(&e, &epoch);
    bound.extend_from_array(&payload_v1.to_array());
    let epoch_payload = e.crypto().sha256(&bound).to_bytes();
    let digest = AuthDigestPreimage {
        account: account.clone(),
        signature_payload: epoch_payload.clone(),
        context_rule_ids: rules.clone(),
    }
    .digest(&e);

    // Two signers, so that map key ordering is pinned too.
    let key = |byte: u8| {
        let mut k = [byte; 65];
        k[0] = 4;
        BytesN::from_array(&e, &k)
    };
    let mut signers = Map::new(&e);
    for byte in [0xbb_u8, 0xaa] {
        signers.set(
            Signer::External(verifier.clone(), key(byte).into()),
            Bytes::from_array(&e, &[byte; 64]),
        );
    }
    let auth_payload = AuthPayload {
        signers,
        context_rule_ids: rules,
    }
    .to_xdr(&e);

    let new_owner = Key {
        kind: KeyKind::P256,
        public_key: key(0xcc),
    };
    let challenge = e.as_contract(&account_stub(&e, &account), || {
        recovery::challenge(&e, &new_owner)
    });

    let deployer = Address::from_string(&SorobanString::from_str(&e, ACCOUNT_G));
    let salt = BytesN::from_array(&e, &[0x44; 32]);
    e.ledger().with_mut(|l| l.network_id = network_id);
    let deployed = e.deployer().with_address(deployer, salt).deployed_address();
    let deployed_val = ScVal::try_from_val(&e, &deployed.to_val()).unwrap();
    let deployed_xdr = WriteXdr::to_xdr(&deployed_val, Limits::none()).unwrap();

    let out = object(
        &[
            ("payloadV1", text(hex(&payload_v1.to_array()))),
            ("payloadV2", text(hex(&payload_v2.to_array()))),
            ("authEpoch", text(hex(&epoch))),
            ("epochPayload", text(hex(&epoch_payload.to_array()))),
            ("digest", text(hex(&digest.to_array()))),
            ("authPayload", text(bytes_hex(&auth_payload))),
            ("recoveryChallenge", text(hex(&challenge.to_array()))),
            ("deployedAddress", text(hex(&deployed_xdr))),
        ],
        0,
    );
    check("auth.json", out + "\n");
}

/// A contract at `address`, so that code can run as it.
fn account_stub(e: &Env, address: &Address) -> Address {
    e.register_at(address, crate::test_utils::MockOracle, ());
    address.clone()
}

/// Constructor arguments, the values the vault returns and every `Change`.
#[test]
fn vault_encodings_match_the_golden_file() {
    let e = Env::default();
    e.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.network_id = e
            .crypto()
            .sha256(&Bytes::from_slice(&e, PASSPHRASE.as_bytes()))
            .to_array();
    });
    let account = contract_address(&e, 0x11);
    let token = contract_address(&e, 0x22);
    let p256 = e.register_at(&contract_address(&e, 0x33), p256_verifier::P256Verifier, ());
    let webauthn = e.register_at(
        &contract_address(&e, 0x55),
        webauthn_verifier::WebAuthnVerifier,
        (),
    );
    let oracle_address = contract_address(&e, 0x66);
    let dest = Address::from_string(&SorobanString::from_str(&e, ACCOUNT_G));

    // Seed n means the secret key is the byte n repeated 32 times.
    let owner = TestKey::passkey(11);
    let recovery_key = TestKey::new(2);
    let guardians = [TestKey::new(3), TestKey::new(4), TestKey::new(5)];
    let freeze = TestKey::new(6);
    let session = TestKey::new(7);

    let verifiers = Verifiers {
        p256: p256.clone(),
        webauthn: webauthn.clone(),
    };
    let oracle = OracleConfig {
        oracle: oracle_address.clone(),
        asset: Asset::Other(Symbol::new(&e, "USDC")),
        decimals: 14,
    };
    let policy = Policy {
        token: token.clone(),
        instant_daily_cap: 150_000_000,
        transfer_delay_ledgers: 120,
        recovery_delay_ledgers: 12,
    };
    let protection = Protection {
        recovery_key: Vec::from_array(&e, [recovery_key.key(&e)]),
        guardians: Vec::from_array(
            &e,
            core::array::from_fn::<_, 3, _>(|i| guardians[i].key(&e)),
        ),
        freeze_keys: Vec::from_array(&e, [freeze.key(&e)]),
    };
    let args = (
        owner.key(&e),
        verifiers.clone(),
        oracle.clone(),
        policy.clone(),
        protection.clone(),
    );
    let vault = e.register_at(&account, SmartVault, args);
    let client = SmartVaultClient::new(&e, &vault);

    let key_json = |seed: u8, k: &TestKey| {
        object(
            &[
                ("seed", format!("{seed}")),
                ("kind", format!("{}", k.kind as u32)),
                ("publicKey", text(hex(&k.public(&e).to_array()))),
            ],
            4,
        )
    };

    // A passkey assertion over a fixed digest.
    let digest = [0x5a_u8; 32];
    let sig_data = owner.sig_data(&e, &digest);
    let parsed = {
        use soroban_sdk::xdr::FromXdr;
        WebAuthnSigData::from_xdr(&e, &sig_data).unwrap()
    };
    let webauthn_example = object(
        &[
            ("seed", "11".into()),
            ("publicKey", text(hex(&owner.public(&e).to_array()))),
            ("digest", text(hex(&digest))),
            (
                "authenticatorData",
                text(bytes_hex(&parsed.authenticator_data)),
            ),
            ("clientData", text(bytes_hex(&parsed.client_data))),
            ("signature", text(hex(&parsed.signature.to_array()))),
            ("sigDataXdr", text(bytes_hex(&sig_data))),
        ],
        2,
    );

    let grant = SessionGrant {
        key: session.key(&e),
        token: token.clone(),
        max_per_tx: 10_000_000,
        daily_cap: 20_000_000,
        expires_at_ledger: 100_000,
        destinations: Vec::from_array(&e, [dest.clone()]),
    };
    let changes = object(
        &[
            (
                "SetRecoveryKey",
                xdr(
                    &e,
                    Change::SetRecoveryKey(Vec::from_array(&e, [session.key(&e)])),
                ),
            ),
            (
                "SetGuardians",
                xdr(&e, Change::SetGuardians(protection.guardians.clone())),
            ),
            (
                "AddFreezeKey",
                xdr(&e, Change::AddFreezeKey(session.key(&e))),
            ),
            (
                "RemoveFreezeKey",
                xdr(&e, Change::RemoveFreezeKey(freeze.public(&e))),
            ),
            (
                "RaiseDailyCap",
                xdr(&e, Change::RaiseDailyCap(1_000_000_000)),
            ),
            ("AddSession", xdr(&e, Change::AddSession(grant.clone()))),
            ("SetOracle", xdr(&e, Change::SetOracle(oracle.clone()))),
        ],
        2,
    );

    let config = client.get_config();
    e.mock_all_auths();
    client.queue_transfer(&token, &dest, &850_000_000);
    client.queue_change(&Change::SetGuardians(Vec::new(&e)));
    let queue = client.get_queue();

    let out = object(
        &[
            ("networkPassphrase", text(PASSPHRASE)),
            (
                "addresses",
                object(
                    &[
                        ("vault", text(strkey(&account))),
                        ("token", text(strkey(&token))),
                        ("p256Verifier", text(strkey(&p256))),
                        ("webauthnVerifier", text(strkey(&webauthn))),
                        ("oracle", text(strkey(&oracle_address))),
                        ("destination", text(ACCOUNT_G)),
                    ],
                    2,
                ),
            ),
            (
                "keys",
                object(
                    &[
                        ("owner", key_json(11, &owner)),
                        ("recovery", key_json(2, &recovery_key)),
                        ("guardian0", key_json(3, &guardians[0])),
                        ("guardian1", key_json(4, &guardians[1])),
                        ("guardian2", key_json(5, &guardians[2])),
                        ("freeze", key_json(6, &freeze)),
                        ("session", key_json(7, &session)),
                    ],
                    2,
                ),
            ),
            (
                "constructorArgs",
                object(
                    &[
                        ("owner", xdr(&e, owner.key(&e))),
                        ("verifiers", xdr(&e, verifiers)),
                        ("oracle", xdr(&e, oracle.clone())),
                        ("policy", xdr(&e, policy)),
                        ("protection", xdr(&e, protection)),
                    ],
                    2,
                ),
            ),
            (
                "constructorValues",
                object(
                    &[
                        ("instantDailyCap", text(150_000_000)),
                        ("transferDelayLedgers", "120".into()),
                        ("recoveryDelayLedgers", "12".into()),
                        ("oracleAsset", text("Other(USDC)")),
                        ("oracleDecimals", "14".into()),
                    ],
                    2,
                ),
            ),
            ("webauthn", webauthn_example),
            (
                "sessionGrant",
                object(
                    &[
                        ("maxPerTx", text(10_000_000)),
                        ("dailyCap", text(20_000_000)),
                        ("expiresAtLedger", "100000".into()),
                    ],
                    2,
                ),
            ),
            ("changes", changes),
            (
                "initiators",
                list(&[
                    xdr(&e, Initiator::RecoveryKey),
                    xdr(&e, Initiator::Guardians(0, 2)),
                ]),
            ),
            ("vaultConfig", xdr(&e, config)),
            ("queue", xdr(&e, queue)),
        ],
        0,
    );
    check("vault.json", out + "\n");
}
