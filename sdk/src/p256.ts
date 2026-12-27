/**
 * NIST P-256 as the Soroban host wants it: 65-byte uncompressed keys and 64-byte low-S
 * signatures. Browsers and authenticators hand out SPKI keys and DER signatures with high S
 * about half the time, and the host rejects those.
 */
import { p256 } from "@noble/curves/nist.js";

/** NIST P-256 prime field modulus p. */
export const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
/** NIST P-256 curve coefficient b. */
export const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
/** NIST P-256 subgroup order n. */
export const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** Exact floor(n / 2) threshold for Soroban Protocol 30 low-S malleability check. */
export const P256_HALF_N = P256_N >> 1n;

/**
 * Exact 26-byte ASN.1 DER prefix of a 91-byte NIST P-256 SubjectPublicKeyInfo:
 * SEQUENCE(89) { SEQUENCE(19) { OID id-ecPublicKey, OID prime256v1 }, BIT STRING(66, 0 unused) }
 */
export const P256_SPKI_HEADER = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
]);

function bytesToBigInt(bytes: Uint8Array): bigint {
  let out = 0n;
  for (const b of bytes) {
    out = (out << 8n) | BigInt(b);
  }
  return out;
}

function bigIntTo32Bytes(value: bigint): Uint8Array {
  if (value <= 0n || value >= P256_N) {
    throw new Error("ECDSA scalar out of valid [1, n-1] range");
  }
  const out = new Uint8Array(32);
  let cur = value;
  for (let i = 31; i >= 0; i -= 1) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function modP(n: bigint): bigint {
  const r = n % P256_P;
  return r >= 0n ? r : r + P256_P;
}

/** Verify an uncompressed 65-byte SEC1 point `0x04 || X || Y` lies on NIST P-256. */
export function isValidP256UncompressedPoint(sec1: Uint8Array): boolean {
  if (!(sec1 instanceof Uint8Array) || sec1.length !== 65 || sec1[0] !== 0x04) {
    return false;
  }
  const x = bytesToBigInt(sec1.subarray(1, 33));
  const y = bytesToBigInt(sec1.subarray(33, 65));
  if (x >= P256_P || y >= P256_P) return false;
  if (x === 0n && y === 0n) return false;
  // y^2 == x^3 - 3x + b (mod p)
  const lhs = modP(y * y);
  const rhs = modP(modP(x * x * x) - modP(3n * x) + P256_B);
  return lhs === rhs;
}

/**
 * Strip a 91-byte X.509 SPKI DER public key (or validate an already-65-byte SEC1 key)
 * into a curve-verified 65-byte `0x04 || X || Y` key for Soroban `BytesN<65>`.
 */
export function spkiToSorobanP256PublicKey(input: Uint8Array): Uint8Array {
  let candidate: Uint8Array;
  if (input.length === 91) {
    for (let i = 0; i < P256_SPKI_HEADER.length; i += 1) {
      if (input[i] !== P256_SPKI_HEADER[i]) {
        throw new Error(`Invalid P-256 SPKI DER header at byte ${i}`);
      }
    }
    candidate = input.slice(26, 91);
  } else if (input.length === 65) {
    candidate = input.slice(0, 65);
  } else {
    throw new Error(`Expected 91-byte SPKI or 65-byte SEC1 public key, got ${input.length} bytes`);
  }

  if (!isValidP256UncompressedPoint(candidate)) {
    throw new Error("Public key point is not on the NIST P-256 curve");
  }
  return candidate;
}

function readDerPositiveInt(buf: Uint8Array, offset: number): { value: bigint; nextOffset: number } {
  if (offset + 2 > buf.length || buf[offset] !== 0x02) {
    throw new Error("Invalid DER ECDSA signature: expected INTEGER tag (0x02)");
  }
  const len = buf[offset + 1]!;
  if (len === 0 || len > 33 || offset + 2 + len > buf.length) {
    throw new Error("Invalid DER ECDSA signature: invalid INTEGER length");
  }
  const slice = buf.subarray(offset + 2, offset + 2 + len);
  // ASN.1 DER rules: highest bit must be 0 (positive), and a leading 0x00 is only valid if next byte >= 0x80
  if ((slice[0]! & 0x80) !== 0) {
    throw new Error("Invalid DER ECDSA signature: negative INTEGER");
  }
  if (slice.length > 1 && slice[0] === 0x00 && (slice[1]! & 0x80) === 0) {
    throw new Error("Invalid DER ECDSA signature: non-minimal leading zero padding");
  }
  const value = bytesToBigInt(slice);
  if (value <= 0n || value >= P256_N) {
    throw new Error("Invalid DER ECDSA signature: scalar outside [1, n-1]");
  }
  return { value, nextOffset: offset + 2 + len };
}

/**
 * Normalize an already-fixed 64-byte `r || s` ECDSA signature to Soroban low-S form.
 */
export function normalizeRawP256LowS(raw64: Uint8Array): { signature: Uint8Array; normalizedFromHighS: boolean } {
  if (!(raw64 instanceof Uint8Array) || raw64.length !== 64) {
    throw new Error(`Expected 64-byte raw signature, got ${raw64?.length ?? 0}`);
  }
  const r = bytesToBigInt(raw64.subarray(0, 32));
  let s = bytesToBigInt(raw64.subarray(32, 64));
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) {
    throw new Error("ECDSA r or s scalar outside [1, n-1]");
  }
  let normalizedFromHighS = false;
  if (s > P256_HALF_N) {
    s = P256_N - s;
    normalizedFromHighS = true;
  }
  const out = new Uint8Array(64);
  out.set(bigIntTo32Bytes(r), 0);
  out.set(bigIntTo32Bytes(s), 32);
  return { signature: out, normalizedFromHighS };
}

