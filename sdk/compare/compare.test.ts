/**
 * Our own XDR layer against Stellar's SDK, with random values. The page does without that SDK, because it alone is larger
 * than the whole page. Here it is the judge: whatever it writes, we have to read the same way, and the other way round.
 *
 *   npm install && npm test        a few seconds, after npm ci in the main folder
 *   SEED=7 npm test                the same values again
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Asset, Claimant, Keypair, LiquidityPoolAsset, Memo, MuxedAccount, Networks, Operation, StrKey, TransactionBuilder, buildAuthorizationEntryPreimage, hash, xdr } from "@stellar/stellar-sdk";
import { signaturePayload } from "../src/auth";
import { fromBase64, toBase64 } from "../src/bytes";
import { alarmNumber, alarmSight, carriesAlarm, fromAccount, hideAlarm, placeIn } from "../src/hidden-alarm";
import { signedBy } from "../src/signed";
import { assetContractId, contractIdFor, feeBumpEnvelope, feeKeyFromSeed, hostCreateContract, hostInvoke, hostUploadWasm, signedEnvelope, type Operation as OurOperation } from "../src/tx";
import { canCarry } from "../src/with-alarm";
import { decodeAuthEntry, decodeInvocation, decodeScVal, encodeAuthEntry, encodeInvocationTree, encodeScVal, type InvocationNode, type ScVal } from "../src/xdr";

const SEED = Number(process.env.SEED ?? Date.now() % 1e9);
const ROUNDS = 1_000;
const NETWORK = Networks.TESTNET;

// ---- chance, the same for the same seed ---------------------------------------------------------------------------------

let state = SEED >>> 0;
function below(n: number): number {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
}
const bytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => below(256));
const bits = (n: number): bigint => BigInt(`0x${Buffer.from(bytes(n / 8)).toString("hex")}`);
/** Small and large numbers, and both ends. */
const unsigned = (n: number): bigint => [0n, 1n, BigInt(below(1000)), bits(n), BigInt.asUintN(n, -1n)][below(5)]!;
const signed = (n: number): bigint => [BigInt.asIntN(n, unsigned(n)), -unsigned(n - 8), BigInt.asIntN(n, 1n << BigInt(n - 1))][below(3)]!;
const some = <T>(most: number, make: () => T): T[] => Array.from({ length: below(most + 1) }, make);
const word = (): string => Array.from({ length: 1 + below(32) }, () => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_"[below(63)]).join("");
const one = <T>(from: readonly T[]): T => from[below(from.length)]!;
const account = (): string => StrKey.encodeEd25519PublicKey(bytes(32));
const contract = (): string => StrKey.encodeContract(bytes(32));

// ---- the same value twice: as we write it, and as the SDK does ------------------------------------------------------------

type Both = [ours: ScVal, theirs: xdr.ScVal];
const other = (type: number, theirs: xdr.ScVal): Both => [{ t: "other", type }, theirs];
const number = (t: "u64" | "i64" | "u128" | "i128", v: bigint, theirs: xdr.ScVal): Both => [{ t, v }, theirs];
const parts = (v: bigint, n: number, i: number) => BigInt.asUintN(64, v >> BigInt(n - 64 * (i + 1)));

const addresses: Record<string, () => [string | null, xdr.ScAddress]> = {
  scAddressTypeAccount: () => both(account()),
  scAddressTypeContract: () => both(contract()),
  scAddressTypeMuxedAccount: () => [null, xdr.ScAddress.scAddressTypeMuxedAccount(new xdr.MuxedEd25519Account({ id: bits(64), ed25519: bytes(32) }))],
  scAddressTypeClaimableBalance: () => [null, xdr.ScAddress.scAddressTypeClaimableBalance(xdr.ClaimableBalanceId.claimableBalanceIdTypeV0(bytes(32)))],
  scAddressTypeLiquidityPool: () => [null, xdr.ScAddress.scAddressTypeLiquidityPool(new xdr.PoolId(bytes(32)))],
  scAddressTypeMuxedContract: () => [null, xdr.ScAddress.scAddressTypeMuxedContract(new xdr.MuxedContract({ id: bits(64), contractId: new xdr.ContractId(bytes(32)) }))],
};
const both = (address: string): [string, xdr.ScAddress] => [address, Address.fromString(address).toScAddress()];
const anyAddress = () => addresses[one(Object.keys(addresses))]!();

const executables: Record<string, () => xdr.ContractExecutable> = {
  contractExecutableWasm: () => xdr.ContractExecutable.contractExecutableWasm(bytes(32)),
  contractExecutableStellarAsset: () => xdr.ContractExecutable.contractExecutableStellarAsset(),
  contractExecutableExternalRef: () => xdr.ContractExecutable.contractExecutableExternalRef(new xdr.ContractExecutableExternalRef({ executableOwner: anyAddress()[1], tag: word() })),
};
const anyExecutable = () => executables[one(Object.keys(executables))]!();
const mapOf = (deep: number): Array<[Both, Both]> => some(4, () => [value(deep - 1), value(deep - 1)]);
const entry = ([[, key], [, val]]: [Both, Both]) => new xdr.ScMapEntry({ key, val });

const values: Record<string, (deep: number) => Both> = {
  scvBool: () => { const v = !below(2); return [{ t: "bool", v }, xdr.ScVal.scvBool(v)]; },
  scvVoid: () => [{ t: "void" }, xdr.ScVal.scvVoid()],
  scvError: () => {
    if (below(2)) { const code = below(2 ** 32); return [{ t: "error", type: 0, code }, xdr.ScVal.scvError(xdr.ScError.sceContract(code))]; }
    const code = below(10);
    return [{ t: "error", type: 9, code }, xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.fromXdr(new Uint8Array([0, 0, 0, code]))))];
  },
  scvU32: () => { const v = Number(unsigned(32)); return [{ t: "u32", v }, xdr.ScVal.scvU32(v)]; },
  scvI32: () => { const v = Number(signed(32)); return [{ t: "i32", v }, xdr.ScVal.scvI32(v)]; },
  scvU64: () => { const v = unsigned(64); return number("u64", v, xdr.ScVal.scvU64(v)); },
  scvI64: () => { const v = signed(64); return number("i64", v, xdr.ScVal.scvI64(v)); },
  scvTimepoint: () => { const v = unsigned(64); return number("u64", v, xdr.ScVal.scvTimepoint(v)); },
  scvDuration: () => { const v = unsigned(64); return number("u64", v, xdr.ScVal.scvDuration(v)); },
  scvU128: () => { const v = unsigned(128); return number("u128", v, xdr.ScVal.scvU128(new xdr.Uint128Parts({ hi: parts(v, 128, 0), lo: parts(v, 128, 1) }))); },
  scvI128: () => { const v = signed(128); return number("i128", v, xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: BigInt.asIntN(64, parts(v, 128, 0)), lo: parts(v, 128, 1) }))); },
  scvU256: () => other(11, xdr.ScVal.scvU256(new xdr.Uint256Parts({ hiHi: bits(64), hiLo: bits(64), loHi: bits(64), loLo: bits(64) }))),
  scvI256: () => other(12, xdr.ScVal.scvI256(new xdr.Int256Parts({ hiHi: signed(64), hiLo: bits(64), loHi: bits(64), loLo: bits(64) }))),
  scvBytes: () => { const v = bytes(below(70)); return [{ t: "bytes", v }, xdr.ScVal.scvBytes(v)]; },
  scvString: () => { const v = word(); return [{ t: "string", v }, xdr.ScVal.scvString(v)]; },
  scvSymbol: () => { const v = word(); return [{ t: "symbol", v }, xdr.ScVal.scvSymbol(v)]; },
  scvVec: (deep) => { const v = some(4, () => value(deep - 1)); return [{ t: "vec", v: v.map(([a]) => a) }, xdr.ScVal.scvVec(v.map(([, b]) => b))]; },
  scvMap: (deep) => { const v = mapOf(deep); return [{ t: "map", v: v.map(([k, x]) => [k[0], x[0]]) }, xdr.ScVal.scvMap(v.map(entry))]; },
  scvAddress: () => { const [ours, theirs] = anyAddress(); return ours === null ? other(18, xdr.ScVal.scvAddress(theirs)) : [{ t: "address", v: ours }, xdr.ScVal.scvAddress(theirs)]; },
  scvContractInstance: (deep) => other(19, xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable: anyExecutable(), storage: below(2) ? mapOf(deep).map(entry) : null }))),
  scvLedgerKeyContractInstance: () => [{ t: "instanceKey" }, xdr.ScVal.scvLedgerKeyContractInstance()],
  scvLedgerKeyNonce: () => { const v = signed(64); return [{ t: "nonceKey", v }, xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: v }))]; },
  scvExecutableTag: () => other(22, xdr.ScVal.scvExecutableTag(word())),
};
const NESTED = ["scvVec", "scvMap", "scvContractInstance"];
function value(deep = 3): Both {
  return values[one(Object.keys(values).filter((name) => deep > 0 || !NESTED.includes(name)))]!(deep);
}
/** What we read but never write. */
const readOnly = (v: ScVal): boolean => v.t === "other" || v.t === "error" || (v.t === "vec" && v.v.some(readOnly)) || (v.t === "map" && v.v.flat().some(readOnly));
function writable(): Both {
  for (;;) {
    const made = value(2);
    // A point in time and a duration are read as plain numbers, so they would be written as those.
    if (!readOnly(made[0]) && Buffer.compare(encodeScVal(made[0]), made[1].toXdr()) === 0) return made;
  }
}

