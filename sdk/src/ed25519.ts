import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";

ed.hashes.sha512 = sha512;

export async function ed25519PublicKey(seed: Uint8Array): Promise<Uint8Array> {
  return ed.getPublicKey(seed);
}

export async function ed25519Sign(message: Uint8Array, seed: Uint8Array): Promise<Uint8Array> {
  return ed.sign(message, seed);
}

export async function ed25519Verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): Promise<boolean> {
  return ed.verify(signature, message, publicKey);
}
