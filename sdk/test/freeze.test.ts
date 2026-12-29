// A freeze that is signed now and sent by somebody else later.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { authDigest, boundPayload, signaturePayload } from "../src/auth";
import { BACKUP_CONTEXT, backupKey } from "../src/backup";
import { toHex } from "../src/bytes";
import { vaultCalls } from "../src/contract";
import { SIGNED_FREEZE_LEDGERS, isSignedFreeze, sendFreeze, signFreeze, signersOf } from "../src/freeze";
import { alarmSight } from "../src/hidden-alarm";
import { decodeAuthEntry, encodeAuthEntry, encodeInvocation, type AuthEntry } from "../src/xdr";
import { Ledger, NET, harness } from "./fake-chain";

const SEED = new Uint8Array(32).fill(9);
const KEY = toHex(backupKey(SEED));

/** A vault whose second freeze key is the alarm PIN's. */
async function vaultWithAlarm() {
  const chain = new Ledger();
  const { engine } = harness({ chain });
  await engine.create("browser-key");
  const vault = engine.getState().vault!.address;
  chain.config = { ...chain.config!, freezeKeys: [chain.config!.freezeKeys[0]!, { kind: "p256", publicKey: backupKey(SEED) }] };
  chain.calls = [];
  return { chain, vault };
}

test("the alarm key signs a freeze that somebody without a key can send", async () => {
  const { chain, vault } = await vaultWithAlarm();
  const entry = decodeAuthEntry(encodeAuthEntry((await signFreeze(chain, NET, vault, SEED))!));
  assert.equal(chain.calls.length, 0, "signing sends nothing");
  assert.equal(entry.credentials!.signatureExpirationLedger, await chain.latestLedger() + SIGNED_FREEZE_LEDGERS);
  assert.deepEqual(signersOf(entry), [KEY]);
  assert.ok(isSignedFreeze(entry, vault, KEY, alarmSight(SEED), NET.passphrase));

  assert.equal((await sendFreeze(chain, vault, entry)).status, "accepted");
  assert.equal(chain.config!.freezeKind, "panic");
  const [sent] = chain.calls;
  assert.deepEqual([sent!.signers, sent!.authorization], [[], { nonce: entry.credentials!.nonce, expirationLedger: entry.credentials!.signatureExpirationLedger }]);
  assert.equal(await chain.frozenBy(vault, backupKey(SEED)), true, "and everybody can see that it was the alarm key");
});

test("the signature is the one the vault asks for: over its rule for this key, and its epoch at that time", async () => {
  const { chain, vault } = await vaultWithAlarm();
  const entry = (await signFreeze(chain, NET, vault, SEED))!;
  const map = (v: AuthEntry["credentials"]) => (v!.signature as { v: Array<[unknown, { v: Array<[unknown, { v: Uint8Array }]> }]> }).v[1]![1].v[0]![1].v;
  const [publicKey, signature] = [map(entry.credentials).slice(0, 1952), map(entry.credentials).slice(1952)];
  assert.equal(toHex(sha256(publicKey)), KEY.slice(66));
  const digest = (epoch: Uint8Array, rule: number) => authDigest(vault, boundPayload(epoch, signaturePayload(NET.passphrase, entry.credentials!, entry.invocation)), [rule]);
  const good = (d: Uint8Array) => ml_dsa65.verify(signature, d, publicKey, { context: BACKUP_CONTEXT });
  // Freeze rules 7 and 8 belong to the card and to the alarm PIN.
  assert.ok(good(digest(chain.epoch, 8)));
  assert.ok(!good(digest(chain.epoch, 7)));
  assert.ok(!good(digest(new Uint8Array(32).fill(2), 8)), "void in the next epoch");
});

test("only a freeze of this vault, by this key, from this secret counts", async () => {
  const { chain, vault } = await vaultWithAlarm();
  const other = new Uint8Array(32).fill(8);
  assert.equal(await signFreeze(chain, NET, vault, other), null, "a key the vault does not know");
  const entry = (await signFreeze(chain, NET, vault, SEED))!;
  const sight = alarmSight(SEED);
  const check = (patch: Partial<AuthEntry> = {}, of = vault, key = KEY, eyes = sight, network = NET.passphrase) => isSignedFreeze({ ...entry, ...patch }, of, key, eyes, network);
  assert.ok(check());
  const wrong: Array<[string, boolean]> = [
    ["another vault", check({}, NET.dollar.contract)],
    ["another key", check({}, vault, toHex(backupKey(other)))],
    ["another sight", check({}, vault, KEY, alarmSight(other))],
    ["another network", check({}, vault, KEY, sight, "Public Global Stellar Network ; September 2015")],
    ["opening instead", check({ invocation: encodeInvocation(vaultCalls(vault).setFrozen(false)) })],
    ["a payment instead", check({ invocation: encodeInvocation(vaultCalls(vault).queueTransfer(NET.dollar.contract, vault, 1n)) })],
    ["no signature", check({ credentials: null })],
    ["another number", check({ credentials: { ...entry.credentials!, nonce: 7n } })],
  ];
  for (const [what, counts] of wrong) assert.equal(counts, false, what);
});
