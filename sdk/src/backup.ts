/**
 * Backup keys: the recovery key, the guardians and the panic code. They sign with ML-DSA-65
 * (FIPS 204), which a quantum computer is not expected to break, and the network checks it with
 * the host function Protocol 30 added. The phone's own key stays P-256, because that is what
 * phones and passkeys can do; the vault assumes that key may be in a thief's hands anyway.
 *
 * The vault stores keys as 65 bytes, so it holds a commitment (see contracts/hybrid-verifier):
 *
 *   key       = 0x04 || 0xff * 32 || sha256(public key)
 *   signature = public key (1,952) || ML-DSA-65 signature (3,309)
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { VaultSigner } from "./auth";
import { concat, utf8 } from "./bytes";

export const BACKUP_CONTEXT = utf8("rob-this-vault:backup-key:v1");
const MARKER = Uint8Array.of(0x04, ...new Uint8Array(32).fill(0xff));

export const isBackupKey = (key: Uint8Array): boolean => key.length === 65 && MARKER.every((b, i) => key[i] === b);

export const backupKey = (seed: Uint8Array): Uint8Array => concat(MARKER, sha256(ml_dsa65.keygen(seed).publicKey));

/** `seed` is 32 bytes; the whole key pair follows from it. */
export function backupSigner(seed: Uint8Array): VaultSigner {
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  return {
    // The vault's slot for software keys. Its verifier tells the two kinds apart by the key.
    kind: "p256",
    publicKey: concat(MARKER, sha256(publicKey)),
    sign: async (digest) => concat(publicKey, ml_dsa65.sign(digest, secretKey, { context: BACKUP_CONTEXT })),
  };
}
