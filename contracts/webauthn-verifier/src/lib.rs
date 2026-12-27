//! Stateless passkey verifier: a thin wrapper around the OpenZeppelin
//! `stellar-accounts` WebAuthn verification. No storage, admin or upgrade.
//!
//! `sig_data` is the XDR of `WebAuthnSigData`. The WebAuthn challenge must be
//! the base64url (unpadded) form of the 32-byte hash from the smart account.
//! Neither the origin nor the RP ID hash is checked on-chain.
#![no_std]

use soroban_sdk::{
    contract, contractimpl, panic_with_error, xdr::FromXdr, Bytes, BytesN, Env, Vec,
};
use stellar_accounts::verifiers::webauthn::{self, WebAuthnError, WebAuthnSigData};

#[contract]
pub struct WebAuthnVerifier;

#[contractimpl]
impl WebAuthnVerifier {
    pub fn verify(e: Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        let key: BytesN<65> = key_data
            .try_into()
            .unwrap_or_else(|_| panic_with_error!(&e, WebAuthnError::KeyDataInvalid));
        let sig = WebAuthnSigData::from_xdr(&e, &sig_data)
            .unwrap_or_else(|_| panic_with_error!(&e, WebAuthnError::SignaturePayloadInvalid));
        webauthn::verify(&e, &hash, &key, &sig)
    }

    pub fn canonicalize_key(e: Env, key_data: Bytes) -> Bytes {
        webauthn::canonicalize_key(&e, &key_data)
    }

    pub fn batch_canonicalize_key(e: Env, key_data: Vec<Bytes>) -> Vec<Bytes> {
        webauthn::batch_canonicalize_key(&e, &key_data)
    }
}

#[cfg(test)]
mod test;
