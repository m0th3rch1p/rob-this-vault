/** Byte helpers. No Buffer, so the same code runs in a browser and in Node. */

export function toHex(b: Uint8Array): string {
  let out = "";
  for (const x of b) out += x.toString(16).padStart(2, "0");
  return out;
}

export function fromHex(s: string): Uint8Array {
  if (s.length % 2 !== 0 || /[^0-9a-fA-F]/.test(s)) throw new Error("invalid hex");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(u: Uint8Array): string {
  let out = "";
  for (let i = 0; i < u.length; i += 3) {
    const a = u[i]!;
    const b = u[i + 1];
    const c = u[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? "=" : B64[c & 63]!;
  }
  return out;
}

export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let n = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error("invalid base64");
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

/** As browsers give keys and as links carry them: no +, no / and no = at the end. */
export const toBase64Url = (u: Uint8Array): string => toBase64(u).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
export const fromBase64Url = (s: string): Uint8Array => fromBase64(s.replaceAll("-", "+").replaceAll("_", "/"));

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function toBase32(u: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of u) {
    acc = ((acc << 8) | b) & 0xffffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(acc >> bits) & 31];
    }
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error("invalid base32");
    acc = ((acc << 5) | v) & 0xffffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** CRC16-XModem, as used by Stellar strkeys. */
export function crc16(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export type StrKeyKind = "account" | "contract" | "seed";
const VERSION: Record<StrKeyKind, number> = { account: 6 << 3, contract: 2 << 3, seed: 18 << 3 };

export function encodeStrKey(kind: StrKeyKind, payload: Uint8Array): string {
  if (payload.length !== 32) throw new Error("strkey payload must be 32 bytes");
  const body = concat(Uint8Array.of(VERSION[kind]), payload);
  const crc = crc16(body);
  return toBase32(concat(body, Uint8Array.of(crc & 0xff, crc >> 8)));
}

export function decodeStrKey(address: string): { kind: StrKeyKind; payload: Uint8Array } {
  if (!/^[A-Z2-7]{56}$/.test(address)) throw new Error("not a Stellar address");
  const raw = fromBase32(address);
  const body = raw.subarray(0, 33);
  const crc = raw[33]! | (raw[34]! << 8);
  if (crc16(body) !== crc) throw new Error("address checksum does not match");
  const kind = (Object.keys(VERSION) as StrKeyKind[]).find((k) => VERSION[k] === body[0]);
  if (!kind) throw new Error("unsupported address type");
  return { kind, payload: body.slice(1) };
}