// ---- what gets signed -------------------------------------------------------------------------------------------------------

const functions: Record<string, () => xdr.SorobanAuthorizedFunction> = {
  sorobanAuthorizedFunctionTypeContractFn: () => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({ contractAddress: both(contract())[1], functionName: word(), args: some(4, () => value(2)[1]) })),
  sorobanAuthorizedFunctionTypeCreateContractHostFn: () => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractHostFn(
    new xdr.CreateContractArgs({ contractIdPreimage: preimage(), executable: anyExecutable() })),
  sorobanAuthorizedFunctionTypeCreateContractV2HostFn: () => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
    new xdr.CreateContractArgsV2({ contractIdPreimage: preimage(), executable: anyExecutable(), constructorArgs: some(4, () => value(2)[1]) })),
};
const asset = () => one([() => Asset.native(), () => new Asset("USDC", account()), () => new Asset("LONGERCODE", account())])();
const preimage = () => (below(2)
  ? xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: both(one([account(), contract()]))[1], salt: bytes(32) }))
  : xdr.ContractIdPreimage.contractIdPreimageFromAsset(asset().toXdrObject()));
const invocation = (deep = 2): xdr.SorobanAuthorizedInvocation => new xdr.SorobanAuthorizedInvocation({
  function: functions[one(Object.keys(functions))]!(), subInvocations: deep ? some(2, () => invocation(deep - 1)) : [],
});
const delegates = (deep = 2): xdr.SorobanDelegateSignature[] => some(2, () => new xdr.SorobanDelegateSignature({
  address: both(one([account(), contract()]))[1], signature: value(1)[1], nestedDelegates: deep ? delegates(deep - 1) : [],
}));
const credentials: Record<string, (by: string) => xdr.SorobanCredentials> = {
  sorobanCredentialsSourceAccount: () => xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
  sorobanCredentialsAddress: (by) => xdr.SorobanCredentials.sorobanCredentialsAddress(plain(by)),
  sorobanCredentialsAddressV2: (by) => xdr.SorobanCredentials.sorobanCredentialsAddressV2(plain(by)),
  sorobanCredentialsAddressWithDelegates: (by) => xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(
    new xdr.SorobanAddressCredentialsWithDelegates({ addressCredentials: plain(by), delegates: delegates() })),
};
const plain = (by: string) => new xdr.SorobanAddressCredentials({ address: both(by)[1], nonce: signed(64), signatureExpirationLedger: below(2 ** 32), signature: writable()[1] });
const anyEntry = (by: string, kind = one(Object.keys(credentials))) => new xdr.SorobanAuthorizationEntry({ credentials: credentials[kind]!(by), rootInvocation: invocation() });
const nonceOf = ({ credentials: c }: xdr.SorobanAuthorizationEntry): bigint | null =>
  c.type === "sorobanCredentialsSourceAccount" ? null : c.type === "sorobanCredentialsAddress" ? c.address.nonce : c.type === "sorobanCredentialsAddressV2" ? c.addressV2.nonce : c.addressWithDelegates.addressCredentials.nonce;

