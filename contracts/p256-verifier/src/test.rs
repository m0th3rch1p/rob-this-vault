extern crate std;

use p256::ecdsa::{signature::Signer as _, Signature, SigningKey};
use soroban_sdk::{Bytes, Env};

use crate::{P256Verifier, P256VerifierClient};

const MESSAGE: [u8; 32] = [7; 32];

fn key(seed: u8) -> SigningKey {
    SigningKey::from_slice(&[seed; 32]).unwrap()
}

fn public(key: &SigningKey) -> [u8; 65] {
    let point = key.verifying_key().to_encoded_point(false);
    point.as_bytes().try_into().unwrap()
}

fn sign(key: &SigningKey, message: &[u8]) -> Signature {
    let signature: Signature = key.sign(message);
    signature.normalize_s().unwrap_or(signature)
}

/// `true` only if the contract accepts; a trap or an error is a rejection.
fn accepts(message: &[u8], key_data: &[u8], signature: &[u8]) -> bool {
    let e = Env::default();
    let id = e.register(P256Verifier, ());
    let out = P256VerifierClient::new(&e, &id).try_verify(
        &Bytes::from_slice(&e, message),
        &Bytes::from_slice(&e, key_data),
        &Bytes::from_slice(&e, signature),
    );
    matches!(out, Ok(Ok(true)))
}

#[test]
fn a_valid_signature_is_accepted() {
    let k = key(1);
    let signature: [u8; 64] = sign(&k, &MESSAGE).to_bytes().into();
    assert!(accepts(&MESSAGE, &public(&k), &signature));
}

#[test]
fn a_tampered_message_or_signature_is_rejected() {
    let k = key(1);
    let signature: [u8; 64] = sign(&k, &MESSAGE).to_bytes().into();
    assert!(!accepts(&[8; 32], &public(&k), &signature));
    for index in [0, 31, 32, 63] {
        let mut bad = signature;
        bad[index] ^= 1;
        assert!(!accepts(&MESSAGE, &public(&k), &bad), "byte {index}");
    }
}

#[test]
fn the_high_s_twin_is_rejected() {
    let k = key(1);
    let (r, s) = sign(&k, &MESSAGE).split_scalars();
    let high = Signature::from_scalars(r.to_bytes(), (-*s).to_bytes()).unwrap();
    assert!(high.normalize_s().is_some(), "must really be high-S");
    let high: [u8; 64] = high.to_bytes().into();
    assert!(!accepts(&MESSAGE, &public(&k), &high));
}

#[test]
fn another_key_is_rejected() {
    let signature: [u8; 64] = sign(&key(1), &MESSAGE).to_bytes().into();
    assert!(!accepts(&MESSAGE, &public(&key(2)), &signature));
}

#[test]
fn malformed_data_is_rejected() {
    let k = key(1);
    let signature: [u8; 64] = sign(&k, &MESSAGE).to_bytes().into();
    let good = public(&k);
    let mut compressed_prefix = good;
    compressed_prefix[0] = 0x02;
    assert!(!accepts(&MESSAGE, &compressed_prefix, &signature));
    assert!(!accepts(&MESSAGE, &good[..64], &signature));
    assert!(!accepts(&MESSAGE, &[4; 65], &signature), "off the curve");
    assert!(!accepts(&MESSAGE, &good, &signature[..63]));
    assert!(!accepts(&MESSAGE, &good, &[0; 64]));
}
