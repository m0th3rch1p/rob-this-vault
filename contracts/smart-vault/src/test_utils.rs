//! Test fixture. Signatures are real P-256 signatures checked by the real
//! verifier contracts through `__check_auth`; `mock_all_auths` is used only to
//! arrange state, never to support a security claim.
extern crate std;

use std::cell::Cell;

use p256::ecdsa::{signature::Signer as _, Signature, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits, ScAddress,
        ScErrorType, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, ToXdr, VecM,
        WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, InvokeError, Map, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::{
    smart_account::{AuthDigestPreimage, AuthPayload, Signer},
    verifiers::webauthn::WebAuthnSigData,
};

use crate::*;

pub const START_LEDGER: u32 = 1_000;
pub const START_TIME: u64 = 1_800_000_000;
pub const PEG: i128 = 100_000_000_000_000; // 1.00 at 14 decimals
pub const USDC: i128 = 10_000_000; // one token at 7 decimals

#[contracttype]
enum OracleKey {
    Price,
    Decimals,
    Broken,
}

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set(e: Env, price: Option<PriceData>) {
        e.storage().instance().set(&OracleKey::Price, &price);
    }
    pub fn set_decimals(e: Env, decimals: u32) {
        e.storage().instance().set(&OracleKey::Decimals, &decimals);
    }
    pub fn set_broken(e: Env, broken: bool) {
        e.storage().instance().set(&OracleKey::Broken, &broken);
    }
    pub fn lastprice(e: Env, _asset: Asset) -> Option<PriceData> {
        if e.storage().instance().get(&OracleKey::Broken) == Some(true) {
            panic!("oracle down");
        }
        e.storage()
            .instance()
            .get(&OracleKey::Price)
            .unwrap_or(None)
    }
    pub fn decimals(e: Env) -> u32 {
        e.storage()
            .instance()
            .get(&OracleKey::Decimals)
            .unwrap_or(14)
    }
}

#[derive(Clone)]
pub struct TestKey {
    pub secret: SigningKey,
    pub kind: KeyKind,
}

impl TestKey {
    pub fn new(seed: u8) -> Self {
        TestKey {
            secret: SigningKey::from_slice(&[seed; 32]).unwrap(),
            kind: KeyKind::P256,
        }
    }

    pub fn passkey(seed: u8) -> Self {
        TestKey {
            kind: KeyKind::WebAuthn,
            ..Self::new(seed)
        }
    }

    pub fn public(&self, e: &Env) -> BytesN<65> {
        let point = self.secret.verifying_key().to_encoded_point(false);
        BytesN::from_array(e, point.as_bytes().try_into().unwrap())
    }

    pub fn key(&self, e: &Env) -> Key {
        Key {
            kind: self.kind,
            public_key: self.public(e),
        }
    }

    /// Low-S `r || s` over ECDSA-SHA256(message).
    pub fn raw_signature(&self, message: &[u8]) -> [u8; 64] {
        let signature: Signature = self.secret.sign(message);
        let signature = signature.normalize_s().unwrap_or(signature);
        signature.to_bytes().into()
    }

