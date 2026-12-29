//! A plain OpenZeppelin smart account with one key, before and after the latch.
//! Signatures are real P-256 signatures, checked by the real verifier through the
//! wallet's own `__check_auth`. Auth is mocked only for the helpers' addresses.
extern crate std;

use std::{cell::Cell, string::ToString, vec::Vec as List};

use p256::ecdsa::{signature::Signer as _, Signature, SigningKey};
use soroban_sdk::{
    auth::CustomAccountInterface,
    contract, contractimpl,
    crypto::Hash,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits, ScAddress,
        ScErrorType, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{
    add_context_rule, do_check_auth, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType,
    ExecutionEntryPoint, Signer, SmartAccount, SmartAccountError,
};

use crate::*;

/// Copies of the wallets that exist on mainnet.
mod copies;
/// The programs that wallets on mainnet run.
mod mainnet;

// ---- an ordinary wallet, as OpenZeppelin's example has it ---------------------------

#[contract]
struct Wallet;

#[contractimpl]
impl Wallet {
    pub fn __constructor(e: Env, signers: Vec<Signer>, policies: Map<Address, Val>) {
        add_context_rule(
            &e,
            &ContextRuleType::Default,
            &String::from_str(&e, "default"),
            None,
            &signers,
            &policies,
        );
    }
    pub fn upgrade(e: Env, _wasm: BytesN<32>, _operator: Address) {
        e.current_contract_address().require_auth();
    }
}

#[contractimpl]
impl CustomAccountInterface for Wallet {
    type Signature = AuthPayload;
    type Error = SmartAccountError;
    fn __check_auth(
        e: Env,
        payload: Hash<32>,
        signatures: AuthPayload,
        contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        do_check_auth(&e, &payload, &signatures, &contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for Wallet {}
#[contractimpl(contracttrait)]
impl ExecutionEntryPoint for Wallet {}

/// A policy that has nothing against anything.
#[contract]
struct Friendly;

#[contractimpl]
impl Friendly {
    pub fn install(_e: Env, _params: Val, _rule: Val, _account: Address) {}
    pub fn uninstall(_e: Env, _rule: Val, _account: Address) {}
    pub fn enforce(_e: Env, _context: Context, _signers: Val, _rule: Val, _account: Address) {}
}

/// Wants a signature, like the threshold policy that many wallets on mainnet carry.
#[contract]
struct OneSignature;

#[contractimpl]
impl OneSignature {
    pub fn install(_e: Env, _params: Val, _rule: Val, _account: Address) {}
    pub fn uninstall(_e: Env, _rule: Val, _account: Address) {}
    pub fn enforce(_e: Env, _context: Context, signers: Vec<Val>, _rule: Val, _account: Address) {
        assert!(!signers.is_empty());
    }
}

/// Stands for a wallet built with a library version whose rules have fewer fields.
#[contract]
struct OldWallet;

#[contractimpl]
impl OldWallet {
    fn rule(e: &Env, signers: u32) -> Map<Symbol, Val> {
        let mut rule = Map::new(e);
        rule.set(Symbol::new(e, "id"), 0u32.into_val(e));
        rule.set(
            Symbol::new(e, "signers"),
            Vec::from_iter(e, 0..signers).into_val(e),
        );
        rule.set(
            Symbol::new(e, "policies"),
            Vec::<Address>::new(e).into_val(e),
        );
        rule
    }
    pub fn attach(e: Env, latch: Address, settings: Settings) {
        LatchContractClient::new(&e, &latch).install(
            &settings,
            &Self::rule(&e, 1),
            &e.current_contract_address(),
        );
    }
    pub fn asks(e: Env, latch: Address, context: Context, present: u32) -> bool {
        let signers = Vec::from_iter(&e, (0..present).map(|i| i.into_val(&e)));
        let client = LatchContractClient::new(&e, &latch);
        let me = e.current_contract_address();
        let yes = client.can_enforce(&context, &signers, &Self::rule(&e, 1), &me);
        assert_eq!(
            yes,
            client
                .try_enforce(&context, &signers, &Self::rule(&e, 1), &me)
                .is_ok()
        );
        yes
    }
}

// ---- the scene ---------------------------------------------------------------------

const USD: i128 = 10_000_000;
const DELAY: u32 = 17_280;
const OK: Result<(), u32> = Ok(());

fn no(error: LatchError) -> Result<(), u32> {
    Err(error as u32)
}

struct Scene {
    e: Env,
    latch: Address,
    wallet: Address,
    p256: Address,
    token: Address,
    thief: Address,
    helpers: [Address; 3],
    owner: SigningKey,
    paper: SigningKey,
    alarm: SigningKey,
    nonce: Cell<i64>,
    /// The OpenZeppelin release the wallet's program was built with, 0.x.
    library: u32,
    /// The wallet's rules for the key in the phone, the main one first, and the
    /// number that key has in each.
    rules: List<(u32, u32)>,
    /// Its rules for other keys.
    others: List<u32>,
    /// The rule a rescue goes through. Nobody signs a rescue.
    way_out: Cell<u32>,
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_slice(&[seed; 32]).unwrap()
}

impl Scene {
    /// $100 in a wallet with one key and no rules to speak of.
    fn plain() -> Self {
        Self::running(None, 8)
    }

    /// The same with another program: these bytes instead of [`Wallet`].
    fn running(program: Option<&[u8]>, library: u32) -> Self {
        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = 1_000;
            l.timestamp = 1_800_000_000;
        });
        let p256 = e.register(p256_verifier::P256Verifier, ());
        let latch = e.register(LatchContract, ());
        let token = e
            .register_stellar_asset_contract_v2(Address::generate(&e))
            .address();
        let owner = key(1);
        let signers = vec![
            &e,
            Signer::External(p256.clone(), public(&e, &owner).into()),
        ];
        let args = (signers, Map::<Address, Val>::new(&e));
        let wallet = match program {
            Some(wasm) => e.register(wasm, args),
            None => e.register(Wallet, args),
        };
        e.mock_all_auths();
        StellarAssetClient::new(&e, &token).mint(&wallet, &(100 * USD));
        e.set_auths(&[]);
        Scene {
            thief: Address::generate(&e),
            helpers: [
                Address::generate(&e),
                Address::generate(&e),
                Address::generate(&e),
            ],
            latch,
            wallet,
            p256,
            token,
            owner,
            paper: key(6),
            alarm: key(7),
            nonce: Cell::new(1),
            library,
            rules: std::vec![(0, 0)],
            others: List::new(),
            way_out: Cell::new(0),
            e,
        }
    }

    /// The same wallet after its owner signed once.
    fn latched() -> Self {
        let s = Self::plain();
        assert_eq!(s.attach(0, &s.settings()), OK);
        s
    }

    fn settings(&self) -> Settings {
        Settings {
            token: self.token.clone(),
            daily: 15 * USD,
            delay: DELAY,
            codes: vec![
                &self.e,
                public(&self.e, &self.paper),
                public(&self.e, &self.alarm),
            ],
            helpers: Vec::from_iter(&self.e, self.helpers.iter().cloned()),
        }
    }

    fn client(&self) -> LatchContractClient<'_> {
        LatchContractClient::new(&self.e, &self.latch)
    }
    fn state(&self) -> Latch {
        self.client().get(&self.wallet).unwrap()
    }
    fn balance(&self, of: &Address) -> i128 {
        TokenClient::new(&self.e, &self.token).balance(of) / USD
    }
    fn pass(&self, ledgers: u32) {
        self.e.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp += u64::from(ledgers) * 5;
        });
    }
    fn signer(&self, k: &SigningKey) -> Signer {
        Signer::External(self.p256.clone(), public(&self.e, k).into())
    }

    /// A call the wallet signs: the entry can be sent now or weeks later.
    fn signed(
        &self,
        rule: u32,
        keys: &[&SigningKey],
        contract: &Address,
        name: &str,
        args: &Vec<Val>,
    ) -> SorobanAuthorizationEntry {
        let e = &self.e;
        let nonce = self.nonce.replace(self.nonce.get() + 1);
        let expiration = e.ledger().sequence() + 500_000;
        let sc: List<ScVal> = args
            .iter()
            .map(|a| ScVal::try_from_val(e, &a).unwrap())
            .collect();
        let invocation = SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: ScAddress::from(contract),
                function_name: name.try_into().unwrap(),
                args: sc.try_into().unwrap(),
            }),
            sub_invocations: VecM::default(),
        };
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: e.ledger().network_id().to_array().into(),
            nonce,
            signature_expiration_ledger: expiration,
            invocation: invocation.clone(),
        });
        let hash = e
            .crypto()
            .sha256(&Bytes::from_slice(
                e,
                &preimage.to_xdr(Limits::none()).unwrap(),
            ))
            .to_bytes();
        let context_rule_ids = vec![e, rule];
        let digest = match self.library {
            5 => hash.to_array(),
            7 => {
                let mut bytes = Bytes::from(hash);
                bytes.append(&context_rule_ids.clone().to_xdr(e));
                e.crypto().sha256(&bytes).to_array()
            }
            _ => AuthDigestPreimage {
                account: self.wallet.clone(),
                signature_payload: hash,
                context_rule_ids: context_rule_ids.clone(),
            }
            .digest(e)
            .to_array(),
        };
        let mut signers = Map::new(e);
        for k in keys {
            signers.set(self.signer(k), Bytes::from_array(e, &sign(k, &digest)));
        }
        let payload: Val = if self.library == 5 {
            vec![e, signers].into_val(e)
        } else {
            AuthPayload {
                signers,
                context_rule_ids,
            }
            .into_val(e)
        };
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: ScAddress::from(&self.wallet),
                nonce,
                signature_expiration_ledger: expiration,
                signature: ScVal::try_from_val(e, &payload).unwrap(),
            }),
            root_invocation: invocation,
        }
    }

    /// `Err` is the error the called function gave, or for a refused signature the
    /// one the latch gave for this call.
    fn send(
        &self,
        entry: &SorobanAuthorizationEntry,
        contract: &Address,
        name: &str,
        args: &Vec<Val>,
    ) -> Result<(), u32> {
        self.e.set_auths(core::slice::from_ref(entry));
        let out = self.e.try_invoke_contract::<Val, soroban_sdk::Error>(
            contract,
            &Symbol::new(&self.e, name),
            args.clone(),
        );
        self.e.set_auths(&[]);
        match out {
            Ok(_) => Ok(()),
            Err(Ok(error)) if error.is_type(ScErrorType::Contract) => Err(error.get_code()),
            _ => Err(u32::MAX),
        }
    }

    /// The wallet makes a call with these keys, under a rule. A refusal by the latch
    /// reaches the caller only as "not authorized", so its reason is asked for apart.
    fn act(
        &self,
        rule: u32,
        keys: &[&SigningKey],
        contract: &Address,
        name: &str,
        args: Vec<Val>,
    ) -> Result<(), u32> {
        let entry = self.signed(rule, keys, contract, name, &args);
        let said = self.send(&entry, contract, name, &args);
        if said != Err(u32::MAX) || self.client().get(&self.wallet).is_none() {
            return said;
        }
        Err(self.reason(rule, keys, contract, name, &args))
    }

    fn reason(
        &self,
        rule: u32,
        keys: &[&SigningKey],
        contract: &Address,
        name: &str,
        args: &Vec<Val>,
    ) -> u32 {
        let e = &self.e;
        let context = Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(e, name),
            args: args.clone(),
        });
        let fields = self.rule(rule);
        let signers: Vec<Signer> = field(e, &fields, "signers");
        let present: Vec<Val> = Vec::from_iter(
            e,
            keys.iter()
                .filter(|k| signers.contains(self.signer(k)))
                .map(|k| self.signer(k).into_val(e)),
        );
        e.mock_all_auths();
        let out = self
            .client()
            .try_enforce(&context, &present, &fields, &self.wallet);
        e.set_auths(&[]);
        match out {
            Err(Ok(error)) => error.get_code(),
            other => panic!("the latch has nothing against {name}: {other:?}"),
        }
    }

    /// The rule exactly as the wallet's program hands it to the latch.
    fn rule(&self, id: u32) -> Map<Symbol, Val> {
        self.e.invoke_contract(
            &self.wallet,
            &Symbol::new(&self.e, "get_context_rule"),
            (id,).into_val(&self.e),
        )
    }

    fn main(&self) -> u32 {
        self.rules[0].0
    }
    fn attach(&self, rule: u32, settings: &Settings) -> Result<(), u32> {
        let args = (rule, self.latch.clone(), settings.clone()).into_val(&self.e);
        self.act(rule, &[&self.owner], &self.wallet, "add_policy", args)
    }
    /// Puts the latch on every rule of the wallet, whatever it has there already. One
    /// signature each, and the main rule last, because afterwards everything waits.
    fn protect(&self) {
        let main = self.rule(self.main());
        if !field::<Vec<Address>>(&self.e, &main, "policies").is_empty() {
            self.add_way_out();
        }
        let mine = self.rules.iter().rev().map(|(rule, _)| *rule);
        for rule in self.others.iter().copied().chain(mine) {
            let args = (rule, self.latch.clone(), self.settings()).into_val(&self.e);
            let said = self.act(
                self.main(),
                &[&self.owner],
                &self.wallet,
                "add_policy",
                args,
            );
            assert_eq!(said, OK);
        }
    }
    /// Another policy may ask for a signature, and a rescue has none. So it gets a rule
    /// of its own, with the latch and without any key.
    fn add_way_out(&self) {
        let e = &self.e;
        let mut latch = Map::<Address, Val>::new(e);
        latch.set(self.latch.clone(), self.settings().into_val(e));
        let args = (
            ContextRuleType::CallContract(self.wallet.clone()),
            String::from_str(e, "rescue"),
            None::<u32>,
            Vec::<Signer>::new(e),
            latch,
        )
            .into_val(e);
        let (main, keys) = (self.main(), [&self.owner]);
        assert_eq!(
            self.act(main, &keys, &self.wallet, "add_context_rule", args),
            OK
        );
        self.way_out.set(self.state().rules.last().unwrap());
    }
    fn pay_with(&self, k: &SigningKey, token: &Address, amount: i128) -> Result<(), u32> {
        self.act(
            self.main(),
            &[k],
            token,
            "transfer",
            (self.wallet.clone(), self.thief.clone(), amount).into_val(&self.e),
        )
    }
    /// The key in the phone sends dollars to the thief.
    fn pay(&self, usd: i128) -> Result<(), u32> {
        self.pay_with(&self.owner, &self.token, usd * USD)
    }
    /// The wallet calls something through its own `execute`.
    fn execute(&self, contract: &Address, name: &str, args: Vec<Val>) -> Result<(), u32> {
        self.act(
            self.main(),
            &[&self.owner],
            &self.wallet,
            "execute",
            (contract.clone(), Symbol::new(&self.e, name), args).into_val(&self.e),
        )
    }
    fn own(&self, name: &str, args: Vec<Val>) -> Result<(), u32> {
        self.execute(&self.latch, name, args)
    }
    fn call(&self, contract: &Address, name: &str, args: Vec<Val>) -> Call {
        Call {
            contract: contract.clone(),
            function: Symbol::new(&self.e, name),
            args,
        }
    }
    fn payment(&self, usd: i128) -> Call {
        self.call(
            &self.token,
            "transfer",
            (self.wallet.clone(), self.thief.clone(), usd * USD).into_val(&self.e),
        )
    }
    fn announce(&self, call: &Call) -> Result<(), u32> {
        self.own(
            "announce",
            (self.wallet.clone(), self.state().stamp, call.clone()).into_val(&self.e),
        )
    }
    fn freeze(&self, code: &SigningKey) -> bool {
        let signature = BytesN::from_array(
            &self.e,
            &sign(code, &self.client().challenge(&self.wallet).to_array()),
        );
        self.client()
            .try_freeze(&self.wallet, &public(&self.e, code), &signature)
            .is_ok()
    }
    fn vote(&self, helper: &Address, vote: &Vote) -> Result<(), u32> {
        let args = (helper.clone(), self.wallet.clone(), vote.clone()).into_val(&self.e);
        self.e.mock_auths(&[MockAuth {
            address: helper,
            invoke: &MockAuthInvoke {
                contract: &self.latch,
                fn_name: "vote",
                args,
                sub_invokes: &[],
            },
        }]);
        let out = self.client().try_vote(helper, &self.wallet, vote);
        self.e.set_auths(&[]);
        match out {
            Ok(_) => Ok(()),
            Err(Ok(error)) => Err(error.get_code()),
            Err(Err(_)) => Err(u32::MAX),
        }
    }
    /// Gives the wallet `new` instead of the key in the phone.
    fn plan(&self, new: &SigningKey) -> List<Call> {
        let e = &self.e;
        let mut plan = List::new();
        for (rule, id) in &self.rules {
            let gone = if self.library == 5 {
                (*rule, self.signer(&self.owner)).into_val(e)
            } else {
                (*rule, *id).into_val(e)
            };
            let new = (*rule, self.signer(new)).into_val(e);
            plan.push(self.call(&self.wallet, "add_signer", new));
            plan.push(self.call(&self.wallet, "remove_signer", gone));
        }
        plan
    }
    /// Takes the latch off the wallet's main rule.
    fn off(&self) -> Call {
        let args = if self.library == 5 {
            (self.main(), self.latch.clone()).into_val(&self.e)
        } else {
            let rule = self.rule(self.main());
            let policies: Vec<Address> = field(&self.e, &rule, "policies");
            let ids: Vec<u32> = field(&self.e, &rule, "policy_ids");
            let at = policies.first_index_of(&self.latch).unwrap();
            (self.main(), ids.get(at).unwrap()).into_val(&self.e)
        };
        self.call(&self.wallet, "remove_policy", args)
    }
    fn rescue(&self, plan: &[Call]) -> Vote {
        Vote::Rescue(Vec::from_iter(&self.e, plan.iter().cloned()))
    }
    /// Anybody sends this. No key signs it.
    fn unsigned(&self, call: &Call) -> bool {
        let name = call.function.to_string();
        let entry = self.signed(self.way_out.get(), &[], &call.contract, &name, &call.args);
        self.send(&entry, &call.contract, &name, &call.args).is_ok()
    }
}

