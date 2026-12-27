extern crate std;

use p256::ecdsa::{signature::Signer as _, Signature, SigningKey};
use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env};
use stellar_accounts::verifiers::webauthn::WebAuthnSigData;

use crate::{WebAuthnVerifier, WebAuthnVerifierClient};

const HASH: [u8; 32] = [7; 32];
/// base64url of `HASH`, without padding.
const CHALLENGE: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc";
/// User present and user verified.
const FLAGS: u8 = 0x05;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_slice(&[seed; 32]).unwrap()
}

fn public(key: &SigningKey) -> [u8; 65] {
    let point = key.verifying_key().to_encoded_point(false);
    point.as_bytes().try_into().unwrap()
}

/// An assertion as an authenticator would produce it.
struct Assertion {
    client_data: std::string::String,
    authenticator: [u8; 37],
    high_s: bool,
}

impl Assertion {
    fn good() -> Self {
        let mut authenticator = [0; 37];
        authenticator[32] = FLAGS;
        Assertion {
            client_data: std::format!(r#"{{"type":"webauthn.get","challenge":"{CHALLENGE}"}}"#),
            authenticator,
            high_s: false,
        }
    }

    fn sign(&self, e: &Env, key: &SigningKey) -> Bytes {
        let client_data = Bytes::from_slice(e, self.client_data.as_bytes());
        let mut message = self.authenticator.to_vec();
        message.extend_from_slice(&e.crypto().sha256(&client_data).to_array());
        let signature: Signature = key.sign(&message);
        let mut signature = signature.normalize_s().unwrap_or(signature);
        if self.high_s {
            let (r, s) = signature.split_scalars();
            signature = Signature::from_scalars(r.to_bytes(), (-*s).to_bytes()).unwrap();
        }
        WebAuthnSigData {
            signature: BytesN::from_array(e, &signature.to_bytes().into()),
            authenticator_data: Bytes::from_array(e, &self.authenticator),
            client_data,
        }
        .to_xdr(e)
    }
}

fn accepts(e: &Env, hash: &[u8], key_data: &[u8], sig_data: &Bytes) -> bool {
    let id = e.register(WebAuthnVerifier, ());
    let out = WebAuthnVerifierClient::new(e, &id).try_verify(
        &Bytes::from_slice(e, hash),
        &Bytes::from_slice(e, key_data),
        sig_data,
    );
    matches!(out, Ok(Ok(true)))
}

/// Whether `assertion`, signed by key 1, passes for key 1 and `HASH`.
fn passes(assertion: &Assertion) -> bool {
    let e = Env::default();
    let k = key(1);
    let sig = assertion.sign(&e, &k);
    accepts(&e, &HASH, &public(&k), &sig)
}

#[test]
fn a_valid_assertion_is_accepted() {
    assert!(passes(&Assertion::good()));
}

#[test]
fn a_tampered_or_replayed_assertion_is_rejected() {
    let e = Env::default();
    let k = key(1);
    let sig = Assertion::good().sign(&e, &k);
    // Signed for another transaction.
    assert!(!accepts(&e, &[8; 32], &public(&k), &sig));
    // One signature byte flipped.
    let mut bytes: std::vec::Vec<u8> = sig.iter().collect();
    let last = bytes.len() - 5;
    bytes[last] ^= 1;
    assert!(!accepts(
        &e,
        &HASH,
        &public(&k),
        &Bytes::from_slice(&e, &bytes)
    ));
}

#[test]
fn wrong_type_or_missing_user_verification_is_rejected() {
    let mut registration = Assertion::good();
    registration.client_data = registration
        .client_data
        .replace("webauthn.get", "webauthn.create");
    assert!(!passes(&registration));
    for flags in [0x00, 0x01, 0x04] {
        let mut assertion = Assertion::good();
        assertion.authenticator[32] = flags;
        assert!(!passes(&assertion), "flags {flags:#x}");
    }
}

#[test]
fn the_high_s_twin_is_rejected() {
    let mut assertion = Assertion::good();
    assertion.high_s = true;
    assert!(!passes(&assertion));
}

#[test]
fn another_key_is_rejected() {
    let e = Env::default();
    let sig = Assertion::good().sign(&e, &key(1));
    assert!(!accepts(&e, &HASH, &public(&key(2)), &sig));
}

#[test]
fn malformed_data_is_rejected() {
    let e = Env::default();
    let k = key(1);
    let sig = Assertion::good().sign(&e, &k);
    assert!(!accepts(&e, &HASH, &public(&k)[..64], &sig));
    assert!(!accepts(
        &e,
        &HASH,
        &public(&k),
        &Bytes::from_slice(&e, &[1, 2, 3])
    ));
    assert!(!accepts(&e, &HASH, &public(&k), &Bytes::new(&e)));
}
