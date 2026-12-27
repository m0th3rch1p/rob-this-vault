/** The SDK's encodings against the vectors the Rust tests produce. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, authPayloadScVal, boundPayload, signaturePayload } from "../src/auth";
import { concat, fromHex, toHex, utf8 } from "../src/bytes";
import { recoveryChallenge } from "../src/contract";
import { contractIdFor } from "../src/tx";
import { TESTNET } from "../src/network";
import { decodeScVal, encodeInvocation, encodeScVal, sc, type AddressCredentials } from "../src/xdr";
import { encodeStrKey } from "../src/bytes";

const golden = JSON.parse(readFileSync(new URL("../../contracts/smart-vault/golden/auth.json", import.meta.url), "utf8")) as Record<string, string>;
const contract = (byte: number) => encodeStrKey("contract", new Uint8Array(32).fill(byte));
const account = contract(0x11);
const token = contract(0x22);
const verifier = contract(0x33);

const invocation = encodeInvocation({ contract: token, fn: "transfer", args: [sc.address(account), sc.address(verifier), sc.i128(25_000_000n)] });
const credentials: AddressCredentials = { version: 1, address: account, nonce: -5_000_000_000_123n, signatureExpirationLedger: 1_234_567, signature: sc.void() };

test("signature payload, both credential versions", () => {
  assert.equal(toHex(signaturePayload(TESTNET.passphrase, credentials, invocation)), golden.payloadV1);
  assert.equal(toHex(signaturePayload(TESTNET.passphrase, { ...credentials, version: 2 }, invocation)), golden.payloadV2);
});

test("auth digest over the payload bound to the epoch", () => {
  const bound = boundPayload(fromHex(golden.authEpoch!), fromHex(golden.payloadV1!));
  assert.equal(toHex(bound), golden.epochPayload);
  assert.equal(toHex(authDigest(account, bound, [7, 9])), golden.digest);
});

test("auth payload orders its signers like the host", () => {
  const key = (b: number) => concat(Uint8Array.of(4), new Uint8Array(64).fill(b));
  const signatures = [0xbb, 0xaa].map((b) => ({ verifier, publicKey: key(b), signature: new Uint8Array(64).fill(b) }));
  assert.equal(toHex(encodeScVal(authPayloadScVal(signatures, [7, 9]))), golden.authPayload);
});

test("recovery challenge", () => {
  const publicKey = concat(Uint8Array.of(4), new Uint8Array(64).fill(0xcc));
  assert.equal(toHex(recoveryChallenge(account, { kind: "p256", publicKey })), golden.recoveryChallenge);
});

test("deployed address", () => {
  const id = contractIdFor(TESTNET.passphrase, "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", new Uint8Array(32).fill(0x44));
  assert.equal(toHex(encodeScVal(sc.address(id))), golden.deployedAddress);
  assert.equal(decodeScVal(fromHex(golden.deployedAddress!)).t, "address");
  assert.equal(sha256(utf8("x")).length, 32);
});
