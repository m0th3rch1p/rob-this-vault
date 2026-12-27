/**
 * The panic code on the victim's paper card: 28 characters in 7 groups of 4, Crockford base32
 * of a 128-bit seed followed by a CRC-12 of it. It names a freeze-only key and nothing else:
 * whoever holds it can freeze the vault it was enrolled in, and do nothing more.
 *
 * Detection: a systematic CRC-12 catches every error confined to 12 neighbouring bits, so
 * every single wrong character and every swap of two neighbouring characters. Other damage
 * slips through about once in 4096; the engine then finds that the key is not one of the
 * vault's, so a wrong code can never freeze or be mistaken for a refusal.
 */
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, utf8 } from "./bytes";
import { p256PublicKey } from "./p256";

export const PANIC_SEED_BYTES = 16;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 28;
const SEED_BITS = PANIC_SEED_BYTES * 8;
const CHECK_BITS = 12;

export function panicKey(seed: Uint8Array): { scalar: Uint8Array; publicKey: Uint8Array } {
  // Rejection sampling: a hash outside [1, n-1] is skipped, never reduced.
  for (let counter = 0; counter < 256; counter++) {
    const scalar = sha256(concat(utf8("orbit-panic-v2"), seed, Uint8Array.of(counter)));
    if (p256.utils.isValidSecretKey(scalar)) return { scalar, publicKey: p256PublicKey(scalar) };
  }
  throw new Error("no key could be derived from this code");
}

/** CRC-12 (polynomial 0x80F), bit by bit, most significant first. */
function crc12(bits: number[]): number {
  let crc = 0;
  for (const bit of bits) {
    const top = ((crc >> 11) ^ bit) & 1;
    crc = (crc << 1) & 0xfff;
    if (top) crc ^= 0x80f;
  }
  return crc;
}

const bitsOf = (value: number, width: number): number[] => Array.from({ length: width }, (_, i) => (value >> (width - 1 - i)) & 1);
const valueOf = (bits: number[]): number => bits.reduce((v, b) => (v << 1) | b, 0);

export function encodePanicCode(seed: Uint8Array): string {
  if (seed.length !== PANIC_SEED_BYTES) throw new Error("invalid panic code seed");
  const data = [...seed].flatMap((byte) => bitsOf(byte, 8));
  const bits = [...data, ...bitsOf(crc12(data), CHECK_BITS)];
  let text = "";
  for (let i = 0; i < bits.length; i += 5) text += ALPHABET[valueOf(bits.slice(i, i + 5))];
  return text.match(/.{4}/g)!.join("-");
}

/** Returns the seed. Case, spaces and dashes are ignored; O reads as 0, I and L as 1. */
export function decodePanicCode(code: string): Uint8Array {
  const clean = code.toUpperCase().replace(/[\s\p{Pd}]/gu, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== LENGTH) throw new Error(`A panic code has ${LENGTH} characters; this one has ${clean.length}.`);
  const bits = [...clean].flatMap((c) => {
    const value = ALPHABET.indexOf(c);
    if (value < 0) throw new Error(`"${c}" is not used in panic codes.`);
    return bitsOf(value, 5);
  });
  const data = bits.slice(0, SEED_BITS);
  if (crc12(data) !== valueOf(bits.slice(SEED_BITS))) throw new Error("The panic code has a typing mistake.");
  return Uint8Array.from({ length: PANIC_SEED_BYTES }, (_, i) => valueOf(data.slice(i * 8, i * 8 + 8)));
}
