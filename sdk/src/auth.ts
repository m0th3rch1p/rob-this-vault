/**
 * What a vault key signs:
 *
 *   payload = sha256(HashIdPreimage::SorobanAuthorization[WithAddress])
 *   bound   = sha256(auth_epoch || payload)
 *   digest  = sha256(XDR(AuthDigestPreimage { account, context_rule_ids, signature_payload: bound }))
 *
 * A P-256 key signs the digest (64-byte r || s, low-S). A backup key signs it with ML-DSA-65. A passkey signs a WebAuthn assertion
 * whose challenge is the digest, sent as the XDR of `WebAuthnSigData`.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { isBackupKey } from "./backup";
import { utf8 } from "./bytes";
import type { KeyKind, Verifiers } from "./contract";
import { p256PublicKey, p256Sign, spkiToSorobanP256PublicKey } from "./p256";
import {
  XdrWriter, compareScVal, encodeScVal, sc, writeAddress,
  type AddressCredentials, type AuthEntry, type ScVal,
} from "./xdr";

export interface VaultSigner {
  kind: KeyKind;
  /** 65 bytes: an uncompressed point, or the commitment to a backup key (see backup.ts). */
  publicKey: Uint8Array;
  /** The bytes the key's verifier contract expects for this digest. */
  sign(digest: Uint8Array): Promise<Uint8Array>;
}

export function softwareSigner(scalar: Uint8Array): VaultSigner {
  return { kind: "p256", publicKey: p256PublicKey(scalar), sign: async (digest) => p256Sign(digest, scalar) };
}

export function networkId(passphrase: string): Uint8Array {
  return sha256(utf8(passphrase));
}

export function signaturePayload(passphrase: string, credentials: AddressCredentials, invocation: Uint8Array): Uint8Array {
  const w = new XdrWriter();
  // EnvelopeType SOROBAN_AUTHORIZATION = 9, ..._WITH_ADDRESS = 10.
  w.u32(credentials.version === 2 ? 10 : 9).opaque(networkId(passphrase)).u64(credentials.nonce).u32(credentials.signatureExpirationLedger);
  if (credentials.version === 2) writeAddress(w, credentials.address);
  return sha256(w.raw(invocation).bytes());
}

/** Ties a payload to the vault's current epoch, which is redrawn whenever a freeze is left. */
export function boundPayload(epoch: Uint8Array, payload: Uint8Array): Uint8Array {
  return sha256(Uint8Array.from([...epoch, ...payload]));
}

export function authDigest(account: string, payload: Uint8Array, contextRuleIds: number[]): Uint8Array {
  return sha256(encodeScVal(sc.struct({
    account: sc.address(account),
    context_rule_ids: sc.vec(contextRuleIds.map(sc.u32)),
    signature_payload: sc.bytes(payload),
  })));
}

export interface ExternalSignature { verifier: string; publicKey: Uint8Array; signature: Uint8Array }

/** The `AuthPayload` value the vault's `__check_auth` receives. */
export function authPayloadScVal(signatures: ExternalSignature[], contextRuleIds: number[]): ScVal {
  const entries: Array<[ScVal, ScVal]> = signatures.map((s) => [
    sc.vec([sc.symbol("External"), sc.address(s.verifier), sc.bytes(s.publicKey)]),
    sc.bytes(s.signature),
  ]);
  entries.sort(([a], [b]) => compareScVal(a, b));
  return sc.struct({ context_rule_ids: sc.vec(contextRuleIds.map(sc.u32)), signers: { t: "map", v: entries } });
}

/** Sign one authorization entry that the vault itself must approve. Signers may be of mixed kinds. */
export async function buildAndSignSorobanAuth(input: {
  passphrase: string;
  entry: AuthEntry;
  signers: VaultSigner[];
  verifiers: Verifiers;
  contextRuleIds: number[];
  /** `get_auth_epoch`, read just before signing. */
  epoch: Uint8Array;
  expirationLedger: number;
}): Promise<AuthEntry> {
  const base = input.entry.credentials;
  if (!base) throw new Error("this entry is not authorized by the vault");
  const credentials: AddressCredentials = { ...base, signatureExpirationLedger: input.expirationLedger };
  const payload = signaturePayload(input.passphrase, credentials, input.entry.invocation);
  const digest = authDigest(credentials.address, boundPayload(input.epoch, payload), input.contextRuleIds);
  const signatures: ExternalSignature[] = [];
  // One after another: two passkey prompts must not open at once.
  for (const signer of input.signers) {
    signatures.push({
      verifier: input.verifiers[signer.kind],
      publicKey: isBackupKey(signer.publicKey) ? signer.publicKey : spkiToSorobanP256PublicKey(signer.publicKey),
      signature: await signer.sign(digest),
    });
  }
  return { credentials: { ...credentials, signature: authPayloadScVal(signatures, input.contextRuleIds) }, invocation: input.entry.invocation };
}
