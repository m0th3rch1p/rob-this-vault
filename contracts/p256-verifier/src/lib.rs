//! Stateless secp256r1 verifier for OpenZeppelin `stellar-accounts` external
//! signers. It has no storage, no admin and no upgrade entry point.
//!
//! The signed message is the 32-byte hash handed over by the smart account, and
//! the signature is ECDSA-SHA256 over that message. This is what Android
//! Keystore `SHA256withECDSA` and WebCrypto `{name:"ECDSA",hash:"SHA-256"}`
//! produce natively. The host rejects high-S signatures.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum P256Error {
    /// Key data is not a 65-byte uncompressed SEC1 point.
    InvalidKey = 3900,
    /// Signature is not 64 bytes of `r || s`.
    InvalidSignatureLength = 3901,
}

#[contract]
pub struct P256Verifier;

fn public_key(e: &Env, key_data: &Bytes) -> BytesN<65> {
    let key: BytesN<65> = key_data
        .try_into()
        .unwrap_or_else(|_| panic_with_error!(e, P256Error::InvalidKey));
    if key.to_array()[0] != 0x04 {
        panic_with_error!(e, P256Error::InvalidKey);
    }
    key
}

#[contractimpl]
impl P256Verifier {
    /// Returns `true` or traps. An invalid signature traps inside the host.
    pub fn verify(e: Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        let key = public_key(&e, &key_data);
        let signature: BytesN<64> = sig_data
            .try_into()
            .unwrap_or_else(|_| panic_with_error!(&e, P256Error::InvalidSignatureLength));
        e.crypto()
            .secp256r1_verify(&key, &e.crypto().sha256(&hash), &signature);
        true
    }

    pub fn canonicalize_key(e: Env, key_data: Bytes) -> Bytes {
        public_key(&e, &key_data).into()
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