fn public(e: &Env, k: &SigningKey) -> BytesN<65> {
    BytesN::from_array(
        e,
        k.verifying_key()
            .to_encoded_point(false)
            .as_bytes()
            .try_into()
            .unwrap(),
    )
}
fn sign(k: &SigningKey, message: &[u8]) -> [u8; 64] {
    let signature: Signature = k.sign(message);
    signature
        .normalize_s()
        .unwrap_or(signature)
        .to_bytes()
        .into()
}

// ---- before and after ----------------------------------------------------------------

#[test]
fn before_the_latch_one_key_sends_everything() {
    let s = Scene::plain();
    assert_eq!(s.pay(100), OK);
    assert_eq!(s.balance(&s.thief), 100);
}

#[test]
fn after_one_signature_only_the_days_limit_leaves_at_once() {
    let s = Scene::latched();
    assert_eq!(s.pay(85), no(LatchError::MustWait));
    assert_eq!(s.pay(10), OK);
    assert_eq!(s.pay(6), no(LatchError::MustWait));
    assert_eq!(s.pay(5), OK);
    assert_eq!(s.client().left(&s.wallet), 0);
    assert_eq!(s.pay(1), no(LatchError::MustWait));
    s.pass(DELAY);
    assert_eq!(s.pay(15), OK);
    assert_eq!(s.balance(&s.thief), 30);
}

