//! Stateless verifier for the vault's software keys: secp256r1 for the phone,
//! ML-DSA-65 (FIPS 204, post-quantum) for the backup keys. It has no storage,
//! no admin and no upgrade entry point.
//!
//! The vault stores every key as 65 bytes that start with `0x04`. An ML-DSA-65
//! key is 1,952 bytes, so the vault holds a commitment to it instead:
//!
//! ```text
//! secp256r1   0x04 || X (32)       || Y (32)
//! ML-DSA-65   0x04 || 0xff * 32    || sha256(public key)
//! ```
//!
//! The two cannot be confused: 32 bytes of `0xff` is larger than the P-256
//! field prime, so it is not the X coordinate of any point. The full public key
//! travels with the signature and is checked against the commitment.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};

/// Bound into every ML-DSA signature, so a signature made for another purpose
/// with the same key is worth nothing here.
pub const CONTEXT: &[u8] = b"rob-this-vault:backup-key:v1";
const PUBLIC_KEY: u32 = 1952;
const SIGNATURE: u32 = 3309;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum VerifierError {
    /// Key data is neither an uncompressed point nor an ML-DSA commitment.
    InvalidKey = 3900,
    /// Not 64 bytes (`r || s`), or not `public key || signature` for ML-DSA.
    InvalidSignatureLength = 3901,
    /// The ML-DSA public key is not the one the vault committed to.
    WrongPublicKey = 3902,
}

#[contract]
pub struct HybridVerifier;

fn key(e: &Env, key_data: &Bytes) -> BytesN<65> {
    let key: BytesN<65> = key_data
        .try_into()
        .unwrap_or_else(|_| panic_with_error!(e, VerifierError::InvalidKey));
    if key.to_array()[0] != 0x04 {
        panic_with_error!(e, VerifierError::InvalidKey);
    }
    key
}

fn is_commitment(key: &BytesN<65>) -> bool {
    key.to_array()[1..33] == [0xff; 32]
}

fn verify_ml_dsa(e: &Env, hash: &Bytes, commitment: &BytesN<65>, sig_data: &Bytes) {
    if sig_data.len() != PUBLIC_KEY + SIGNATURE {
        panic_with_error!(e, VerifierError::InvalidSignatureLength);
    }
    let public_key = sig_data.slice(..PUBLIC_KEY);
    if e.crypto().sha256(&public_key).to_array() != commitment.to_array()[33..] {
        panic_with_error!(e, VerifierError::WrongPublicKey);
    }
    let public_key: BytesN<1952> = public_key.try_into().unwrap();
    let signature: BytesN<3309> = sig_data.slice(PUBLIC_KEY..).try_into().unwrap();
    e.crypto().ml_dsa_65_verify(
        &public_key,
        hash,
        &signature,
        &Bytes::from_slice(e, CONTEXT),
    );
}

#[contractimpl]
impl HybridVerifier {
    /// Returns `true` or traps. An invalid signature traps inside the host.
    pub fn verify(e: Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        let key = key(&e, &key_data);
        if is_commitment(&key) {
            verify_ml_dsa(&e, &hash, &key, &sig_data);
            return true;
        }
        let signature: BytesN<64> = sig_data
            .try_into()
            .unwrap_or_else(|_| panic_with_error!(&e, VerifierError::InvalidSignatureLength));
        e.crypto()
            .secp256r1_verify(&key, &e.crypto().sha256(&hash), &signature);
        true
    }

    pub fn canonicalize_key(e: Env, key_data: Bytes) -> Bytes {
        key(&e, &key_data).into()
    }

    pub fn batch_canonicalize_key(e: Env, key_data: Vec<Bytes>) -> Vec<Bytes> {
        let mut out = Vec::new(&e);
        for key in key_data.iter() {
            out.push_back(Self::canonicalize_key(e.clone(), key));
        }
        out
    }
}

#[cfg(test)]
mod test;