const same = (ours: Uint8Array, theirs: Uint8Array, what: string) => assert.equal(Buffer.from(ours).toString("hex"), Buffer.from(theirs).toString("hex"), `${what} (SEED=${SEED})`);
const kinds = (of: object): string[] => Object.getOwnPropertyNames(of).filter((name) => typeof (of as Record<string, { value?: unknown }>)[name]?.value === "number");

test("we know every kind of value, address, program and signature that Stellar's SDK knows", () => {
  for (const [type, ours] of [[xdr.ScValType, values], [xdr.ScAddressType, addresses], [xdr.ContractExecutableType, executables], [xdr.SorobanAuthorizedFunctionType, functions], [xdr.SorobanCredentialsType, credentials]] as const) {
    assert.ok(kinds(type).length > 2);
    assert.deepEqual(Object.keys(ours).sort(), kinds(type).sort());
  }
});

test(`${ROUNDS} values are read as they were meant, and written the same`, () => {
  for (const name of Object.keys(values)) assert.deepEqual(...((made: Both) => [decodeScVal(made[1].toXdr()), made[0], `${name} (SEED=${SEED})`] as const)(values[name]!(2)));
  for (let i = 0; i < ROUNDS; i++) {
    const [ours, theirs] = value();
    assert.deepEqual(decodeScVal(theirs.toXdr()), ours, `SEED=${SEED}`);
    const [mine, sdk] = writable();
    same(encodeScVal(mine), sdk.toXdr(), "a value");
  }
});

