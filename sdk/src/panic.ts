/**
 * Panic code. It carries the vault address and the seed of a freeze-only key, so someone on
 * another device can freeze the vault. It can do nothing else.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, crc16, decodeStrKey, encodeStrKey, fromBase32, toBase32, utf8 } from "./bytes";
import { p256PublicKey } from "./p256";

export const PANIC_SEED_BYTES = 16;
const PREFIX = "RTV";

export function panicKey(seed: Uint8Array): { scalar: Uint8Array; publicKey: Uint8Array } {
  const scalar = sha256(concat(utf8("orbit-panic-v1"), seed));
  return { scalar, publicKey: p256PublicKey(scalar) };
}

export function encodePanicCode(contractId: string, seed: Uint8Array): string {
  const { kind, payload } = decodeStrKey(contractId);
  if (kind !== "contract" || seed.length !== PANIC_SEED_BYTES) throw new Error("invalid panic code parts");
  const body = concat(payload, seed);
  const crc = crc16(body);
  const text = toBase32(concat(body, Uint8Array.of(crc >> 8, crc & 0xff)));
  return [PREFIX, ...(text.match(/.{1,4}/g) ?? [])].join("-");
}

export function decodePanicCode(code: string): { contractId: string; seed: Uint8Array } {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!clean.startsWith(PREFIX)) throw new Error("That is not a panic code.");
  let raw: Uint8Array;
  try {
    raw = fromBase32(clean.slice(PREFIX.length));
  } catch {
    throw new Error("That is not a panic code.");
  }
  const body = raw.subarray(0, 32 + PANIC_SEED_BYTES);
  if (raw.length !== body.length + 2 || crc16(body) !== ((raw[body.length]! << 8) | raw[body.length + 1]!)) {
    throw new Error("The panic code has a typing mistake.");
  }
  return { contractId: encodeStrKey("contract", body.slice(0, 32)), seed: body.slice(32) };
}
