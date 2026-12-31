/**
 * A recovery that needs two people on two phones. The contract takes both guardians' signatures in
 * one authorization, so the new phone fixes everything they sign (the new key, a nonce, an expiry
 * and the vault's current epoch) in one request, and each guardian signs that and nothing else.
 *
 * Neither text is secret. A request only asks; an approval only works for the one request it was
 * made for. What needs care is *whose* phone is asking: see `checkNumber`.
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, boundPayload, signaturePayload } from "./auth";
import { BACKUP_CONTEXT, isBackupKey } from "./backup";
import { compareBytes, concat, decodeStrKey, encodeStrKey, fromBase64Url, toBase64Url, toHex, utf8 } from "./bytes";
import { KEY_KIND, vaultCalls, type VaultKey } from "./contract";
import type { VaultNetwork } from "./network";
import { encodeInvocation, sc, type InvokeContract } from "./xdr";

/** A day: guardians have lives. The vault refuses it sooner if its epoch changes. */
export const REQUEST_LIFETIME_LEDGERS = 17_280;
export const PAIRS = [[0, 1], [0, 2], [1, 2]] as const;
export type Pair = (typeof PAIRS)[number];

export interface RescueRequest {
  vault: string;
  newOwner: VaultKey;
  /** The new key's signature over `recoveryChallenge`: the contract's proof that somebody holds it. */
  proof: Uint8Array;
  pair: Pair;
  nonce: bigint;
  expirationLedger: number;
  epoch: Uint8Array;
}

const VERSION = 1;
const HEAD = 1 + 1 + 1 + 32 + 65 + 8 + 4 + 32;
const MAX_PROOF = 2_048;
const PUBLIC_KEY = 1_952;
const SIGNATURE = 3_309;
const APPROVAL = 2 + PUBLIC_KEY + SIGNATURE;

const number = (value: bigint, bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => Number((value >> BigInt(8 * (bytes - 1 - i))) & 0xffn));
const numberOf = (bytes: Uint8Array) => bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n);

function requestBytes(r: RescueRequest): Uint8Array {
  const pair = PAIRS.findIndex(([i, j]) => i === r.pair[0] && j === r.pair[1]);
  return concat(
    Uint8Array.of(VERSION, KEY_KIND[r.newOwner.kind], pair), decodeStrKey(r.vault).payload, r.newOwner.publicKey,
    number(BigInt.asUintN(64, r.nonce), 8), number(BigInt(r.expirationLedger), 4), r.epoch, r.proof,
  );
}

export const encodeRequest = (r: RescueRequest): string => toBase64Url(requestBytes(r));

/** Throws on anything that is not a whole request. Says nothing about whether it should be approved. */
export function decodeRequest(text: string): RescueRequest {
  const bad = () => new Error("This recovery link is damaged. Ask for it again.");
  let b: Uint8Array;
  try {
    b = fromBase64Url(text.trim());
  } catch {
    throw bad();
  }
  const kind = b[1] === KEY_KIND.p256 ? "p256" : b[1] === KEY_KIND.webauthn ? "webauthn" : null;
  const pair = PAIRS[b[2] ?? -1];
  if (b.length <= HEAD || b.length > HEAD + MAX_PROOF || b[0] !== VERSION || !kind || !pair) throw bad();
  let at = 3;
  const take = (n: number) => {
    at += n;
    return b.slice(at - n, at);
  };
  return {
    vault: encodeStrKey("contract", take(32)), newOwner: { kind, publicKey: take(65) }, pair,
    nonce: BigInt.asIntN(64, numberOf(take(8))), expirationLedger: Number(numberOf(take(4))), epoch: take(32), proof: take(b.length),
  };
}

/** Where the approvals of a request are left. It reveals nothing that the request does not. */
export const mailboxOf = (r: RescueRequest): string => toHex(sha256(concat(utf8("orbit-rescue-mailbox-v1"), requestBytes(r))).slice(0, 16));

const STRETCH = 1 << 16;

/**
 * Twelve digits that both screens show, for the guardian to compare while talking to the caller. A
 * thief can send a request of their own, but it has another key and so another number. The hash is
 * repeated so that searching for a key with a given number is out of reach for the day a request lasts.
 */
export function checkNumber(r: Pick<RescueRequest, "vault" | "newOwner">): string {
  let h = sha256(concat(utf8("orbit-rescue-check-v1"), decodeStrKey(r.vault).payload, Uint8Array.of(KEY_KIND[r.newOwner.kind]), r.newOwner.publicKey));
  for (let i = 0; i < STRETCH; i++) h = sha256(h);
  return String(numberOf(h.slice(0, 16)) % 10n ** 12n).padStart(12, "0").match(/.{4}/g)!.join(" ");
}

export const rescueCall = (r: RescueRequest): InvokeContract =>
  vaultCalls(r.vault).initiateRecovery({ type: "Guardians", i: r.pair[0], j: r.pair[1] }, r.newOwner, r.proof);

/** What both guardians sign. `ruleId` is the vault's own rule for this pair. */
export function requestDigest(net: Pick<VaultNetwork, "passphrase">, r: RescueRequest, ruleId: number): Uint8Array {
  const payload = signaturePayload(net.passphrase, {
    version: 1, address: r.vault, nonce: r.nonce, signatureExpirationLedger: r.expirationLedger, signature: sc.void(),
  }, encodeInvocation(rescueCall(r)));
  return authDigest(r.vault, boundPayload(r.epoch, payload), [ruleId]);
}

export interface Approval { guardian: number; signature: Uint8Array }

export const encodeApproval = (a: Approval): string => toBase64Url(concat(Uint8Array.of(VERSION, a.guardian), a.signature));

/** The approval, if it is a real signature by one of the request's two guardians over this request. */
export function readApproval(text: string, r: RescueRequest, digest: Uint8Array, guardians: VaultKey[]): Approval | null {
  try {
    const b = fromBase64Url(text.trim());
    const guardian = b[1]!;
    if (b.length !== APPROVAL || b[0] !== VERSION || !(r.pair as readonly number[]).includes(guardian)) return null;
    const signature = b.slice(2);
    const publicKey = signature.slice(0, PUBLIC_KEY);
    const enrolled = guardians[guardian]?.publicKey;
    if (!enrolled || !isBackupKey(enrolled) || compareBytes(enrolled.slice(33), sha256(publicKey)) !== 0) return null;
    return ml_dsa65.verify(signature.slice(PUBLIC_KEY), digest, publicKey, { context: BACKUP_CONTEXT }) ? { guardian, signature } : null;
  } catch {
    return null;
  }
}