test(`${ROUNDS} authorizations: read, written again, and the same bytes to sign`, () => {
  for (let i = 0; i < ROUNDS; i++) {
    const by = one([account(), contract()]);
    const theirs = anyEntry(by);
    const ours = decodeAuthEntry(theirs.toXdr());
    same(encodeAuthEntry(ours), theirs.toXdr(), "an authorization");
    same(ours.invocation, theirs.rootInvocation.toXdr(), "what it allows");
    assert.equal(ours.credentials?.nonce ?? null, nonceOf(theirs));
    if (!ours.credentials) continue;
    assert.equal(ours.credentials.address, by);
    const until = ours.credentials.signatureExpirationLedger;
    same(signaturePayload(NETWORK, ours.credentials, ours.invocation), hash(buildAuthorizationEntryPreimage(theirs, until, NETWORK).toXdr()), "what gets signed");
  }
});

test("our own calls, with the calls inside them, are what the SDK reads", () => {
  const node = (deep: number): InvocationNode => ({ call: { contract: contract(), fn: word(), args: some(3, () => writable()[0]) }, subs: deep ? some(2, () => node(deep - 1)) : [] });
  for (let i = 0; i < 200; i++) {
    const made = node(2);
    const written = encodeInvocationTree(made);
    const read = xdr.SorobanAuthorizedInvocation.fromXdr(written);
    same(read.toXdr(), written, "a call");
    assert.equal(read.subInvocations.length, made.subs!.length);
    assert.deepEqual(decodeInvocation(written), { call: made.call, subInvocations: made.subs!.length });
  }
});

test("an alarm goes into every kind of authorization, and changes nothing else in it", () => {
  const key = bytes(32);
  const place = { lat: -1.2892, lon: 36.8169, within: 20 };
  for (let i = 0; i < 200; i++) {
    const theirs = anyEntry(contract(), one(Object.keys(credentials).slice(1)));
    const until = below(2 ** 32);
    const hidden = hideAlarm(theirs.toXdr(), key, NETWORK, until, place);
    const read = decodeAuthEntry(hidden);
    assert.ok(carriesAlarm(alarmSight(key), NETWORK, read) && placeIn(key, NETWORK, read), `SEED=${SEED}`);
    assert.ok(!carriesAlarm(alarmSight(key), NETWORK, decodeAuthEntry(theirs.toXdr())));
    const { nonce, signatureExpirationLedger } = decodeAuthEntry(theirs.toXdr()).credentials!;
    same(encodeAuthEntry({ ...read, credentials: { ...read.credentials!, nonce, signatureExpirationLedger } }), theirs.toXdr(), "the rest");
    assert.equal(nonceOf(xdr.SorobanAuthorizationEntry.fromXdr(hidden)), read.credentials!.nonce);
  }
});

