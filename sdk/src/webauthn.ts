/**
 * Passkeys. The relying party is the page's own hostname. User verification is required: the
 * contract refuses an assertion without it.
 */
import { concat, fromBase64, toBase64 } from "./bytes";
import { derEcdsaToSorobanLowS, spkiToSorobanP256PublicKey } from "./p256";
import type { VaultSigner } from "./auth";
import { encodeScVal, sc } from "./xdr";

/** The person dismissed the prompt, or the platform refused to show it. */
export class PasskeyCancelled extends Error {}

export interface Passkey { credentialId: Uint8Array; publicKey: Uint8Array }

export interface PasskeyProvider {
  available(): Promise<boolean>;
  create(label: string): Promise<Passkey>;
  signer(passkey: Passkey): VaultSigner;
}

export const toBase64Url = (b: Uint8Array): string => toBase64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromBase64Url = (s: string): Uint8Array => fromBase64(s.replace(/-/g, "+").replace(/_/g, "/"));

export interface Assertion { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array }

/** XDR of OpenZeppelin `WebAuthnSigData`, with the DER signature turned into low-S r || s. */
export function webAuthnSigData(a: Assertion): Uint8Array {
  return encodeScVal(sc.struct({
    authenticator_data: sc.bytes(a.authenticatorData),
    client_data: sc.bytes(a.clientDataJSON),
    signature: sc.bytes(derEcdsaToSorobanLowS(a.signature).signature),
  }));
}

// ---- COSE fallback ------------------------------------------------------------

type Cbor = number | Uint8Array | string | Cbor[] | Map<Cbor, Cbor> | boolean | null;

/** Just enough CBOR for an attestation object and a COSE key. */
function readCbor(b: Uint8Array, at: number, depth = 0): { value: Cbor; next: number } {
  if (depth > 8) throw new Error("passkey data is nested too deeply");
  const first = b[at];
  if (first === undefined) throw new Error("passkey data ended early");
  const major = first >> 5;
  const low = first & 31;
  let next = at + 1;
  let n = low;
  if (low >= 24) {
    if (low > 26) throw new Error("unsupported passkey data");
    const size = 1 << (low - 24);
    n = 0;
    for (let i = 0; i < size; i++) n = n * 256 + b[next++]!;
  }
  const take = (len: number) => {
    if (next + len > b.length) throw new Error("passkey data ended early");
    const out = b.slice(next, next + len);
    next += len;
    return out;
  };
  const item = () => {
    const r = readCbor(b, next, depth + 1);
    next = r.next;
    return r.value;
  };
  switch (major) {
    case 0: return { value: n, next };
    case 1: return { value: -1 - n, next };
    case 2: return { value: take(n), next };
    case 3: return { value: String.fromCharCode(...take(n)), next };
    case 4: {
      const out: Cbor[] = [];
      for (let i = 0; i < n; i++) out.push(item());
      return { value: out, next };
    }
    case 5: {
      const out = new Map<Cbor, Cbor>();
      for (let i = 0; i < n; i++) {
        const k = item();
        out.set(k, item());
      }
      return { value: out, next };
    }
    case 7: return { value: low === 21 ? true : low === 20 ? false : null, next };
    default: throw new Error("unsupported passkey data");
  }
}

/** The P-256 point inside an attestation object's credential data. */
export function publicKeyFromAttestation(attestationObject: Uint8Array): Uint8Array {
  const root = readCbor(attestationObject, 0).value;
  const authData = root instanceof Map ? root.get("authData") : undefined;
  if (!(authData instanceof Uint8Array) || authData.length < 55 || (authData[32]! & 0x40) === 0) {
    throw new Error("the passkey did not include its public key");
  }
  const idLength = (authData[53]! << 8) | authData[54]!;
  const cose = readCbor(authData, 55 + idLength).value;
  if (!(cose instanceof Map) || cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1) {
    throw new Error("this passkey does not use the P-256 curve");
  }
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) throw new Error("the passkey did not include its public key");
  return spkiToSorobanP256PublicKey(concat(Uint8Array.of(4), x, y));
}

// ---- the browser --------------------------------------------------------------

const buffer = (b: Uint8Array): ArrayBuffer => new Uint8Array(b).buffer;

/** `plain` is for the reader: what the browser says itself is about its own parts, such as "the credential manager". */
function rethrow(e: unknown, plain: string): never {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") throw new PasskeyCancelled("The passkey request was cancelled or ran out of time.");
  throw new Error(plain, { cause: e });
}

export function browserPasskeys(
  random: (n: number) => Uint8Array,
  host: { credentials?: CredentialsContainer; hostname?: string; publicKeyCredential?: typeof PublicKeyCredential } = {
    credentials: typeof navigator === "undefined" ? undefined : navigator.credentials,
    hostname: typeof location === "undefined" ? undefined : location.hostname,
    publicKeyCredential: typeof PublicKeyCredential === "undefined" ? undefined : PublicKeyCredential,
  },
): PasskeyProvider {
  const rpId = () => {
    if (!host.hostname) throw new Error("passkeys need a web page");
    return host.hostname;
  };
  return {
    async available() {
      if (!host.credentials || !host.publicKeyCredential || !host.hostname) return false;
      // Platform authenticators and phones used over Bluetooth both work, so presence of the API is enough.
      return true;
    },
    async create(label) {
      let credential: PublicKeyCredential | null;
      try {
        credential = await host.credentials!.create({
          publicKey: {
            rp: { id: rpId(), name: "Rob This Vault" },
            user: { id: buffer(random(16)), name: label, displayName: label },
            challenge: buffer(random(32)),
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
            attestation: "none",
            timeout: 300_000,
          },
        }) as PublicKeyCredential | null;
      } catch (e) {
        rethrow(e, "This device could not make a passkey.");
      }
      if (!credential) throw new PasskeyCancelled("No passkey was created.");
      const response = credential.response as AuthenticatorAttestationResponse;
      const spki = response.getPublicKey?.();
      const publicKey = spki
        ? spkiToSorobanP256PublicKey(new Uint8Array(spki))
        : publicKeyFromAttestation(new Uint8Array(response.attestationObject));
      return { credentialId: new Uint8Array(credential.rawId), publicKey };
    },
    signer(passkey) {
      return {
        kind: "webauthn",
        publicKey: passkey.publicKey,
        async sign(digest) {
          let credential: PublicKeyCredential | null;
          try {
            credential = await host.credentials!.get({
              publicKey: {
                rpId: rpId(),
                challenge: buffer(digest),
                allowCredentials: [{ type: "public-key", id: buffer(passkey.credentialId) }],
                userVerification: "required",
                timeout: 300_000,
              },
            }) as PublicKeyCredential | null;
          } catch (e) {
            rethrow(e, "This device could not use its passkey.");
          }
          if (!credential) throw new PasskeyCancelled("The passkey request was cancelled or ran out of time.");
          const r = credential.response as AuthenticatorAssertionResponse;
          return webAuthnSigData({
            authenticatorData: new Uint8Array(r.authenticatorData),
            clientDataJSON: new Uint8Array(r.clientDataJSON),
            signature: new Uint8Array(r.signature),
          });
        },
      };
    },
  };
}
