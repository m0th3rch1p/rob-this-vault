/** Synthetic assertions: the same bytes a platform authenticator would produce. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, boundPayload, buildAndSignSorobanAuth, signaturePayload, softwareSigner } from "../src/auth";
import { concat, encodeStrKey, toBase64Url, toHex, utf8 } from "../src/bytes";
import { P256_HALF_N, P256_SPKI_HEADER, p256PublicKey, p256Verify } from "../src/p256";
import { TESTNET } from "../src/network";
import { PasskeyCancelled, browserPasskeys, publicKeyFromAttestation } from "../src/webauthn";
import { decodeScVal, encodeInvocation, sc, toNative } from "../src/xdr";

const scalar = new Uint8Array(32).fill(7);
const publicKey = p256PublicKey(scalar);
const random = (n: number) => new Uint8Array(n).fill(1);

function authenticator(captured: { options?: PublicKeyCredentialRequestOptions } = {}) {
  return {
    async create() {
      return {
        rawId: Uint8Array.of(9, 9).buffer,
        response: { getPublicKey: () => concat(P256_SPKI_HEADER, publicKey).buffer },
      };
    },
    async get(request: CredentialRequestOptions) {
      captured.options = request.publicKey!;
      const challenge = new Uint8Array(request.publicKey!.challenge as ArrayBuffer);
      const clientDataJSON = utf8(JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(challenge), origin: "https://vault.test" }));
      const authenticatorData = concat(sha256(utf8("vault.test")), Uint8Array.of(0x05, 0, 0, 0, 1));
      const signed = concat(authenticatorData, sha256(clientDataJSON));
      // High S on purpose: the client must normalise it.
      const sig = p256.Signature.fromBytes(p256.sign(signed, scalar, { prehash: true, format: "compact", lowS: true }), "compact");
      const high = new p256.Signature(sig.r, p256.Point.CURVE().n - sig.s);
      return { response: { clientDataJSON: clientDataJSON.buffer, authenticatorData: authenticatorData.buffer, signature: high.toBytes("der").buffer } };
    },
  } as unknown as CredentialsContainer;
}

test("a passkey signs the digest and the sig data verifies", async () => {
  const captured: { options?: PublicKeyCredentialRequestOptions } = {};
  const passkeys = browserPasskeys(random, { credentials: authenticator(captured), hostname: "vault.test", publicKeyCredential: {} as typeof PublicKeyCredential });
  const passkey = await passkeys.create("vault owner");
  assert.equal(toHex(passkey.publicKey), toHex(publicKey));

  const vault = encodeStrKey("contract", new Uint8Array(32).fill(5));
  const verifiers = { p256: encodeStrKey("contract", new Uint8Array(32).fill(2)), webauthn: encodeStrKey("contract", new Uint8Array(32).fill(3)) };
  const invocation = encodeInvocation({ contract: vault, fn: "veto_recovery", args: [] });
  const signed = await buildAndSignSorobanAuth({
    passphrase: TESTNET.passphrase,
    entry: { credentials: { version: 1, address: vault, nonce: 1n, signatureExpirationLedger: 0, signature: sc.void() }, invocation },
    signers: [passkeys.signer(passkey), softwareSigner(new Uint8Array(32).fill(8))],
    verifiers, contextRuleIds: [4], epoch: new Uint8Array(32).fill(6), expirationLedger: 99,
  });
  assert.equal(captured.options!.userVerification, "required");
  assert.equal(captured.options!.rpId, "vault.test");
  const digest = authDigest(vault, boundPayload(new Uint8Array(32).fill(6), signaturePayload(TESTNET.passphrase, signed.credentials!, invocation)), [4]);
  assert.equal(toHex(new Uint8Array(captured.options!.challenge as ArrayBuffer)), toHex(digest));

  const native = toNative(signed.credentials!.signature) as { signers: Record<string, Uint8Array> };
  const entries = Object.entries(native.signers);
  assert.equal(entries.length, 2);
  const passkeyEntry = entries.find(([k]) => k.includes(verifiers.webauthn))!;
  const data = toNative(decodeScVal(passkeyEntry[1])) as { authenticator_data: Uint8Array; client_data: Uint8Array; signature: Uint8Array };
  assert.ok(BigInt(`0x${toHex(data.signature.slice(32))}`) <= P256_HALF_N, "low S");
  assert.ok(p256Verify(publicKey, concat(data.authenticator_data, sha256(data.client_data)), data.signature));
  assert.equal(JSON.parse(String.fromCharCode(...data.client_data)).challenge, toBase64Url(digest));
  assert.ok(!toBase64Url(digest).includes("="));
});

test("dismissing the prompt is reported as cancelled", async () => {
  const credentials = { get: async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); } } as unknown as CredentialsContainer;
  const passkeys = browserPasskeys(random, { credentials, hostname: "vault.test", publicKeyCredential: {} as typeof PublicKeyCredential });
  await assert.rejects(passkeys.signer({ credentialId: Uint8Array.of(1), publicKey }).sign(new Uint8Array(32)), PasskeyCancelled);
});

test("a device that cannot make a passkey says so in plain words", async () => {
  // Brave on a phone without Google's services.
  const credentials = { create: async () => { throw Object.assign(new Error("An unknown error occurred while talking to the credential manager."), { name: "NotReadableError" }); } } as unknown as CredentialsContainer;
  const passkeys = browserPasskeys(random, { credentials, hostname: "vault.test", publicKeyCredential: {} as typeof PublicKeyCredential });
  await assert.rejects(passkeys.create("owner"), { message: "This device could not make a passkey." });
});

test("public key from the attestation object when getPublicKey is missing", () => {
  const bstr = (b: Uint8Array) => concat(b.length < 24 ? Uint8Array.of(0x40 + b.length) : Uint8Array.of(0x58, b.length), b);
  const tstr = (s: string) => concat(Uint8Array.of(0x60 + s.length), utf8(s));
  const cose = concat(Uint8Array.of(0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21), bstr(publicKey.slice(1, 33)), Uint8Array.of(0x22), bstr(publicKey.slice(33)));
  const authData = concat(new Uint8Array(32), Uint8Array.of(0x45, 0, 0, 0, 0), new Uint8Array(16), Uint8Array.of(0, 2, 9, 9), cose);
  const attestation = concat(Uint8Array.of(0xa3), tstr("fmt"), tstr("none"), tstr("attStmt"), Uint8Array.of(0xa0), tstr("authData"), bstr(authData));
  assert.equal(toHex(publicKeyFromAttestation(attestation)), toHex(publicKey));
});