#[test]
fn the_limit_counts_the_same_through_execute() {
    let s = Scene::latched();
    let send = |usd: i128| s.execute(&s.token, "transfer", s.payment(usd).args);
    assert_eq!(send(16), no(LatchError::MustWait));
    assert_eq!(send(10), OK);
    assert_eq!(s.pay(6), no(LatchError::MustWait));
    assert_eq!(send(5), OK);
    assert_eq!(send(1), no(LatchError::MustWait));
    assert_eq!(s.balance(&s.thief), 15);
}

#[test]
fn only_the_wallets_own_execute_stands_for_the_call_inside_it() {
    let s = Scene::latched();
    let e = &s.e;
    let inside = (
        s.token.clone(),
        Symbol::new(e, "transfer"),
        s.payment(1).args,
    );
    let three: Vec<Val> = inside.into_val(e);
    let mut four = three.clone();
    four.push_back(1u32.into_val(e));
    for (contract, name, args) in [
        (&s.thief, "execute", &three),
        (&s.wallet, "run", &three),
        (&s.wallet, "execute", &four),
    ] {
        let reason = s.reason(0, &[&s.owner], contract, name, args);
        assert_eq!(reason, LatchError::MustWait as u32, "{name}");
    }
}

#[test]
fn only_a_plain_transfer_out_of_the_wallet_is_a_payment() {
    let s = Scene::latched();
    let e = &s.e;
    let (w, t) = (s.wallet.clone(), s.thief.clone());
    let tries: [(&str, Vec<Val>); 4] = [
        // The same three kinds of value, but another call.
        ("burn_from", (w.clone(), t.clone(), USD).into_val(e)),
        ("transfer", (t.clone(), w.clone(), USD).into_val(e)),
        ("transfer", (w.clone(), t.clone(), USD, 1u32).into_val(e)),
        ("transfer", (w, t).into_val(e)),
    ];
    for (name, args) in &tries {
        let reason = s.reason(0, &[&s.owner], &s.token, name, args);
        assert_eq!(reason, LatchError::MustWait as u32, "{name}");
    }
}

