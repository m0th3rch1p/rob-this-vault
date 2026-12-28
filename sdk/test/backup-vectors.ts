// One fixed digest signed by a backup key and by a phone key. The Rust verifier checks the same bytes.
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { BACKUP_CONTEXT, backupKey } from "../src/backup";
import { concat, utf8 } from "../src/bytes";
import { p256PublicKey, p256Sign } from "../src/p256";

export const SEED = sha256(utf8("test vector: backup key"));
export const DIGEST = sha256(utf8("test vector: digest"));

export async function vectors(): Promise<Record<string, Uint8Array>> {
  const { publicKey, secretKey } = ml_dsa65.keygen(SEED);
  const scalar = sha256(utf8("test vector: phone key"));
  // The client signs with fresh randomness; without it the bytes are always the same.
  const sign = (context?: Uint8Array) => concat(publicKey, ml_dsa65.sign(DIGEST, secretKey, { extraEntropy: false, ...(context ? { context } : {}) }));
  return {
    digest: DIGEST,
    "ml-dsa-key": backupKey(SEED),
    "ml-dsa-signature": sign(BACKUP_CONTEXT),
    "ml-dsa-no-context": sign(),
    "p256-key": p256PublicKey(scalar),
    "p256-signature": p256Sign(DIGEST, scalar),
  };
}
