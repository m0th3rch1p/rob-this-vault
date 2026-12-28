import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { toHex } from "../src/bytes";
import { decodePanicCode, encodePanicCode, panicSigner } from "../src/panic";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const seeds = Array.from({ length: 40 }, (_, i) => new Uint8Array(createHash("sha256").update(`seed ${i}`).digest()).slice(0, 16));
const plain = (code: string) => code.replaceAll("-", "");
const accepts = (code: string) => {
  try {
    decodePanicCode(code);
    return true;
  } catch {
    return false;
  }
};

test("round trip: seven groups of four", () => {
  for (const seed of [...seeds, new Uint8Array(16), new Uint8Array(16).fill(255)]) {
    const code = encodePanicCode(seed);
    assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(toHex(decodePanicCode(code)), toHex(seed));
  }
});

test("case, spacing, dashes and look-alike characters are forgiven", () => {
  const seed = new Uint8Array(16);
  const code = encodePanicCode(seeds[3]!);
  const sloppy = ` ${code.toLowerCase().replaceAll("-", " ")} `.replaceAll("0", "o").replaceAll("1", "l");
  assert.equal(toHex(decodePanicCode(sloppy)), toHex(seeds[3]!));
  assert.equal(toHex(decodePanicCode(encodePanicCode(seed).replaceAll("0", "O").replaceAll("-", "\u2013"))), toHex(seed));
  assert.equal(toHex(decodePanicCode(code.replaceAll("1", "I"))), toHex(seeds[3]!));
});

test("every single wrong character is caught", () => {
  let tried = 0;
  for (const seed of seeds) {
    const code = plain(encodePanicCode(seed));
    for (let at = 0; at < code.length; at++) {
      for (const c of ALPHABET) {
        if (c === code[at]) continue;
        tried++;
        assert.ok(!accepts(code.slice(0, at) + c + code.slice(at + 1)), `${code} position ${at} as ${c}`);
      }
    }
  }
  assert.equal(tried, 40 * 28 * 31);
});

test("every swap of neighbouring characters is caught", () => {
  for (const seed of seeds) {
    const code = plain(encodePanicCode(seed));
    for (let at = 0; at + 1 < code.length; at++) {
      if (code[at] === code[at + 1]) continue;
      assert.ok(!accepts(code.slice(0, at) + code[at + 1] + code[at] + code.slice(at + 2)), `${code} swapped at ${at}`);
    }
  }
});

test("other damage is almost always caught (about 1 in 4096 slips through)", () => {
  let tried = 0;
  let missed = 0;
  for (const seed of seeds) {
    const code = [...plain(encodePanicCode(seed))];
    for (let a = 0; a < 28; a++) {
      for (let b = a + 2; b < 28; b++) {
        if (code[a] === code[b]) continue;
        const swapped = [...code];
        [swapped[a], swapped[b]] = [swapped[b]!, swapped[a]!];
        tried++;
        if (accepts(swapped.join(""))) missed++;
      }
    }
  }
  assert.ok(missed / tried < 0.002, `${missed} of ${tried}`);
});

test("a wrong length or character is rejected, and the key depends on the seed", () => {
  for (const bad of ["", "ABCD", `${encodePanicCode(seeds[0]!)}0`, "U".repeat(28)]) assert.ok(!accepts(bad));
  assert.notEqual(toHex(panicSigner(seeds[0]!).publicKey), toHex(panicSigner(seeds[1]!).publicKey));
});