#[test]
fn what_is_left_today_is_never_less_than_nothing() {
    let s = Scene::latched();
    assert_eq!(s.pay(10), OK);
    assert_eq!(s.client().left(&s.wallet), 5 * USD);
    // A lower limit counts what left before it.
    let lower = Settings {
        daily: 5 * USD,
        ..s.settings()
    };
    assert_eq!(s.vote(&s.helpers[0], &Vote::Open(lower.clone())), OK);
    let args = (s.wallet.clone(), lower).into_val(&s.e);
    assert_eq!(s.own("change", args), OK);
    assert_eq!(s.client().left(&s.wallet), 0);
    assert_eq!(s.pay(1), no(LatchError::MustWait));
}

#[test]
fn a_thief_with_the_key_finds_no_way_around_it() {
    let s = Scene::latched();
    let e = &s.e;
    let (w, t, me) = (&s.wallet, &s.thief, s.signer(&key(66)));
    let other = e
        .register_stellar_asset_contract_v2(Address::generate(e))
        .address();
    let none = Map::<Address, Val>::new(e);
    let far: Option<u32> = None;
    let rule = WalletClient::new(e, w).get_context_rule(&0);
    let context = Context::Contract(ContractContext {
        contract: s.token.clone(),
        fn_name: Symbol::new(e, "transfer"),
        args: s.payment(1).args,
    });
    let loose = Settings {
        daily: i128::MAX,
        ..s.settings()
    };
    let before = s.state();
    let tries: List<(&Address, &str, Vec<Val>)> = std::vec![
        // Take the latch off, or the rule it sits on.
        (w, "remove_policy", (0u32, 0u32).into_val(e)),
        (w, "remove_context_rule", (0u32,).into_val(e)),
        (
            w,
            "update_context_rule_valid_until",
            (0u32, Some(1_001u32)).into_val(e)
        ),
        (
            w,
            "update_context_rule_name",
            (0u32, String::from_str(e, "mine")).into_val(e)
        ),
        // Go around it with a rule or a key of their own.
        (
            w,
            "add_context_rule",
            (
                ContextRuleType::Default,
                String::from_str(e, "mine"),
                far,
                vec![e, me.clone()],
                none
            )
                .into_val(e)
        ),
        (w, "add_signer", (0u32, me.clone()).into_val(e)),
        (w, "remove_signer", (0u32, 0u32).into_val(e)),
        (w, "add_policy", (0u32, s.p256.clone(), 0u32).into_val(e)),
        // Replace the wallet's code.
        (
            w,
            "upgrade",
            (BytesN::from_array(e, &[7; 32]), t.clone()).into_val(e)
        ),
        // Let somebody else take the money later, burn it, or take what has no limit.
        (
            &s.token,
            "approve",
            (w.clone(), t.clone(), 100 * USD, 100_000u32).into_val(e)
        ),
        (&s.token, "burn", (w.clone(), 100 * USD).into_val(e)),
        (
            &s.token,
            "transfer",
            (w.clone(), t.clone(), 0i128).into_val(e)
        ),
        (
            &s.token,
            "transfer",
            (w.clone(), t.clone(), -5i128).into_val(e)
        ),
        (
            &s.token,
            "transfer",
            (w.clone(), t.clone(), i128::MAX).into_val(e)
        ),
        (
            &other,
            "transfer",
            (w.clone(), t.clone(), 1i128).into_val(e)
        ),
    ];
    for (contract, name, args) in &tries {
        // The token refuses a negative amount itself, before it asks the wallet.
        assert!(
            s.act(0, &[&s.owner], contract, name, args.clone()).is_err(),
            "{name}"
        );
        assert_eq!(
            s.reason(0, &[&s.owner], contract, name, args),
            LatchError::MustWait as u32,
            "{name}"
        );
        if *contract != w {
            assert_eq!(
                s.execute(contract, name, args.clone()),
                no(LatchError::MustWait),
                "execute {name}"
            );
        }
    }
    // Ask the latch itself to go away, to start again, or to forget what was spent.
    for (name, args) in [
        ("uninstall", (rule.clone(), w.clone()).into_val(e)),
        (
            "install",
            (loose.clone(), rule.clone(), w.clone()).into_val(e),
        ),
        (
            "enforce",
            (context.clone(), Vec::<Val>::new(e), rule.clone(), w.clone()).into_val(e),
        ),
        (
            "can_enforce",
            (context, Vec::<Val>::new(e), rule, w.clone()).into_val(e),
        ),
    ] {
        assert_eq!(s.own(name, args), no(LatchError::MustWait), "{name}");
    }
    // These the latch lets through and refuses by itself.
    assert_eq!(
        s.own("change", (w.clone(), loose).into_val(e)),
        no(LatchError::MustWait)
    );
    assert_eq!(
        s.own("stop_rescue", (w.clone(),).into_val(e)),
        no(LatchError::NotYours)
    );
    assert_eq!(
        s.own(
            "vote",
            (w.clone(), w.clone(), Vote::Open(s.settings())).into_val(e)
        ),
        no(LatchError::NotAHelper)
    );
    assert_eq!(s.state(), before);
    assert_eq!(s.balance(t), 0);
}

#[test]
fn signing_for_the_wallet_cannot_enter_the_latch_from_outside() {
    // Called directly, the latch would have to be entered twice.
    let s = Scene::latched();
    let e = &s.e;
    let rule = WalletClient::new(e, &s.wallet).get_context_rule(&0);
    for (name, args) in [
        ("uninstall", (rule, s.wallet.clone()).into_val(e)),
        (
            "announce",
            (s.wallet.clone(), s.state().stamp, s.payment(85)).into_val(e),
        ),
    ] {
        let args: Vec<Val> = args;
        let entry = s.signed(0, &[&s.owner], &s.latch, name, &args);
        assert!(s.send(&entry, &s.latch, name, &args).is_err());
    }
    assert!(s.state().waiting.is_empty());
}

#[test]
fn creating_a_contract_in_the_wallets_name_is_refused() {
    use soroban_sdk::auth::{ContractExecutable, CreateContractHostFnContext};
    let s = Scene::latched();
    let e = &s.e;
    let context = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::from_array(e, &[7; 32])),
        salt: BytesN::from_array(e, &[7; 32]),
    });
    let hash = BytesN::from_array(e, &[9; 32]);
    let ids = vec![e, 0u32];
    let digest = AuthDigestPreimage {
        account: s.wallet.clone(),
        signature_payload: hash.clone(),
        context_rule_ids: ids.clone(),
    }
    .digest(e);
    let mut signers = Map::new(e);
    signers.set(
        s.signer(&s.owner),
        Bytes::from_array(e, &sign(&s.owner, &digest.to_array())),
    );
    let payload = AuthPayload {
        signers,
        context_rule_ids: ids,
    };
    let out = e.try_invoke_contract_check_auth::<soroban_sdk::Error>(
        &s.wallet,
        &hash,
        payload.into_val(e),
        &vec![e, context],
    );
    assert!(out.is_err());
}