    pub fn sig_data(&self, e: &Env, digest: &[u8; 32]) -> Bytes {
        match self.kind {
            KeyKind::P256 => Bytes::from_array(e, &self.raw_signature(digest)),
            KeyKind::WebAuthn => {
                let mut client =
                    std::string::String::from(r#"{"type":"webauthn.get","challenge":""#);
                client.push_str(&base64url(digest));
                client.push_str(r#""}"#);
                let client_data = Bytes::from_slice(e, client.as_bytes());

                let mut authenticator = [0u8; 37];
                authenticator[32] = 0x05; // user present and verified
                let mut message = authenticator.to_vec();
                message.extend_from_slice(&e.crypto().sha256(&client_data).to_array());

                WebAuthnSigData {
                    signature: BytesN::from_array(e, &self.raw_signature(&message)),
                    authenticator_data: Bytes::from_array(e, &authenticator),
                    client_data,
                }
                .to_xdr(e)
            }
        }
    }
}

fn base64url(input: &[u8]) -> std::string::String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = std::string::String::new();
    for chunk in input.chunks(3) {
        let mut block = [0u8; 3];
        block[..chunk.len()].copy_from_slice(chunk);
        let n = u32::from_be_bytes([0, block[0], block[1], block[2]]);
        for i in 0..=chunk.len() {
            out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

pub const CAP: i128 = 15 * USDC;
pub const FUNDS: i128 = 100 * USDC;

/// What to deploy.
#[derive(Clone)]
pub struct Setup {
    pub owner: TestKey,
    pub wasm: bool,
    pub cap: i128,
    pub transfer_delay: u32,
    pub recovery_delay: u32,
    pub recovery: bool,
    pub guardians: bool,
    pub freeze: bool,
}

impl Setup {
    /// Every second factor, a freeze key and production delays.
    pub fn full() -> Self {
        Setup {
            owner: TestKey::new(1),
            wasm: false,
            cap: CAP,
            transfer_delay: PRODUCTION_TRANSFER_DELAY,
            recovery_delay: PRODUCTION_RECOVERY_DELAY,
            recovery: true,
            guardians: true,
            freeze: true,
        }
    }

    /// The owner key and nothing else.
    pub fn bare() -> Self {
        Setup {
            recovery: false,
            guardians: false,
            freeze: false,
            ..Self::full()
        }
    }

    pub fn build(self) -> Fixture {
        Fixture::build(self)
    }
}

/// A signed entry and the call it authorizes.
pub struct Signed {
    entry: SorobanAuthorizationEntry,
    contract: Address,
    name: &'static str,
    args: Vec<Val>,
}

pub struct Fixture {
    pub e: Env,
    pub vault: Address,
    pub p256: Address,
    pub webauthn: Address,
    pub oracle: Address,
    pub token: Address,
    pub dest: Address,
    pub owner: TestKey,
    pub recovery: TestKey,
    pub guardians: [TestKey; 3],
    pub freeze: TestKey,
    pub session: TestKey,
    pub setup: Setup,
    nonce: Cell<i64>,
}

impl Fixture {
    pub fn bare() -> Self {
        Setup::bare().build()
    }

    pub fn enrolled() -> Self {
        Setup::full().build()
    }

    /// With `setup.wasm`, the contracts run as the built `.wasm` files, so that
    /// measured costs include the VM.
    pub fn build(setup: Setup) -> Self {
        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = START_LEDGER;
            l.timestamp = START_TIME;
        });
        let (p256, webauthn) = if setup.wasm {
            (
                e.register(wasm_file("p256_verifier").as_slice(), ()),
                e.register(wasm_file("webauthn_verifier").as_slice(), ()),
            )
        } else {
            (
                e.register(p256_verifier::P256Verifier, ()),
                e.register(webauthn_verifier::WebAuthnVerifier, ()),
            )
        };
        let oracle = e.register(MockOracle, ());
        MockOracleClient::new(&e, &oracle).set(&Some(PriceData {
            price: PEG,
            timestamp: START_TIME,
        }));
        let admin = Address::generate(&e);
        let token = e.register_stellar_asset_contract_v2(admin).address();
        let recovery = TestKey::new(2);
        let guardians = [TestKey::new(3), TestKey::new(4), TestKey::new(5)];
        let freeze = TestKey::new(6);
        let mut protection = Protection {
            recovery_key: Vec::new(&e),
            guardians: Vec::new(&e),
            freeze_keys: Vec::new(&e),
        };
        if setup.recovery {
            protection.recovery_key.push_back(recovery.key(&e));
        }
        if setup.guardians {
            for g in &guardians {
                protection.guardians.push_back(g.key(&e));
            }
        }
        if setup.freeze {
            protection.freeze_keys.push_back(freeze.key(&e));
        }
        let args = (
            setup.owner.key(&e),
            Verifiers {
                p256: p256.clone(),
                webauthn: webauthn.clone(),
            },
            OracleConfig {
                oracle: oracle.clone(),
                asset: Asset::Other(Symbol::new(&e, "USDC")),
                decimals: 14,
            },
            Policy {
                token: token.clone(),
                instant_daily_cap: setup.cap,
                transfer_delay_ledgers: setup.transfer_delay,
                recovery_delay_ledgers: setup.recovery_delay,
            },
            protection,
        );
        let vault = if setup.wasm {
            e.register(wasm_file("smart_vault").as_slice(), args)
        } else {
            e.register(SmartVault, args)
        };
        e.mock_all_auths();
        StellarAssetClient::new(&e, &token).mint(&vault, &FUNDS);
        e.set_auths(&[]);
        let dest = Address::generate(&e);
        Fixture {
            e,
            vault,
            p256,
            webauthn,
            oracle,
            token,
            dest,
            owner: setup.owner.clone(),
            recovery,
            guardians,
            freeze,
            session: TestKey::new(7),
            setup,
            nonce: Cell::new(1),
        }
    }

    pub fn client(&self) -> SmartVaultClient<'_> {
        SmartVaultClient::new(&self.e, &self.vault)
    }

    /// Runs state-changing calls with mocked auth, then turns mocking off.
    pub fn arrange<R>(&self, f: impl FnOnce(SmartVaultClient<'_>) -> R) -> R {
        self.e.mock_all_auths();
        let out = f(self.client());
        self.e.set_auths(&[]);
        out
    }

    pub fn guardian_keys(&self) -> Vec<Key> {
        vec![
            &self.e,
            self.guardians[0].key(&self.e),
            self.guardians[1].key(&self.e),
            self.guardians[2].key(&self.e),
        ]
    }

    pub fn grant(&self) -> SessionGrant {
        SessionGrant {
            key: self.session.key(&self.e),
            token: self.token.clone(),
            max_per_tx: 10 * USDC,
            daily_cap: 25 * USDC,
            expires_at_ledger: START_LEDGER + 100_000,
            destinations: vec![&self.e, self.dest.clone()],
        }
    }

    /// Queues the grant, waits out the delay and executes it.
    pub fn add_session(&self, grant: &SessionGrant) -> u32 {
        self.apply_change(Change::AddSession(grant.clone()));
        self.client()
            .get_sessions()
            .keys()
            .last()
            .expect("session rule")
    }

    /// Queues `change`, waits and executes it, with mocked auth.
    pub fn apply_change(&self, change: Change) {
        let id = self.arrange(|v| v.queue_change(&change));
        self.advance(self.setup.transfer_delay);
        self.client().execute_change(&id);
    }

    pub fn advance(&self, ledgers: u32) {
        self.e.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp += u64::from(ledgers) * 5;
        });
    }

