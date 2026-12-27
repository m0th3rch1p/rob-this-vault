/** Every v2 argument and view, byte for byte against what the contract's own tests produce. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { fromHex, toHex } from "../src/bytes";
import {
  changeScVal, constructorArgs, decodeConfig, decodeQueue, initiatorScVal,
  type Change, type VaultKey,
} from "../src/contract";
import { p256PublicKey } from "../src/p256";
import { webAuthnSigData } from "../src/webauthn";
import { decodeScVal, encodeScVal, type ScVal } from "../src/xdr";

const golden = JSON.parse(readFileSync(new URL("../../contracts/smart-vault/golden/vault.json", import.meta.url), "utf8"));
const addresses = golden.addresses as Record<"vault" | "token" | "p256Verifier" | "webauthnVerifier" | "oracle" | "destination", string>;
const key = (name: string): VaultKey => {
  const k = golden.keys[name] as { seed: number; kind: number; publicKey: string };
  const publicKey = p256PublicKey(new Uint8Array(32).fill(k.seed));
  assert.equal(toHex(publicKey), k.publicKey, `${name} public key`);
  return { kind: k.kind === 1 ? "webauthn" : "p256", publicKey };
};
const hex = (v: ScVal) => toHex(encodeScVal(v));

const oracle = { oracle: addresses.oracle, asset: { other: "USDC" }, decimals: 14 };
const verifiers = { p256: addresses.p256Verifier, webauthn: addresses.webauthnVerifier };
const policy = { token: addresses.token, instantDailyCap: 150_000_000n, transferDelayLedgers: 120, recoveryDelayLedgers: 12 };
const protection = { recoveryKey: key("recovery"), guardians: ["guardian0", "guardian1", "guardian2"].map(key), freezeKeys: [key("freeze")] };

test("constructor arguments", () => {
  const [owner, v, o, p, pr] = constructorArgs({ owner: key("owner"), verifiers, oracle, policy, protection }).map(hex);
  assert.deepEqual({ owner, verifiers: v, oracle: o, policy: p, protection: pr }, golden.constructorArgs);
});

test("every kind of queued change", () => {
  const session = key("session");
  const changes: Change[] = [
    { type: "SetRecoveryKey", keys: [session] },
    { type: "SetGuardians", keys: protection.guardians },
    { type: "AddFreezeKey", key: session },
    { type: "RemoveFreezeKey", publicKey: key("freeze").publicKey },
    { type: "RaiseDailyCap", cap: 1_000_000_000n },
    { type: "AddSession", grant: { key: session, token: addresses.token, maxPerTx: 10_000_000n, dailyCap: 20_000_000n, expiresAtLedger: 100_000, destinations: [addresses.destination] } },
    { type: "SetOracle", oracle },
  ];
  assert.deepEqual(Object.fromEntries(changes.map((c) => [c.type, hex(changeScVal(c))])), golden.changes);
});

test("recovery initiators", () => {
  assert.deepEqual([{ type: "RecoveryKey" } as const, { type: "Guardians", i: 0, j: 2 } as const].map((i) => hex(initiatorScVal(i))), golden.initiators);
});

test("the passkey signature data", () => {
  const w = golden.webauthn;
  const der = p256.Signature.fromBytes(fromHex(w.signature), "compact").toBytes("der");
  const out = webAuthnSigData({ authenticatorData: fromHex(w.authenticatorData), clientDataJSON: fromHex(w.clientData), signature: der });
  assert.equal(toHex(out), w.sigDataXdr);
});

test("get_config reads back", () => {
  const c = decodeConfig(decodeScVal(fromHex(golden.vaultConfig)));
  assert.deepEqual(c, {
    owner: key("owner"), recoveryKey: protection.recoveryKey, guardians: protection.guardians, freezeKeys: protection.freezeKeys,
    verifiers, oracle, policy, freezeKind: "none", lockdownUntilLedger: 0, productionDelays: false,
  });
});

test("get_queue reads back", () => {
  const q = decodeQueue(decodeScVal(fromHex(golden.queue)));
  assert.equal(q.transfers.length, 1);
  assert.deepEqual([q.transfers[0]!.token, q.transfers[0]!.to, q.transfers[0]!.amount, q.transfers[0]!.executableAtLedger],
    [addresses.token, addresses.destination, 850_000_000n, 1_120]);
  assert.deepEqual([q.changes.length, q.changes[0]!.change.type, q.changes[0]!.executableAtLedger], [1, "SetGuardians", 1_120]);
});