// ---- the wait --------------------------------------------------------------------------

#[test]
fn an_announced_call_runs_once_after_the_wait_and_only_as_announced() {
    let s = Scene::latched();
    assert_eq!(s.announce(&s.payment(85)), OK);
    let w = s.state().waiting.get(0).unwrap();
    assert_eq!(
        (w.id, w.ready_at, w.expires_at),
        (0, 1_000 + DELAY, 1_000 + DELAY + EXPIRY)
    );
    s.pass(DELAY - 1);
    assert_eq!(s.pay(85), no(LatchError::MustWait));
    s.pass(1);
    assert_eq!(s.pay(84), no(LatchError::MustWait));
    assert_eq!(s.pay(85), OK);
    assert_eq!(s.balance(&s.thief), 85);
    assert!(s.state().waiting.is_empty());
    // It did not use up the day's limit, and it does not work twice.
    assert_eq!(s.client().left(&s.wallet), 15 * USD);
    e_mint(&s, 85);
    assert_eq!(s.pay(85), no(LatchError::MustWait));
}

fn e_mint(s: &Scene, usd: i128) {
    s.e.mock_all_auths();
    StellarAssetClient::new(&s.e, &s.token).mint(&s.wallet, &(usd * USD));
    s.e.set_auths(&[]);
}

#[test]
fn an_announcement_expires_can_be_cancelled_and_is_the_same_through_execute() {
    let s = Scene::latched();
    let e = &s.e;
    // Announced as `execute`, made directly.
    let wrapped = s.call(
        &s.wallet,
        "execute",
        (
            s.token.clone(),
            Symbol::new(e, "transfer"),
            s.payment(40).args,
        )
            .into_val(e),
    );
    assert_eq!(s.announce(&wrapped), OK);
    s.pass(DELAY);
    assert_eq!(s.pay(40), OK);
    // Too late.
    assert_eq!(s.announce(&s.payment(41)), OK);
    s.pass(DELAY + EXPIRY + 1);
    assert_eq!(s.pay(41), no(LatchError::MustWait));
    // Cancelled. The expired one is gone too, once something else is announced.
    assert_eq!(s.announce(&s.payment(42)), OK);
    assert_eq!(s.state().waiting.len(), 1);
    assert_eq!(s.own("cancel", (s.wallet.clone(), 2u32).into_val(e)), OK);
    assert_eq!(
        s.own("cancel", (s.wallet.clone(), 2u32).into_val(e)),
        no(LatchError::NotFound)
    );
    s.pass(DELAY);
    assert_eq!(s.pay(42), no(LatchError::MustWait));
}

#[test]
fn two_equal_payments_need_two_announcements() {
    let s = Scene::latched();
    assert_eq!(s.announce(&s.payment(40)), OK);
    s.pass(10);
    assert_eq!(s.announce(&s.payment(40)), OK);
    s.pass(DELAY - 10);
    assert_eq!(s.pay(40), OK);
    assert_eq!(s.pay(40), no(LatchError::MustWait));
    s.pass(10);
    assert_eq!(s.pay(40), OK);
}

#[test]
fn an_expired_announcement_does_not_stand_in_the_way_of_a_newer_one() {
    let s = Scene::latched();
    assert_eq!(s.announce(&s.payment(40)), OK);
    s.pass(100);
    assert_eq!(s.announce(&s.payment(40)), OK);
    s.pass(DELAY + EXPIRY - 50);
    assert_eq!(s.pay(40), OK);
    assert_eq!(s.pay(40), no(LatchError::MustWait));
}

#[test]
fn what_waits_is_limited_in_number_and_size() {
    let s = Scene::latched();
    for usd in 0..5 {
        assert_eq!(s.announce(&s.payment(20 + usd)), OK);
    }
    assert_eq!(s.announce(&s.payment(30)), no(LatchError::TooManyWaiting));
    let s = Scene::latched();
    let sized = |bytes: u32| Call {
        args: (Bytes::from_slice(&s.e, &std::vec![1; bytes as usize]),).into_val(&s.e),
        ..s.payment(1)
    };
    let most = MAX_CALL_BYTES - sized(0).to_xdr(&s.e).len();
    assert_eq!(s.announce(&sized(most)), OK);
    assert_eq!(s.announce(&sized(most + 1)), no(LatchError::CallTooLarge));
}

/// Storage on Stellar is rented, and whoever makes the call pays. The latch is paid
/// for four months ahead, and again only once a month of that is gone.
#[test]
fn it_is_paid_for_months_ahead_but_not_again_with_every_payment() {
    let s = Scene::latched();
    let paid = || {
        s.e.as_contract(&s.latch, || {
            let storage = s.e.storage();
            let wallet = Key::Wallet(s.wallet.clone());
            [
                storage.persistent().get_ttl(&wallet),
                storage.instance().get_ttl(),
            ]
        })
    };
    assert_eq!(paid(), [KEEP; 2]);
    s.pass(29 * LEDGERS_PER_DAY);
    assert_eq!(s.pay(1), OK);
    assert_eq!(paid(), [KEEP - 29 * LEDGERS_PER_DAY; 2]);
    s.pass(2 * LEDGERS_PER_DAY);
    assert_eq!(s.pay(1), OK);
    assert_eq!(paid(), [KEEP; 2]);
}

#[test]
fn the_owner_can_take_it_off_after_the_wait() {
    let s = Scene::latched();
    let args: Vec<Val> = (0u32, 0u32).into_val(&s.e);
    assert_eq!(
        s.announce(&s.call(&s.wallet, "remove_policy", args.clone())),
        OK
    );
    s.pass(DELAY);
    assert_eq!(s.act(0, &[&s.owner], &s.wallet, "remove_policy", args), OK);
    assert_eq!(s.client().get(&s.wallet), None);
    assert_eq!(s.pay(100), OK);
}

// ---- the codes -------------------------------------------------------------------------

#[test]
fn a_code_stops_everything_from_any_phone_and_throws_away_what_waits() {
    for (i, code) in [(0, key(6)), (1, key(7))] {
        let s = Scene::latched();
        assert_eq!(s.announce(&s.payment(85)), OK);
        assert!(s.freeze(&code));
        assert_eq!(s.state().freeze, Freeze::ByCode(i));
        assert!(s.state().waiting.is_empty());
        s.pass(DELAY);
        for usd in [1, 85] {
            assert_eq!(s.pay(usd), no(LatchError::Frozen));
        }
        assert_eq!(s.announce(&s.payment(1)), no(LatchError::Frozen));
        assert_eq!(
            s.own("stop_rescue", (s.wallet.clone(),).into_val(&s.e)),
            no(LatchError::NotYours)
        );
        assert_eq!(
            s.own("change", (s.wallet.clone(), s.settings()).into_val(&s.e)),
            no(LatchError::Frozen)
        );
        assert_eq!(s.client().left(&s.wallet), 0);
        assert_eq!(s.balance(&s.wallet), 100);
    }
}

