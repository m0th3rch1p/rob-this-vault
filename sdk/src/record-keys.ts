/** The keys in a stored vault record, as the vault knows them and as signers. */
import { softwareSigner, type VaultSigner } from "./auth";
import { backupKey, backupSigner } from "./backup";
import { fromBase64Url, fromHex } from "./bytes";
import type { VaultKey } from "./contract";
import { p256PublicKey } from "./p256";
import type { VaultRecord } from "./store";
import type { PasskeyProvider } from "./webauthn";

export function recordKeys(passkeys: PasskeyProvider) {
  const softKey = (scalar: string): VaultKey => ({ kind: "p256", publicKey: p256PublicKey(fromHex(scalar)) });
  const soft = (scalar: string): VaultSigner => softwareSigner(fromHex(scalar));
  return {
    softKey, soft,
    // Kept away from the phone, so they need not be P-256: see backup.ts.
    savedKey: (seed: string): VaultKey => ({ kind: "p256", publicKey: backupKey(fromHex(seed)) }),
    saved: (seed: string): VaultSigner => backupSigner(fromHex(seed)),
    ownerKey: (r: VaultRecord): VaultKey => (r.passkey ? { kind: "webauthn", publicKey: fromHex(r.passkey.publicKey) } : softKey(r.ownerScalar!)),
    ownerSigner: (r: VaultRecord): VaultSigner => (r.passkey
      ? passkeys.signer({ credentialId: fromBase64Url(r.passkey.credentialId), publicKey: fromHex(r.passkey.publicKey) })
      : soft(r.ownerScalar!)),
  };
}