    pub fn now(&self) -> u32 {
        self.e.ledger().sequence()
    }

    pub fn set_price(&self, price: i128, timestamp: u64) {
        MockOracleClient::new(&self.e, &self.oracle).set(&Some(PriceData { price, timestamp }));
    }

    pub fn balance(&self, of: &Address) -> i128 {
        TokenClient::new(&self.e, &self.token).balance(of)
    }

    pub fn rule(&self, role: Role) -> u32 {
        self.client()
            .get_rules()
            .iter()
            .find(|(_, r)| *r == role)
            .expect("rule for role")
            .0
    }

    pub fn owner_rule(&self) -> u32 {
        self.rule(Role::Owner)
    }

    /// The unfreeze rule that pairs the owner with `factor`.
    pub fn unfreeze_rule_for(&self, factor: &TestKey) -> u32 {
        self.rule(Role::Unfreeze(factor.public(&self.e)))
    }

    pub fn unfreeze_rule(&self) -> u32 {
        self.unfreeze_rule_for(&self.recovery)
    }

    pub fn signer(&self, key: &TestKey) -> Signer {
        let verifier = match key.kind {
            KeyKind::P256 => &self.p256,
            KeyKind::WebAuthn => &self.webauthn,
        };
        Signer::External(verifier.clone(), Bytes::from(key.public(&self.e)))
    }