#[test]
fn only_a_code_of_this_wallet_freezes_it_and_only_now() {
    let s = Scene::latched();
    assert!(!s.freeze(&key(66)), "a stranger's key");
    assert!(!s.freeze(&s.owner), "the key in the phone is not a code");
    // Somebody keeps the signature of a freeze and sends it again after the wallet was opened.
    let old = BytesN::from_array(
        &s.e,
        &sign(&s.paper, &s.client().challenge(&s.wallet).to_array()),
    );
    let paper = public(&s.e, &s.paper);
    s.client().freeze(&s.wallet, &paper, &old);
    assert_eq!(s.vote(&s.helpers[0], &Vote::Open(s.settings())), OK);
    assert_eq!(
        s.own("change", (s.wallet.clone(), s.settings()).into_val(&s.e)),
        OK
    );
    assert!(s.client().try_freeze(&s.wallet, &paper, &old).is_err());
    assert_eq!(s.state().freeze, Freeze::No);
}

#[test]
fn what_a_thief_signed_before_the_freeze_is_worth_nothing_after_it() {
    let s = Scene::latched();
    let e = &s.e;
    let inner: Vec<Val> = (s.wallet.clone(), s.state().stamp, s.payment(85)).into_val(e);
    let announce: Vec<Val> = (s.latch.clone(), Symbol::new(e, "announce"), inner).into_val(e);
    let kept = s.signed(0, &[&s.owner], &s.wallet, "execute", &announce);
    let small = s.payment(10);
    let kept_small: List<_> = (0..3)
        .map(|_| s.signed(0, &[&s.owner], &s.token, "transfer", &small.args))
        .collect();
    assert!(s.freeze(&s.paper));
    assert_eq!(s.vote(&s.helpers[1], &Vote::Open(s.settings())), OK);
    assert_eq!(
        s.own("change", (s.wallet.clone(), s.settings()).into_val(e)),
        OK
    );
    assert_eq!(
        s.send(&kept, &s.wallet, "execute", &announce),
        no(LatchError::OldStamp)
    );
    // Small payments signed earlier still work. The limit is what holds them.
    let went = kept_small
        .iter()
        .filter(|k| s.send(k, &s.token, "transfer", &small.args).is_ok())
        .count();
    assert_eq!((went, s.balance(&s.thief)), (1, 10));
}

// ---- opening it, and changing it -----------------------------------------------------------

#[test]
fn the_owner_and_one_helper_open_it_at_once_with_the_settings_both_named() {
    let s = Scene::latched();
    let e = &s.e;
    assert!(s.freeze(&s.paper));
    // The paper code was seen by somebody, so it is replaced on the way.
    let new = Settings {
        codes: vec![e, public(e, &key(8)), public(e, &s.alarm)],
        ..s.settings()
    };
    let change =
        |settings: &Settings| s.own("change", (s.wallet.clone(), settings.clone()).into_val(e));
    assert_eq!(change(&new), no(LatchError::Frozen));
    assert_eq!(
        s.vote(&s.thief, &Vote::Open(new.clone())),
        no(LatchError::NotAHelper)
    );
    assert_eq!(s.vote(&s.helpers[2], &Vote::Open(new.clone())), OK);
    assert_eq!(
        change(&s.settings()),
        no(LatchError::Frozen),
        "not what the helper agreed to"
    );
    assert_eq!(change(&new), OK);
    assert_eq!((s.state().freeze, s.state().settings), (Freeze::No, new));
    assert!(!s.freeze(&s.paper), "the old code is dead");
    assert_eq!(s.pay(15), OK);
    // The vote was used up.
    assert!(s.freeze(&key(8)));
    assert_eq!(change(&s.state().settings), no(LatchError::Frozen));
}

#[test]
fn a_vote_from_before_the_freeze_does_not_open_it() {
    let s = Scene::latched();
    assert_eq!(s.vote(&s.helpers[0], &Vote::Open(s.settings())), OK);
    assert!(s.freeze(&s.alarm));
    assert_eq!(
        s.own("change", (s.wallet.clone(), s.settings()).into_val(&s.e)),
        no(LatchError::Frozen)
    );
}

#[test]
fn the_owner_alone_changes_settings_after_announcing_them() {
    let s = Scene::latched();
    let e = &s.e;
    let more = Settings {
        daily: 50 * USD,
        ..s.settings()
    };
    let args: Vec<Val> = (s.wallet.clone(), more.clone()).into_val(e);
    assert_eq!(s.announce(&s.call(&s.latch, "change", args.clone())), OK);
    s.pass(DELAY - 1);
    assert_eq!(s.own("change", args.clone()), no(LatchError::MustWait));
    s.pass(1);
    assert_eq!(
        s.own(
            "change",
            (
                s.wallet.clone(),
                Settings {
                    daily: 51 * USD,
                    ..more.clone()
                }
            )
                .into_val(e)
        ),
        no(LatchError::MustWait)
    );
    assert_eq!(s.own("change", args), OK);
    assert_eq!(s.pay(50), OK);
    assert_eq!(s.pay(1), no(LatchError::MustWait));
}

#[test]
fn settings_that_would_let_somebody_down_are_refused() {
    let s = Scene::plain();
    let e = &s.e;
    let good = s.settings();
    let [a, b, _] = s.helpers.clone();
    let code = public(e, &s.paper);
    let mut compressed = code.to_array();
    compressed[0] = 0x02;
    let bad: List<Settings> = std::vec![
        Settings {
            daily: -1,
            ..good.clone()
        },
        Settings {
            delay: MIN_DELAY - 1,
            ..good.clone()
        },
        Settings {
            delay: MAX_DELAY + 1,
            ..good.clone()
        },
        Settings {
            token: s.wallet.clone(),
            ..good.clone()
        },
        Settings {
            codes: Vec::new(e),
            ..good.clone()
        },
        Settings {
            codes: vec![e, code.clone(), code.clone()],
            ..good.clone()
        },
        Settings {
            codes: vec![e, BytesN::from_array(e, &compressed)],
            ..good.clone()
        },
        Settings {
            helpers: vec![e, a.clone()],
            ..good.clone()
        },
        Settings {
            helpers: vec![e, a.clone(), a.clone()],
            ..good.clone()
        },
        Settings {
            helpers: vec![e, a, s.wallet.clone()],
            ..good.clone()
        },
        Settings {
            helpers: vec![
                e,
                b.clone(),
                Address::generate(e),
                Address::generate(e),
                Address::generate(e)
            ],
            ..good.clone()
        },
    ];
    for (i, settings) in bad.iter().enumerate() {
        assert_eq!(
            s.attach(0, settings),
            no(LatchError::InvalidSettings),
            "{i}"
        );
    }
    assert_eq!(s.attach(0, &good), OK);
}

// ---- a new key, when the phone is gone -------------------------------------------------------

