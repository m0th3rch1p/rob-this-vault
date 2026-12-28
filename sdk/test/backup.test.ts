import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { BACKUP_CONTEXT, backupKey, backupSigner, isBackupKey } from "../src/backup";
import { toHex } from "../src/bytes";
import { P256_P, isValidP256UncompressedPoint, p256PublicKey } from "../src/p256";
import { DIGEST, SEED, vectors } from "./backup-vectors";

test("the client still makes the signatures the verifier contract is tested with", async () => {
  for (const [name, bytes] of Object.entries(await vectors())) {
    const file = readFileSync(new URL(`../../contracts/hybrid-verifier/vectors/${name}.bin`, import.meta.url));
    assert.equal(toHex(bytes), toHex(new Uint8Array(file)), name);
  }
});

test("a backup key signs its public key and an ML-DSA-65 signature", async () => {
  const signer = backupSigner(SEED);
  const out = await signer.sign(DIGEST);
  assert.equal(out.length, 1952 + 3309);
  const publicKey = out.slice(0, 1952);
  assert.ok(ml_dsa65.verify(out.slice(1952), DIGEST, publicKey, { context: BACKUP_CONTEXT }));
  assert.ok(!ml_dsa65.verify(out.slice(1952), DIGEST, publicKey));
  assert.equal(toHex(signer.publicKey), toHex(backupKey(SEED)));
  assert.equal(toHex(signer.publicKey.slice(33)), toHex(sha256(publicKey)));
});

test("a backup key can never be mistaken for a phone key", () => {
  const key = backupKey(SEED);
  assert.equal(key.length, 65);
  assert.ok(isBackupKey(key));
  assert.ok(BigInt(`0x${toHex(key.slice(1, 33))}`) >= P256_P);
  assert.ok(!isValidP256UncompressedPoint(key));
  assert.ok(!isBackupKey(p256PublicKey(new Uint8Array(32).fill(7))));
});
