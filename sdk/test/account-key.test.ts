// The account in somebody's own wallet app as the key of a savings wallet. The fixed vector was signed by the real app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { signAsAccount, type AccountKey } from "../src/account-key";
import { SignerDeclined, softwareSigner } from "../src/auth";
import { decodeStrKey, encodeStrKey, toHex } from "../src/bytes";
import { ed25519PublicKey, ed25519Sign } from "../src/ed25519";
import { alarmNumber, alarmSight, carriesAlarm, placeIn } from "../src/hidden-alarm";
import { TESTNET } from "../src/network";
import { authorizeForWallet, walletCall, type AccountLibrary, type SmartWallet } from "../src/oz-account";
import { signedBy } from "../src/signed";
import { problemFrom } from "../src/submit";
import { sha256 } from "@noble/hashes/sha2.js";
import { decodeInvocation, encodeAuthEntry, sc, toNative, type AuthEntry, type ScVal } from "../src/xdr";
import { ENVELOPE, OWNER, SAVINGS } from "./account-key-vector";
import { PARK } from "./fake-wallets";

const contract = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const verifiers = { p256: contract(8), webauthn: contract(9) };
const wallet = (library: AccountLibrary = 8): SmartWallet => ({ address: contract(1), library, verifiers });
const SEED = new Uint8Array(32).fill(3);
const app = async (seed = SEED): Promise<AccountKey> => ({
  kind: "account", address: encodeStrKey("account", await ed25519PublicKey(SEED)), sign: async (preimage) => ed25519Sign(sha256(preimage), seed),
});
const PAY = { contract: contract(6), fn: "transfer", args: [sc.address(contract(1)), sc.address(contract(2)), sc.i128(85n)] };

test("our bytes are the ones that a real wallet app signed and the network took", async () => {
  const [mine] = signedBy(ENVELOPE, SAVINGS);
  const [theirs] = signedBy(ENVELOPE, OWNER);
  const { signature, nonce, signatureExpirationLedger } = theirs!.credentials!;
  const given = (toNative(signature) as Array<{ signature: Uint8Array }>)[0]!.signature;
  // Nothing is simulated here: the signature is checked against the bytes that this library asks to be signed.
  const key: AccountKey = { kind: "account", address: OWNER, sign: async () => given };
  const random = () => new Uint8Array(new BigInt64Array([nonce]).buffer).reverse();
  const made = await authorizeForWallet(TESTNET.passphrase, { address: SAVINGS, library: 8, verifiers }, [key], 0, decodeInvocation(mine!.invocation)!.call, mine!.credentials!.nonce, signatureExpirationLedger, random);
  assert.deepEqual(made.map((e) => toHex(encodeAuthEntry(e))), [mine!, theirs!].map((e) => toHex(encodeAuthEntry(e))));
});

test("the alarm hides in the savings wallet's number, and the app's own number says nothing", async () => {
  const alarmKey = new Uint8Array(32).fill(7);
  const input = walletCall(TESTNET.passphrase, wallet(), PAY, [await app()], [], 0, (signed) => alarmNumber(alarmKey, TESTNET.passphrase, signed, PARK));
  const signed: AuthEntry[] = [];
  const nonce = input.nonce!({ address: wallet().address, expirationLedger: 1_000, invocation: (await input.authorize!(PAY, 0n, 1_000))[0]!.invocation });
  signed.push(...await input.authorize!(PAY, nonce, 1_000));
  assert.deepEqual(signed.map((e) => carriesAlarm(alarmSight(alarmKey), TESTNET.passphrase, e)), [true, false]);
  assert.ok(Math.abs(placeIn(alarmKey, TESTNET.passphrase, signed[0]!)!.lat - PARK.lat) < 0.001);
  assert.deepEqual(input.signers, [], "the network's refusals are not sent to the ledger: the app would ask its owner again");
});

test("a wallet app that signs with another account is caught before anything is sent", async () => {
  const other = await app(new Uint8Array(32).fill(4));
  const signing = signAsAccount(TESTNET.passphrase, other, PAY, 1n, 10);
  await assert.rejects(signing, SignerDeclined);
  await assert.rejects(signAsAccount(TESTNET.passphrase, { ...other, sign: async () => new Uint8Array(3) }, PAY, 1n, 10), SignerDeclined);
  const said = problemFrom(await signing.catch((e: unknown) => e));
  assert.deepEqual([said.reason, said.detail], ["not-ready", "Your wallet app signed with another account, or for another network. Nothing was sent."]);
});

test("an account and a key of the wallet's own can sign together, in the order the network wants", async () => {
  const account = await app();
  const [own, by, ...more] = await authorizeForWallet(TESTNET.passphrase, wallet(), [softwareSigner(new Uint8Array(32).fill(9)), account], 0, PAY, 5n, 1_000);
  const signers = (own.credentials!.signature as { v: Array<[ScVal, { v: Array<[{ v: Array<{ v: unknown }> }, unknown]> }]> }).v[1]![1].v;
  assert.deepEqual(signers.map(([key]) => key.v[0]!.v), ["Delegated", "External"]);
  assert.equal(by!.credentials!.address, account.address);
  assert.equal(more.length, 0);
  assert.equal(decodeStrKey(account.address).payload.length, 32);
});

test("the older releases, which nobody tried with an account, are refused in words", async () => {
  await assert.rejects(authorizeForWallet(TESTNET.passphrase, wallet(7), [await app()], 0, PAY, 5n, 1_000), /0\.8/);
});