test("what a wallet signed is found in any transaction around it", () => {
  for (let i = 0; i < 300; i++) {
    const wallet = contract();
    const payer = Keypair.fromRawEd25519Seed(bytes(32));
    const auth = some(4, () => anyEntry(one([wallet, contract(), account()])));
    const call = (args: xdr.ScVal[]) => {
      const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: both(contract())[1], functionName: word(), args }));
      return new TransactionBuilder(new Account(payer.publicKey(), "7"), { fee: "100", networkPassphrase: NETWORK, timebounds: { minTime: 0, maxTime: 0 } })
        .addOperation(Operation.invokeHostFunction({ func, auth })).build();
    };
    let built = call([]);
    try {
      built = call(some(4, () => value(2)[1]));
    } catch (e) {
      // The call itself, unlike what is signed for it, takes neither a claimable balance nor a pool.
      assert.match(String(e), /claimable balances and liquidity pools cannot be arguments/);
    }
    built.sign(payer);
    const envelope = below(2) ? built.toEnvelope() : TransactionBuilder.buildFeeBumpTransaction(payer, "400", built, NETWORK).toEnvelope();
    const mine = auth.filter((a) => a.credentials.type !== "sorobanCredentialsSourceAccount" && decodeAuthEntry(a.toXdr()).credentials!.address === wallet);
    assert.deepEqual(signedBy(envelope.toXdr(), wallet).map((e) => Buffer.from(encodeAuthEntry(e)).toString("hex")), mine.map((a) => Buffer.from(a.toXdr()).toString("hex")), `SEED=${SEED}`);
  }
});

test("an ordinary account's call for help is found in what the SDK sends", () => {
  const key = bytes(32);
  for (let i = 0; i < 200; i++) {
    const payer = Keypair.fromRawEd25519Seed(bytes(32));
    const before = unsigned(62);
    const alarm = alarmNumber(key, NETWORK, fromAccount(payer.publicKey(), before + 1n), null);
    const source = new MuxedAccount(new Account(payer.publicKey(), String(before)), String(BigInt.asUintN(64, alarm)));
    const built = new TransactionBuilder(source, { fee: "100", networkPassphrase: NETWORK, timebounds: { minTime: 0, maxTime: 0 } })
      .addOperation(Operation.payment({ destination: account(), asset: asset(), amount: "15" })).build();
    built.sign(payer);
    const envelope = below(2) ? built.toEnvelope() : TransactionBuilder.buildFeeBumpTransaction(payer, "400", built, NETWORK).toEnvelope();
    const [found, ...more] = signedBy(envelope.toXdr(), payer.publicKey());
    assert.ok(found && !more.length && carriesAlarm(alarmSight(key), NETWORK, found), `SEED=${SEED}`);
  }
});

test("the transactions that we build are what the SDK reads, with the same hash and a good signature", async () => {
  const usdc = { code: "USDC", issuer: account() };
  const operations: Array<[string, () => OurOperation]> = [
    ["invokeHostFunction", () => ({ type: "invoke", host: hostInvoke({ contract: contract(), fn: word(), args: some(3, () => writable()[0]) }), auth: some(2, () => anyEntry(contract()).toXdr()) })],
    ["invokeHostFunction", () => ({ type: "invoke", host: hostUploadWasm(bytes(below(99))), auth: [] })],
    ["invokeHostFunction", () => ({ type: "invoke", host: hostCreateContract({ deployer: account(), salt: bytes(32), wasmHash: bytes(32), args: some(3, () => writable()[0]) }), auth: [] })],
    ["createAccount", () => ({ type: "batch", steps: [{ op: { type: "create", address: account(), xlm: unsigned(60) } }, { op: { type: "trust", asset: usdc } }, { op: { type: "buyWithXlm", asset: usdc, amount: 1n + unsigned(60), maxXlm: 1n + unsigned(60), to: account() } }] })],
    ["restoreFootprint", () => ({ type: "restore" })],
    ["extendFootprintTtl", () => ({ type: "extend", ledgers: below(2 ** 32) })],
    ["accountMerge", () => ({ type: "merge", into: account() })],
  ];
  for (let i = 0; i < 140; i++) {
    const [name, make] = operations[i % operations.length]!;
    const key = await feeKeyFromSeed(bytes(32));
    const input = { source: key.address, sequence: 1n + unsigned(62), fee: below(2 ** 32), operation: make(), validUntil: below(2 ** 32) };
    const { envelope, hash: ours } = await signedEnvelope(NETWORK, input, key);
    const read = TransactionBuilder.fromXdr(toBase64(envelope), NETWORK);
    assert.equal("operations" in read && read.operations[0]!.type, name);
    same(ours, read.hash(), `the hash of ${name}`);
    same(envelope, read.toEnvelope().toXdr(), name);
    assert.ok(Keypair.fromPublicKey(key.address).verify(read.hash(), read.signatures[0]!.signature as unknown as Uint8Array), `the signature of ${name}`);
    const bumped = await feeBumpEnvelope(NETWORK, input, BigInt(input.fee) + 1_000n, key);
    same(bumped.hash, TransactionBuilder.fromXdr(toBase64(bumped.envelope), NETWORK).hash(), "the hash with somebody else's fee");
  }
});