/**
 * Parse an ASN.1 DER ECDSA signature from Android Keystore (`SHA256withECDSA`)
 * or WebAuthn `authenticatorAssertionResponse.signature` into a 64-byte Soroban
 * `BytesN<64>` (`r || s`) with mandatory low-S normalization (`s <= P256_HALF_N`).
 */
export function derEcdsaToSorobanLowS(der: Uint8Array): { signature: Uint8Array; normalizedFromHighS: boolean } {
  if (!(der instanceof Uint8Array) || der.length < 8 || der.length > 72 || der[0] !== 0x30) {
    throw new Error("Invalid DER ECDSA signature: expected SEQUENCE (0x30)");
  }
  const seqLen = der[1]!;
  if (seqLen + 2 !== der.length) {
    throw new Error("Invalid DER ECDSA signature: SEQUENCE length mismatch or trailing bytes");
  }
  const rParsed = readDerPositiveInt(der, 2);
  const sParsed = readDerPositiveInt(der, rParsed.nextOffset);
  if (sParsed.nextOffset !== der.length) {
    throw new Error("Invalid DER ECDSA signature: trailing bytes inside SEQUENCE");
  }

  let s = sParsed.value;
  let normalizedFromHighS = false;
  if (s > P256_HALF_N) {
    s = P256_N - s;
    normalizedFromHighS = true;
  }

  const out = new Uint8Array(64);
  out.set(bigIntTo32Bytes(rParsed.value), 0);
  out.set(bigIntTo32Bytes(s), 32);
  return { signature: out, normalizedFromHighS };
}

/** A software key. The same code signs in a browser and in Node. */
export function p256PublicKey(scalar: Uint8Array): Uint8Array {
  return p256.getPublicKey(scalar, false);
}

export function p256RandomScalar(random: (n: number) => Uint8Array): Uint8Array {
  for (;;) {
    const s = random(32);
    if (p256.utils.isValidSecretKey(s)) return s;
  }
}

/** ECDSA-SHA256 over `message`, returned as 64-byte low-S r || s. */
export function p256Sign(message: Uint8Array, scalar: Uint8Array): Uint8Array {
  return normalizeRawP256LowS(p256.sign(message, scalar, { prehash: true, format: "compact" })).signature;
}

export function p256Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  return p256.verify(signature, message, publicKey, { prehash: true, format: "compact", lowS: true });
}