    pub fn ctx(&self, contract: &Address, name: &str, args: Vec<Val>) -> Context {
        Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.e, name),
            args,
        })
    }

    pub fn own(&self, name: &str, args: Vec<Val>) -> Context {
        self.ctx(&self.vault, name, args)
    }

    pub fn transfer(&self, to: &Address, amount: i128) -> Context {
        self.ctx(
            &self.token,
            "transfer",
            (self.vault.clone(), to.clone(), amount).into_val(&self.e),
        )
    }

    pub fn payload(
        &self,
        rule_ids: &[u32],
        signers: &[&TestKey],
        signature_payload: &BytesN<32>,
    ) -> AuthPayload {
        let mut ids = Vec::new(&self.e);
        for id in rule_ids {
            ids.push_back(*id);
        }
        let mut bound = Bytes::from(self.client().get_auth_epoch());
        bound.extend_from_array(&signature_payload.to_array());
        let digest = AuthDigestPreimage {
            account: self.vault.clone(),
            signature_payload: self.e.crypto().sha256(&bound).to_bytes(),
            context_rule_ids: ids.clone(),
        }
        .digest(&self.e)
        .to_array();
        let mut map = Map::new(&self.e);
        for key in signers {
            map.set(self.signer(key), key.sig_data(&self.e, &digest));
        }
        AuthPayload {
            signers: map,
            context_rule_ids: ids,
        }
    }

    /// Invokes `__check_auth` alone. `Err` is the contract error code.
    pub fn check(
        &self,
        rule_ids: &[u32],
        signers: &[&TestKey],
        contexts: &[Context],
    ) -> Result<(), u32> {
        let hash = BytesN::from_array(&self.e, &[9; 32]);
        let payload = self.payload(rule_ids, signers, &hash);
        self.check_raw(&hash, payload, contexts)
    }

    pub fn check_raw(
        &self,
        hash: &BytesN<32>,
        payload: AuthPayload,
        contexts: &[Context],
    ) -> Result<(), u32> {
        let mut list = Vec::new(&self.e);
        for c in contexts {
            list.push_back(c.clone());
        }
        match self.e.try_invoke_contract_check_auth::<VaultError>(
            &self.vault,
            hash,
            payload.into_val(&self.e),
            &list,
        ) {
            Ok(()) => Ok(()),
            Err(Ok(error)) => Err(error as u32),
            Err(Err(InvokeError::Contract(code))) => Err(code),
            // A host trap, e.g. a failed signature verification.
            Err(Err(InvokeError::Abort)) => Err(u32::MAX),
        }
    }

    /// Installs a real signed authorization entry for the next call to
    /// `contract.name(args)`.
    #[allow(clippy::too_many_arguments)]
    pub fn sign_call(
        &self,
        rule_ids: &[u32],
        signers: &[&TestKey],
        contract: &Address,
        name: &str,
        args: Vec<Val>,
        nonce: i64,
        expiration: u32,
    ) {
        let entry = self.entry(rule_ids, signers, contract, name, args, nonce, expiration);
        self.e.set_auths(&[entry]);
    }

    /// A signed authorization entry, to submit now or weeks later.
    #[allow(clippy::too_many_arguments)]
    pub fn entry(
        &self,
        rule_ids: &[u32],
        signers: &[&TestKey],
        contract: &Address,
        name: &str,
        args: Vec<Val>,
        nonce: i64,
        expiration: u32,
    ) -> SorobanAuthorizationEntry {
        let mut sc_args = std::vec::Vec::new();
        for arg in args.iter() {
            sc_args.push(ScVal::try_from_val(&self.e, &arg).unwrap());
        }
        let invocation = SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: ScAddress::from(contract),
                function_name: name.try_into().unwrap(),
                args: sc_args.try_into().unwrap(),
            }),
            sub_invocations: VecM::default(),
        };
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: self.e.ledger().network_id().to_array().into(),
            nonce,
            signature_expiration_ledger: expiration,
            invocation: invocation.clone(),
        });
        let xdr = preimage.to_xdr(Limits::none()).unwrap();
        let hash: BytesN<32> = self
            .e
            .crypto()
            .sha256(&Bytes::from_slice(&self.e, &xdr))
            .to_bytes();
        let payload: Val = self.payload(rule_ids, signers, &hash).into_val(&self.e);
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: ScAddress::from(&self.vault),
                nonce,
                signature_expiration_ledger: expiration,
                signature: ScVal::try_from_val(&self.e, &payload).unwrap(),
            }),
            root_invocation: invocation,
        }
    }

    /// Signs a call of `contract.name(args)` that stays valid for a long time.
    pub fn presign(
        &self,
        rule: u32,
        signers: &[&TestKey],
        contract: &Address,
        name: &'static str,
        args: Vec<Val>,
    ) -> Signed {
        let entry = self.entry(
            &[rule],
            signers,
            contract,
            name,
            args.clone(),
            self.next_nonce(),
            self.now() + 500_000,
        );
        Signed {
            entry,
            contract: contract.clone(),
            name,
            args,
        }
    }

    /// Submits an entry made earlier. `Err` as for [`Fixture::call`].
    pub fn submit(&self, signed: &Signed) -> Result<(), u32> {
        self.e.set_auths(core::slice::from_ref(&signed.entry));
        self.invoke(&signed.contract, signed.name, signed.args.clone())
            .map(|_| ())
    }

    fn invoke(&self, contract: &Address, name: &str, args: Vec<Val>) -> Result<Val, u32> {
        let out = self.e.try_invoke_contract::<Val, soroban_sdk::Error>(
            contract,
            &Symbol::new(&self.e, name),
            args,
        );
        self.e.set_auths(&[]);
        match out {
            Ok(Ok(value)) => Ok(value),
            Err(Ok(error)) if error.is_type(ScErrorType::Contract) => Err(error.get_code()),
            _ => Err(u32::MAX),
        }
    }

    fn next_nonce(&self) -> i64 {
        let n = self.nonce.get();
        self.nonce.set(n + 1);
        n
    }

    /// Real end-to-end call of a vault function: signed authorization entry,
    /// host auth, `__check_auth`, then the function. `Ok` is the return value;
    /// `Err` is the function's error code, or `u32::MAX` if auth failed.
    pub fn call(
        &self,
        rule: u32,
        signers: &[&TestKey],
        name: &str,
        args: Vec<Val>,
    ) -> Result<Val, u32> {
        self.sign_call(
            &[rule],
            signers,
            &self.vault,
            name,
            args.clone(),
            self.next_nonce(),
            self.now() + 100,
        );
        self.invoke(&self.vault, name, args)
    }

    /// [`Fixture::call`] without the return value.
    pub fn run(
        &self,
        rule: u32,
        signers: &[&TestKey],
        name: &str,
        args: Vec<Val>,
    ) -> Result<(), u32> {
        self.call(rule, signers, name, args).map(|_| ())
    }

    /// The owner key signs a call of another contract.
    pub fn sign_and_call(
        &self,
        rule: u32,
        contract: &Address,
        name: &'static str,
        args: Vec<Val>,
    ) -> Result<(), u32> {
        let signed = self.presign(rule, &[&self.owner], contract, name, args);
        self.submit(&signed)
    }

    /// The owner key alone.
    pub fn owner_run(&self, name: &str, args: Vec<Val>) -> Result<(), u32> {
        self.run(self.owner_rule(), &[&self.owner], name, args)
    }

    pub fn queue_transfer(&self, to: &Address, amount: i128) -> Result<u32, u32> {
        let args = (self.token.clone(), to.clone(), amount).into_val(&self.e);
        self.call(self.owner_rule(), &[&self.owner], "queue_transfer", args)
            .map(|v| u32::try_from_val(&self.e, &v).unwrap())
    }

    pub fn queue_change(&self, change: Change) -> Result<u32, u32> {
        let args = (change,).into_val(&self.e);
        self.call(self.owner_rule(), &[&self.owner], "queue_change", args)
            .map(|v| u32::try_from_val(&self.e, &v).unwrap())
    }

    /// Real end-to-end `token.transfer` out of the vault, to `to`.
    pub fn pay(&self, rule: u32, key: &TestKey, to: &Address, amount: i128) -> bool {
        self.sign_call(
            &[rule],
            &[key],
            &self.token,
            "transfer",
            (self.vault.clone(), to.clone(), amount).into_val(&self.e),
            self.next_nonce(),
            self.now() + 100,
        );
        let result = TokenClient::new(&self.e, &self.token).try_transfer(&self.vault, to, &amount);
        self.e.set_auths(&[]);
        result.is_ok()
    }

    pub fn send(&self, rule: u32, key: &TestKey, amount: i128) -> bool {
        self.pay(rule, key, &self.dest, amount)
    }

    /// The owner key pays `dest` instantly.
    pub fn owner_send(&self, amount: i128) -> bool {
        self.send(self.owner_rule(), &self.owner, amount)
    }

    /// What `__check_auth` says about the owner key paying `dest`. Records the
    /// spend when it passes.
    pub fn owner_check(&self, amount: i128) -> Result<(), u32> {
        self.check(
            &[self.owner_rule()],
            &[&self.owner],
            &[self.transfer(&self.dest, amount)],
        )
    }

    /// Signature of `key` over the recovery challenge for itself.
    pub fn proof(&self, key: &TestKey) -> Bytes {
        let challenge = self
            .client()
            .recovery_challenge(&key.key(&self.e))
            .to_array();
        key.sig_data(&self.e, &challenge)
    }

    /// Real end-to-end `initiate_recovery`.
    pub fn initiate(
        &self,
        rule: u32,
        signers: &[&TestKey],
        initiator: Initiator,
        new_owner: &TestKey,
    ) -> Result<(), u32> {
        let args = (initiator, new_owner.key(&self.e), self.proof(new_owner)).into_val(&self.e);
        self.run(rule, signers, "initiate_recovery", args)
    }

    pub fn recover_with_key(&self, new_owner: &TestKey) -> Result<(), u32> {
        self.initiate(
            self.rule(Role::Recovery),
            &[&self.recovery],
            Initiator::RecoveryKey,
            new_owner,
        )
    }

    pub fn recover_with_guardians(&self, i: u32, j: u32, new_owner: &TestKey) -> Result<(), u32> {
        self.initiate(
            self.rule(Role::Guardians(i, j)),
            &[&self.guardians[i as usize], &self.guardians[j as usize]],
            Initiator::Guardians(i, j),
            new_owner,
        )
    }

    pub fn panic_with_code(&self) -> Result<(), u32> {
        self.run(
            self.rule(Role::Freeze),
            &[&self.freeze],
            "set_frozen",
            (true,).into_val(&self.e),
        )
    }

    pub fn unfreeze_with(&self, factor: &TestKey) -> Result<(), u32> {
        self.run(
            self.unfreeze_rule_for(factor),
            &[&self.owner, factor],
            "set_frozen",
            (false,).into_val(&self.e),
        )
    }

    pub fn veto(&self) -> Result<(), u32> {
        self.owner_run("veto_recovery", Vec::new(&self.e))
    }

    pub fn veto_cosigned(&self, factor: &TestKey) -> Result<(), u32> {
        self.run(
            self.unfreeze_rule_for(factor),
            &[&self.owner, factor],
            "veto_recovery_cosigned",
            (factor.public(&self.e),).into_val(&self.e),
        )
    }

    pub fn rule_ids_since(&self, before: &Map<u32, Role>) -> std::vec::Vec<u32> {
        let now = self.client().get_rules();
        now.keys()
            .iter()
            .filter(|id| !before.contains_key(*id))
            .collect()
    }

    pub fn config(&self) -> VaultConfig {
        self.client().get_config()
    }
}

pub fn wasm_file(name: &str) -> std::vec::Vec<u8> {
    let target = std::env::var("CARGO_TARGET_DIR").expect("run through scripts/cargo.sh");
    let path = std::format!("{target}/wasm32v1-none/release/{name}.wasm");
    std::fs::read(&path).unwrap_or_else(|_| panic!("build the contracts first: {path}"))
}

/// Collapses a `try_` client result into the contract error code.
pub fn code<T, C>(
    result: Result<Result<T, C>, Result<VaultError, InvokeError>>,
) -> Result<(), u32> {
    match result {
        Ok(Ok(_)) => Ok(()),
        Err(Ok(error)) => Err(error as u32),
        Err(Err(InvokeError::Contract(code))) => Err(code),
        _ => Err(u32::MAX),
    }
}

pub fn err(error: VaultError) -> Result<(), u32> {
    Err(error as u32)
}