test("addresses of new contracts", () => {
  for (let i = 0; i < 100; i++) {
    const [deployer, salt] = [account(), bytes(32)];
    const from = xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: both(deployer)[1], salt }));
    const full = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId: hash(NETWORK), contractIdPreimage: from }));
    assert.equal(contractIdFor(NETWORK, deployer, salt), StrKey.encodeContract(hash(full.toXdr())));
    const issuer = account();
    assert.equal(assetContractId(NETWORK, { code: "USDC", issuer }), new Asset("USDC", issuer).contractId(NETWORK));
  }
  assert.deepEqual(fromBase64(toBase64(bytes(33))).length, 33);
});

// ---- other people's transactions ----------------------------------------------------------------------------------------

const money = (): Asset => below(2) ? Asset.native() : new Asset(one(["USDC", "EURMTL", "A"]), account());
const sum = (): string => `${1 + below(1_000_000)}.${String(below(10_000_000)).padStart(7, "0")}`;
/** Everything that an ordinary account can do, without a contract. */
const deeds: Record<string, () => xdr.Operation> = {
  payment: () => Operation.payment({ destination: below(2) ? account() : new MuxedAccount(new Account(account(), "0"), String(bits(64))).accountId(), asset: money(), amount: sum() }),
  createAccount: () => Operation.createAccount({ destination: account(), startingBalance: sum() }),
  pathPaymentStrictSend: () => Operation.pathPaymentStrictSend({ sendAsset: money(), sendAmount: sum(), destination: account(), destAsset: money(), destMin: sum(), path: some(5, money) }),
  pathPaymentStrictReceive: () => Operation.pathPaymentStrictReceive({ sendAsset: money(), sendMax: sum(), destination: account(), destAsset: money(), destAmount: sum(), path: some(5, money) }),
  manageSellOffer: () => Operation.manageSellOffer({ selling: money(), buying: money(), amount: sum(), price: { n: 1 + below(99), d: 1 + below(99) } }),
  manageBuyOffer: () => Operation.manageBuyOffer({ selling: money(), buying: money(), buyAmount: sum(), price: { n: 1 + below(99), d: 1 + below(99) } }),
  createPassiveSellOffer: () => Operation.createPassiveSellOffer({ selling: money(), buying: money(), amount: sum(), price: { n: 1 + below(99), d: 1 + below(99) } }),
  changeTrust: () => Operation.changeTrust({ asset: below(2) ? new Asset("USDC", account()) : new LiquidityPoolAsset(Asset.native(), new Asset("USDC", account()), 30) }),
  setOptions: () => Operation.setOptions({ homeDomain: word(), signer: { ed25519PublicKey: account(), weight: below(256) } }),
  accountMerge: () => Operation.accountMerge({ destination: account() }),
  manageData: () => Operation.manageData({ name: word(), value: Buffer.from(bytes(1 + below(64))) }),
  bumpSequence: () => Operation.bumpSequence({ bumpTo: String(below(1e9)) }),
  createClaimableBalance: () => Operation.createClaimableBalance({ asset: money(), amount: sum(), claimants: [new Claimant(account())] }),
  claimClaimableBalance: () => Operation.claimClaimableBalance({ balanceId: `00000000${Buffer.from(bytes(32)).toString("hex")}` }),
  liquidityPoolDeposit: () => Operation.liquidityPoolDeposit({ liquidityPoolId: Buffer.from(bytes(32)).toString("hex"), maxAmountA: sum(), maxAmountB: sum(), minPrice: { n: 1, d: 2 }, maxPrice: { n: 2, d: 1 } }),
  liquidityPoolWithdraw: () => Operation.liquidityPoolWithdraw({ liquidityPoolId: Buffer.from(bytes(32)).toString("hex"), amount: sum(), minAmountA: sum(), minAmountB: sum() }),
};
const memos = [() => Memo.none(), () => Memo.text(word().slice(0, 28)), () => Memo.id(String(bits(64))), () => Memo.hash(Buffer.from(bytes(32)).toString("hex")), () => Memo.return(Buffer.from(bytes(32)).toString("hex"))];