#[test]
fn two_helpers_give_the_wallet_a_new_key_and_the_thief_cannot_stop_it() {
    // Anyone may send the two calls, in either order.
    for order in [[0, 1], [1, 0]] {
        let s = Scene::latched();
        let new = key(9);
        let plan = s.plan(&new);
        assert_eq!(s.pay(10), OK, "the thief was quick");
        assert!(s.freeze(&s.paper));
        assert_eq!(s.vote(&s.helpers[0], &s.rescue(&plan)), OK);
        assert!(s.state().rescue.is_empty(), "one helper is not enough");
        assert_eq!(s.vote(&s.helpers[0], &s.rescue(&plan)), OK);
        assert!(s.state().rescue.is_empty(), "nor is the same one twice");
        assert_eq!(s.vote(&s.helpers[2], &s.rescue(&plan)), OK);
        assert_eq!(
            s.own("stop_rescue", (s.wallet.clone(),).into_val(&s.e)),
            no(LatchError::NotYours)
        );
        s.pass(2 * DELAY - 1);
        assert!(!s.unsigned(&plan[order[0]]), "before the wait is over");
        s.pass(1);
        assert!(
            !s.unsigned(&s.payment(1)),
            "nothing else passes without a key"
        );
        assert!(s.unsigned(&plan[order[0]]));
        assert!(s.pay(1).is_err());
        assert_ne!(s.state().freeze, Freeze::No);
        assert!(!s.unsigned(&plan[order[0]]), "each call once");
        assert!(s.unsigned(&plan[order[1]]));
        assert_eq!(s.state().freeze, Freeze::No);
        // The key in the stolen phone is no key of this wallet any more.
        assert_eq!(s.pay(1), no(LatchError::NotSigned));
        assert_eq!(s.pay_with(&new, &s.token, 5 * USD), OK);
        assert_eq!(
            s.pay_with(&new, &s.token, USD * 16),
            no(LatchError::MustWait),
            "the latch is still there"
        );
        assert_eq!(s.balance(&s.wallet), 85);
    }
}

#[test]
fn beside_another_policy_a_rescue_goes_through_a_rule_without_keys() {
    let s = Scene::plain();
    let e = &s.e;
    let other = e.register(OneSignature, ());
    let args = (0u32, other, ()).into_val(e);
    assert_eq!(s.act(0, &[&s.owner], &s.wallet, "add_policy", args), OK);
    s.protect();
    let way_out = s.way_out.get();
    assert_eq!(s.state().rules, vec![e, way_out, 0]);
    assert_eq!((s.pay(16), s.pay(5)), (no(LatchError::MustWait), OK));

    // That rule lets nothing else through, with the key or without it.
    let send: Vec<Val> = (
        s.token.clone(),
        Symbol::new(e, "transfer"),
        s.payment(1).args,
    )
        .into_val(e);
    let mine = (0u32, s.signer(&key(66))).into_val(e);
    for keys in [&[][..], &[&s.owner]] {
        for (name, args) in [("execute", &send), ("add_signer", &mine)] {
            let entry = s.signed(way_out, keys, &s.wallet, name, args);
            assert!(s.send(&entry, &s.wallet, name, args).is_err(), "{name}");
        }
    }

    let new = key(9);
    let plan = s.plan(&new);
    assert!(s.freeze(&s.paper));
    for helper in &s.helpers[1..] {
        assert_eq!(s.vote(helper, &s.rescue(&plan)), OK);
    }
    s.pass(2 * DELAY);
    // Nobody signs a rescue, so the other policy refuses it on its own rule.
    s.way_out.set(0);
    assert!(!s.unsigned(&plan[0]));
    s.way_out.set(way_out);
    assert!(plan.iter().all(|call| s.unsigned(call)));
    assert!(s.pay(1).is_err());
    assert_eq!(s.pay_with(&new, &s.token, 5 * USD), OK);
}

#[test]
fn a_rescue_nobody_froze_for_can_be_stopped_by_the_owner() {
    let s = Scene::latched();
    let plan = s.plan(&key(9));
    for helper in &s.helpers[..2] {
        assert_eq!(s.vote(helper, &s.rescue(&plan)), OK);
    }
    assert_eq!(s.state().freeze, Freeze::ByHelpers);
    assert_eq!(s.pay(1), no(LatchError::Frozen));
    assert_eq!(s.own("stop_rescue", (s.wallet.clone(),).into_val(&s.e)), OK);
    assert_eq!(s.pay(1), OK);
    s.pass(2 * DELAY);
    assert!(!s.unsigned(&plan[0]));
    // With a code used while it runs, the key in the phone has no say any more.
    for helper in &s.helpers[..2] {
        assert_eq!(s.vote(helper, &s.rescue(&plan)), OK);
    }
    let ready_at = s.state().rescue_at;
    assert!(s.freeze(&s.paper));
    assert_eq!(
        s.own("stop_rescue", (s.wallet.clone(),).into_val(&s.e)),
        no(LatchError::NotYours)
    );
    assert_eq!(
        (s.state().rescue.len(), s.state().rescue_at),
        (2, ready_at),
        "the code does not disturb it"
    );
}

#[test]
fn a_rescue_can_only_change_keys_of_this_wallet() {
    let s = Scene::latched();
    let e = &s.e;
    let elsewhere = Call {
        contract: s.token.clone(),
        ..s.plan(&key(9))[0].clone()
    };
    let too_many: List<Call> = (0..7).map(|_| s.plan(&key(9))[0].clone()).collect();
    for plan in [
        &[s.payment(85)][..],
        &[elsewhere],
        &[s.call(&s.wallet, "remove_policy", (0u32, 0u32).into_val(e))],
        &[s.call(
            &s.wallet,
            "upgrade",
            (BytesN::from_array(e, &[7; 32]), s.thief.clone()).into_val(e),
        )],
        &[],
        &too_many,
    ] {
        assert_eq!(
            s.vote(&s.helpers[0], &s.rescue(plan)),
            no(LatchError::InvalidRescue)
        );
    }
}

#[test]
fn one_helper_cannot_delay_a_rescue_or_change_its_plan() {
    let s = Scene::latched();
    assert!(s.freeze(&s.paper));
    let plan = s.plan(&key(9));
    for helper in &s.helpers[..2] {
        assert_eq!(s.vote(helper, &s.rescue(&plan)), OK);
    }
    let started = (s.state().rescue, s.state().rescue_at);
    s.pass(100);
    assert_eq!(s.vote(&s.helpers[0], &s.rescue(&plan)), OK);
    assert_eq!(s.vote(&s.helpers[2], &s.rescue(&s.plan(&key(66)))), OK);
    assert_eq!((s.state().rescue, s.state().rescue_at), started);
    s.pass(2 * DELAY);
    assert!(s.unsigned(&plan[0]));
    let left = s.state().rescue;
    assert_eq!(s.vote(&s.helpers[0], &s.rescue(&plan)), OK);
    assert_eq!(s.state().rescue, left, "not even when it is half done");
    assert!(s.unsigned(&plan[1]));
}

// ---- wallets of other shapes ---------------------------------------------------------------------

