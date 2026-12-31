/**
 * The panic code on the victim's paper card: 28 characters in 7 groups of 4, Crockford base32
 * of a 128-bit seed followed by a CRC-12 of it. It names a freeze-only key and nothing else:
 * whoever holds it can freeze the vault it was enrolled in, and do nothing more. The guardian and
 * recovery cards use the same writing for their own keys; the three can never be the same key.
 *
 * Detection: a systematic CRC-12 catches every error confined to 12 neighbouring bits, so
 * every single wrong character and every swap of two neighbouring characters. Other damage
 * slips through about once in 4096; the engine then finds that the key is not one of the
 * vault's, so a wrong code can never freeze or be mistaken for a refusal.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import type { VaultSigner } from "./auth";
import { backupSigner } from "./backup";
import { concat, utf8 } from "./bytes";

export const PANIC_SEED_BYTES = 16;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 28;
const SEED_BITS = PANIC_SEED_BYTES * 8;
const CHECK_BITS = 12;

/** The freeze-only key this code stands for: a post-quantum backup key like the others. */
export const panicSigner = (seed: Uint8Array): VaultSigner => backupSigner(sha256(concat(utf8("orbit-panic-v3"), seed)));

/** What a card says it is. The same 28 characters would name a different key in each role. */
export type CardRole = "guardian" | "recovery";

/** The 32-byte seed of a card's backup key. */
export const cardKeySeed = (role: CardRole, seed: Uint8Array): Uint8Array => sha256(concat(utf8(`orbit-${role}-card-v1`), seed));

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
const numberOf = (bits: number[]): number => bits.reduce((v, b) => (v << 1) | b, 0);

export function encodePanicCode(seed: Uint8Array): string {
  if (seed.length !== PANIC_SEED_BYTES) throw new Error("invalid panic code seed");
  const data = [...seed].flatMap((byte) => bitsOf(byte, 8));
  const bits = [...data, ...bitsOf(crc12(data), CHECK_BITS)];
  let text = "";
  for (let i = 0; i < bits.length; i += 5) text += ALPHABET[numberOf(bits.slice(i, i + 5))];
  return text.match(/.{4}/g)!.join("-");
}

/** Returns the seed. Case, spaces and dashes are ignored; O reads as 0, I and L as 1. */
export function decodePanicCode(code: string, noun = "panic code"): Uint8Array {
  const clean = code.toUpperCase().replace(/[\s\p{Pd}]/gu, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== LENGTH) throw new Error(`${/^[aeiou]/i.test(noun) ? "An" : "A"} ${noun} has ${LENGTH} characters; this one has ${clean.length}.`);
  const bits = [...clean].flatMap((c) => {
    const value = ALPHABET.indexOf(c);
    if (value < 0) throw new Error(`"${c}" is not used in ${noun}s.`);
    return bitsOf(value, 5);
  });
  const data = bits.slice(0, SEED_BITS);
  if (crc12(data) !== numberOf(bits.slice(SEED_BITS))) throw new Error(`The ${noun} has a typing mistake.`);
  return Uint8Array.from({ length: PANIC_SEED_BYTES }, (_, i) => numberOf(data.slice(i * 8, i * 8 + 8)));
}
