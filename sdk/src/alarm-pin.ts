/**
 * Two PINs for one phone: the everyday one, and an alarm PIN for when somebody is standing there.
 *
 * What is kept on the phone is two sealed slots of the same size, in random order. Both hold the key of
 * the pocket money (see forced.ts). One also holds the alarm key; the other has noise in its place. Without
 * a PIN nothing tells them apart, and opening always costs the same: one slow key, then both slots.
 *
 * A PIN is a signal here, never the lock. Four digits can be guessed by anyone who copies the phone's
 * storage. What protects the money is the vault's limit and delay, which hold whichever PIN is typed.
 */
import { fromHex, toHex } from "./bytes";

export const PIN_LENGTH = 4;
const ROUNDS = 600_000;
const SEED = 32;

/** `rounds` is how slow one guess is. Kept with the box, so that it can be raised later. */
export interface PinBox { version: 1; rounds: number; salt: string; slots: [SealedSlot, SealedSlot] }
interface SealedSlot { iv: string; data: string }

export const isPin = (text: string): boolean => /^\d{4}$/.test(text);

/** Why these two PINs would let somebody down, in words, or null when they are fine. */
export function pinTrouble(pin: string, alarm: string): string | null {
  if (!isPin(pin) || !isPin(alarm)) return `A PIN is ${PIN_LENGTH} digits.`;
  if (pin === alarm) return "The two PINs must be different.";
  if ([...pin].reverse().join("") === alarm) return "That is your PIN backwards. A robber would guess it first.";
  const apart = [...pin].filter((digit, i) => digit !== alarm[i]).length;
  if (apart < 2) return "Too close to your PIN: one slip would raise the alarm. Change at least two digits.";
  return null;
}

/** Two PINs drawn at random that pass the same rules as chosen ones. */
export function randomPins(random: (n: number) => Uint8Array): { pin: string; alarm: string } {
  for (;;) {
    const [pin, alarm] = [0, 1].map(() => random(4).reduce((digits, byte) => `${digits}${byte % 10}`, "")) as [string, string];
    if (!pinTrouble(pin, alarm)) return { pin, alarm };
  }
}

const plain = (b: Uint8Array): ArrayBuffer => new Uint8Array(b).buffer;

async function keyFor(pin: string, salt: Uint8Array, rounds: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: plain(salt), iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function sealPins(pin: string, alarm: string, seeds: { alarm: Uint8Array; pocket: Uint8Array }, random: (n: number) => Uint8Array, rounds = ROUNDS): Promise<PinBox> {
  const trouble = pinTrouble(pin, alarm);
  if (trouble) throw new Error(trouble);
  if (seeds.alarm.length !== SEED || seeds.pocket.length !== SEED) throw new Error("invalid seed");
  const salt = random(16);
  const seal = async (code: string, kind: 0 | 1, body: Uint8Array): Promise<SealedSlot> => {
    const iv = random(12);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv: plain(iv) }, await keyFor(code, salt, rounds), plain(Uint8Array.of(kind, ...body, ...seeds.pocket)));
    return { iv: toHex(iv), data: toHex(new Uint8Array(data)) };
  };
  const everyday = await seal(pin, 0, random(SEED));
  const help = await seal(alarm, 1, seeds.alarm);
  return { version: 1, rounds, salt: toHex(salt), slots: random(1)[0]! & 1 ? [help, everyday] : [everyday, help] };
}

/** null for a wrong PIN. `alarm` is the alarm key's seed, or null for the everyday PIN. */
export async function openPin(box: PinBox, pin: string): Promise<{ alarm: Uint8Array | null; pocket: Uint8Array } | null> {
  if (!isPin(pin)) return null;
  const key = await keyFor(pin, fromHex(box.salt), box.rounds);
  const opened = await Promise.all(box.slots.map((slot) =>
    crypto.subtle.decrypt({ name: "AES-GCM", iv: plain(fromHex(slot.iv)) }, key, plain(fromHex(slot.data))).then((b) => new Uint8Array(b), () => null)));
  const found = opened.find((body) => body !== null);
  return found ? { alarm: found[0] === 1 ? found.slice(1, 1 + SEED) : null, pocket: found.slice(1 + SEED) } : null;
}