test("a number in anybody's transaction changes its sender and nothing else, as Stellar's SDK writes it", () => {
  const seen = new Set<string>();
  for (let round = 0; round < ROUNDS; round++) {
    const from = account();
    const sequence = bits(64) >> 2n;
    const number = bits(64);
    const names = Array.from({ length: 1 + below(4) }, () => one(Object.keys(deeds)));
    for (const name of names) seen.add(name);
    const todo = names.map((name) => deeds[name]!());
    const memo = one(memos)();
    const until = below(2) ? 1_900_000_000 + below(1e6) : 0;
    const more = below(3) ? null : { ledgers: below(2), age: below(1e6), gap: below(100), row: below(2), signers: some(2, () => one([account(), StrKey.encodePreAuthTx(bytes(32)), StrKey.encodeSha256Hash(bytes(32)), StrKey.encodeSignedPayload(new xdr.SignerKeyEd25519SignedPayload({ ed25519: bytes(32), payload: bytes(1 + below(64)) }).toXDR())])) };
    const build = (source: Account | MuxedAccount) => {
      const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: NETWORK, memo, timebounds: { minTime: 0, maxTime: until } });
      if (more?.ledgers) tx.setLedgerbounds(1, 2_000_000_000);
      if (more) tx.setMinAccountSequenceAge(BigInt(more.age)).setMinAccountSequenceLedgerGap(more.gap);
      if (more?.row) tx.setMinAccountSequence("5");
      if (more?.signers.length) tx.setExtraSigners(more.signers);
      for (const deed of todo) tx.addOperation(deed);
      return tx.build();
    };
    const plain = build(new Account(from, String(sequence)));
    const carrier = canCarry(plain.toXDR());
    assert.ok(carrier, names.join());
    assert.deepEqual([carrier.from, carrier.sequence], [from, sequence + 1n]);
    assert.equal(carrier.with(number), build(new MuxedAccount(new Account(from, String(sequence)), String(number))).toXDR(), names.join());
    plain.sign(Keypair.random());
    assert.equal(canCarry(plain.toXDR()), null, "signed already");
  }
  assert.deepEqual([...seen].sort(), Object.keys(deeds).sort());
});

test("what has to stay as it is stays: contract calls, a fee that somebody else pays, an address with a number in it", () => {
  const key = Keypair.random();
  const build = (source: Account | MuxedAccount, deed: xdr.Operation) => new TransactionBuilder(source, { fee: "100", networkPassphrase: NETWORK }).addOperation(deed).setTimeout(0).build();
  const call = Operation.invokeContractFunction({ contract: contract(), function: "transfer", args: [] });
  for (const deed of [call, Operation.extendFootprintTtl({ extendTo: 100 }), Operation.restoreFootprint({})]) assert.equal(canCarry(build(new Account(key.publicKey(), "1"), deed).toXDR()), null);
  const payment = deeds.payment!();
  assert.equal(canCarry(build(new MuxedAccount(new Account(key.publicKey(), "1"), "7"), payment).toXDR()), null);
  const inner = build(new Account(key.publicKey(), "1"), payment);
  assert.ok(canCarry(inner.toXDR()));
  inner.sign(key);
  assert.equal(canCarry(TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), "200", inner, NETWORK).toXDR()), null);
  for (const nothing of ["", "AAAA", "no xdr", inner.toXDR().slice(0, 80)]) assert.equal(canCarry(nothing), null);
});