#[test]
fn a_rule_with_two_keys_still_needs_both_unless_another_policy_counts_them() {
    let s = Scene::plain();
    let e = &s.e;
    let second = key(2);
    let two = vec![e, s.signer(&s.owner), s.signer(&second)];
    let more = |policies: Map<Address, Val>| {
        (
            ContextRuleType::Default,
            String::from_str(e, "two"),
            None::<u32>,
            two.clone(),
            policies,
        )
            .into_val(e)
    };
    assert_eq!(
        s.act(
            0,
            &[&s.owner],
            &s.wallet,
            "add_context_rule",
            more(Map::new(e))
        ),
        OK
    );
    let mut friendly = Map::new(e);
    friendly.set(e.register(Friendly, ()), 0u32.into_val(e));
    assert_eq!(
        s.act(
            0,
            &[&s.owner],
            &s.wallet,
            "add_context_rule",
            more(friendly)
        ),
        OK
    );
    // One set of settings, on every rule.
    for rule in 0..3u32 {
        let args = (rule, s.latch.clone(), s.settings()).into_val(e);
        assert_eq!(
            s.act(
                rule,
                &[&s.owner, &second][..if rule == 0 { 1 } else { 2 }],
                &s.wallet,
                "add_policy",
                args
            ),
            OK
        );
    }
    assert_eq!(s.state().rules, vec![e, 0, 1, 2]);
    let pay = |rule: u32, keys: &[&SigningKey], usd: i128| {
        s.act(rule, keys, &s.token, "transfer", s.payment(usd).args)
    };
    assert_eq!(pay(1, &[&second], 1), no(LatchError::NotSigned));
    assert_eq!(pay(1, &[&s.owner, &second], 1), OK);
    assert_eq!(pay(2, &[&second], 1), OK);
    assert_eq!(pay(2, &[], 1), no(LatchError::NotSigned));
    // The limit belongs to the wallet, not to a rule.
    assert_eq!(pay(0, &[&s.owner], 14), no(LatchError::MustWait));
    assert_eq!(pay(0, &[&s.owner], 13), OK);
}

#[test]
fn a_second_rule_cannot_bring_other_settings() {
    let s = Scene::plain();
    let e = &s.e;
    let args = (
        ContextRuleType::Default,
        String::from_str(e, "two"),
        None::<u32>,
        vec![e, s.signer(&s.owner)],
        Map::<Address, Val>::new(e),
    )
        .into_val(e);
    assert_eq!(
        s.act(0, &[&s.owner], &s.wallet, "add_context_rule", args),
        OK
    );
    assert_eq!(s.attach(0, &s.settings()), OK);
    assert_eq!(
        s.attach(
            1,
            &Settings {
                daily: 99 * USD,
                ..s.settings()
            }
        ),
        no(LatchError::AlreadyInstalled)
    );
    assert_eq!(s.attach(1, &s.settings()), OK);
}

#[test]
fn wallets_built_with_an_older_library_work_too() {
    let s = Scene::plain();
    let e = &s.e;
    let old = e.register(OldWallet, ());
    let wallet = OldWalletClient::new(e, &old);
    wallet.attach(&s.latch, &s.settings());
    let pay = |usd: i128| {
        Context::Contract(ContractContext {
            contract: s.token.clone(),
            fn_name: Symbol::new(e, "transfer"),
            args: (old.clone(), s.thief.clone(), usd * USD).into_val(e),
        })
    };
    assert!(!wallet.asks(&s.latch, &pay(5), &0));
    assert!(!wallet.asks(&s.latch, &pay(16), &1));
    assert!(wallet.asks(&s.latch, &pay(10), &1));
    assert!(!wallet.asks(&s.latch, &pay(6), &1));
    assert!(wallet.asks(&s.latch, &pay(5), &1));
}

#[test]
fn one_wallets_latch_says_nothing_about_another() {
    let s = Scene::latched();
    let other = Scene {
        wallet: s.e.register(
            Wallet,
            (
                vec![&s.e, s.signer(&key(3))],
                Map::<Address, Val>::new(&s.e),
            ),
        ),
        owner: key(3),
        ..Scene::plain()
    };
    assert_eq!(s.client().get(&other.wallet), None);
    assert!(s.freeze(&s.paper));
    assert!(s.client().try_challenge(&other.wallet).is_err());
}

#[test]
fn after_32_payments_in_a_day_the_next_one_waits() {
    let s = Scene::latched();
    for _ in 0..rules::MAX_SPENDS {
        assert_eq!(s.pay_with(&s.owner, &s.token, 1), OK);
    }
    assert_eq!(s.pay_with(&s.owner, &s.token, 1), no(LatchError::MustWait));
    assert_eq!(s.client().left(&s.wallet), 0);
    s.pass(DELAY);
    assert_eq!(s.pay(15), OK);
}

// ---- anything, in any order -------------------------------------------------------------------------

/// A thief who tries things at random for days. Whatever they do with the key, no
/// 24 hours cost more than the limit, unless a payment waited in public for a day.
#[test]
fn a_thief_trying_anything_for_days_gets_the_limit_and_what_waited() {
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut roll = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    for _ in 0..6 {
        let s = Scene::latched();
        e_mint(&s, 10_000);
        let mut fast: List<(u64, i128)> = List::new();
        let mut waited: List<(i128, u32)> = List::new();
        for _ in 0..150 {
            let usd = roll(18) as i128 + 1;
            let now = s.e.ledger().sequence();
            match roll(8) {
                0..=3 => {
                    let had = s.state().waiting.len();
                    let went = if roll(2) == 0 {
                        s.pay(usd)
                    } else {
                        s.execute(&s.token, "transfer", s.payment(usd).args)
                    };
                    if went.is_ok() && s.state().waiting.len() < had {
                        let i = waited
                            .iter()
                            .position(|(u, at)| *u == usd && now >= *at)
                            .expect("it was announced a day ago");
                        waited.remove(i);
                    } else if went.is_ok() {
                        fast.push((s.e.ledger().timestamp(), usd));
                    }
                }
                4 => {
                    if s.announce(&s.payment(usd)).is_ok() {
                        waited.push((usd, now + DELAY));
                    }
                }
                5 => {
                    assert_ne!(
                        s.own(
                            "change",
                            (
                                s.wallet.clone(),
                                Settings {
                                    daily: 99 * USD,
                                    ..s.settings()
                                }
                            )
                                .into_val(&s.e)
                        ),
                        OK
                    );
                }
                6 => {
                    assert_ne!(
                        s.act(
                            0,
                            &[&s.owner],
                            &s.wallet,
                            "remove_policy",
                            (0u32, 0u32).into_val(&s.e)
                        ),
                        OK
                    );
                }
                _ => s.pass(roll(9_000) as u32),
            }
        }
        for (from, _) in &fast {
            let day: i128 = fast
                .iter()
                .filter(|(t, _)| t >= from && t - from < rules::DAY)
                .map(|(_, a)| a)
                .sum();
            assert!(day <= 15, "{day} in one day");
        }
        assert!(fast.len() > 3, "the thief hardly tried");
    }
}
