//! Every signature here was made by the TypeScript client (`@noble/post-quantum`
//! and `@noble/curves`), so the two sides are checked against each other.
//! `sdk/test/backup.test.ts` fails if the client stops producing these bytes.
extern crate std;
use super::*;
use soroban_sdk::{Env, IntoVal, Val};

const DIGEST: &[u8] = include_bytes!("../vectors/digest.bin");
const ML_KEY: &[u8] = include_bytes!("../vectors/ml-dsa-key.bin");
const ML_SIG: &[u8] = include_bytes!("../vectors/ml-dsa-signature.bin");
const ML_SIG_NO_CONTEXT: &[u8] = include_bytes!("../vectors/ml-dsa-no-context.bin");
const P256_KEY: &[u8] = include_bytes!("../vectors/p256-key.bin");
const P256_SIG: &[u8] = include_bytes!("../vectors/p256-signature.bin");

fn run(digest: &[u8], key: &[u8], signature: &[u8]) -> Result<bool, std::string::String> {
    let e = Env::default();
    let id = e.register(HybridVerifier, ());
    let b = |x: &[u8]| Bytes::from_slice(&e, x);
    let args: Vec<Val> = (b(digest), b(key), b(signature)).into_val(&e);
    match e.try_invoke_contract::<bool, soroban_sdk::Error>(
        &id,
        &soroban_sdk::Symbol::new(&e, "verify"),
        args,
    ) {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(error)) => Err(std::format!("{error:?}")),
        Err(error) => Err(std::format!("{error:?}")),
    }
}

fn flipped(bytes: &[u8], at: usize) -> std::vec::Vec<u8> {
    let mut out = bytes.to_vec();
    out[at] ^= 1;
    out
}

fn refused_with(result: Result<bool, std::string::String>, error: VerifierError) {
    let text = result.expect_err("must be refused");
    assert!(text.contains(&std::format!("#{}", error as u32)), "{text}");
}

#[test]
fn both_kinds_of_key_verify() {
    assert_eq!(run(DIGEST, ML_KEY, ML_SIG), Ok(true));
    assert_eq!(run(DIGEST, P256_KEY, P256_SIG), Ok(true));
}

#[test]
fn another_message_is_refused() {
    let other = flipped(DIGEST, 0);
    assert!(run(&other, ML_KEY, ML_SIG).is_err());
    assert!(run(&other, P256_KEY, P256_SIG).is_err());
}

#[test]
fn a_damaged_signature_is_refused() {
    for at in [1952, 1952 + 1000, 1952 + 3308] {
        assert!(run(DIGEST, ML_KEY, &flipped(ML_SIG, at)).is_err());
    }
    assert!(run(DIGEST, P256_KEY, &flipped(P256_SIG, 5)).is_err());
}

#[test]
fn the_public_key_must_match_the_commitment() {
    refused_with(
        run(DIGEST, ML_KEY, &flipped(ML_SIG, 0)),
        VerifierError::WrongPublicKey,
    );
    refused_with(
        run(DIGEST, &flipped(ML_KEY, 64), ML_SIG),
        VerifierError::WrongPublicKey,
    );
}

#[test]
fn a_signature_without_our_context_is_refused() {
    assert!(run(DIGEST, ML_KEY, ML_SIG_NO_CONTEXT).is_err());
}

#[test]
fn the_kinds_cannot_be_swapped() {
    refused_with(
        run(DIGEST, ML_KEY, P256_SIG),
        VerifierError::InvalidSignatureLength,
    );
    refused_with(
        run(DIGEST, P256_KEY, ML_SIG),
        VerifierError::InvalidSignatureLength,
    );
    // One byte off the marker makes it a P-256 key, which such an X can never be.
    let mut almost = ML_KEY.to_vec();
    almost[1] = 0xfe;
    assert!(run(DIGEST, &almost, P256_SIG).is_err());
}

#[test]
fn malformed_input_is_refused() {
    refused_with(
        run(DIGEST, &ML_KEY[..64], ML_SIG),
        VerifierError::InvalidKey,
    );
    refused_with(
        run(DIGEST, &flipped(ML_KEY, 0), ML_SIG),
        VerifierError::InvalidKey,
    );
    refused_with(
        run(DIGEST, ML_KEY, &ML_SIG[..5260]),
        VerifierError::InvalidSignatureLength,
    );
    refused_with(
        run(DIGEST, ML_KEY, &[]),
        VerifierError::InvalidSignatureLength,
    );
    refused_with(
        run(DIGEST, P256_KEY, &[]),
        VerifierError::InvalidSignatureLength,
    );
}

#[test]
fn keys_are_canonical_as_they_are() {
    let e = Env::default();
    let client = HybridVerifierClient::new(&e, &e.register(HybridVerifier, ()));
    for key in [ML_KEY, P256_KEY] {
        let key = Bytes::from_slice(&e, key);
        assert_eq!(client.canonicalize_key(&key), key);
        assert_eq!(
            client
                .batch_canonicalize_key(&Vec::from_array(&e, [key.clone()]))
                .get(0),
            Some(key)
        );
    }
}
