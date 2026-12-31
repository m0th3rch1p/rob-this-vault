import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { concat, fromBase64Url, toBase64Url, utf8 } from "../../sdk/src/bytes";
import { deliver, encrypt, loadVapid, vapidAuthorization } from "../src/webpush";
import { decrypt, device, vapidSecret } from "./fake";

// RFC 8291, section 5 and appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  auth: "BTBZMqHH6r4Tts7J_aSIgg", // gitleaks:allow (printed in the RFC)
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function ecdh(publicKey: string, privateKey: string): Promise<CryptoKeyPair> {
  const point = fromBase64Url(publicKey);
  const jwk = { kty: "EC", crv: "P-256", x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)) };
  const curve = { name: "ECDH", namedCurve: "P-256" };
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: privateKey }, curve, false, ["deriveBits"]),
  };
}

test("encryption gives the bytes of the RFC 8291 example", async () => {
  const body = await encrypt(utf8(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth },
    { salt: fromBase64Url(RFC.salt), keys: await ecdh(RFC.asPublic, RFC.asPrivate) });
  assert.equal(toBase64Url(body), RFC.body);
  const receiver = await ecdh(RFC.uaPublic, RFC.uaPrivate);
  assert.equal(await decrypt(body, receiver.privateKey, fromBase64Url(RFC.uaPublic), fromBase64Url(RFC.auth)), RFC.plaintext);
});

test("every message has its own salt and sender key", async () => {
  const { subscription, open } = await device("https://fcm.googleapis.com/x");
  const [a, b] = await Promise.all([encrypt(utf8("same"), subscription), encrypt(utf8("same"), subscription)]);
  assert.notDeepEqual(a.slice(0, 16), b.slice(0, 16));
  assert.notDeepEqual(a.slice(21, 86), b.slice(21, 86));
  assert.equal(await open(a), "same");
});

test("the VAPID token is signed with the published key and names only the push service", async () => {
  const vapid = await loadVapid(await vapidSecret(), "https://example.org");
  const header = await vapidAuthorization(vapid, "https://updates.push.services.mozilla.com/wpush/v2/secret-part", 1_800_000_000_000);
  const [, token, k] = header.match(/^vapid t=([\w.-]+), k=([\w-]+)$/)!;
  assert.equal(k, vapid.publicKey);
  const [head, claims, signature] = token!.split(".") as [string, string, string];
  const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
  assert.deepEqual(read(head), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(read(claims), { aud: "https://updates.push.services.mozilla.com", exp: 1_800_000_000 + 43_200, sub: "https://example.org" });
  const key = await crypto.subtle.importKey("raw", fromBase64Url(k!) as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const signed = concat(utf8(`${head}.${claims}`));
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64Url(signature) as BufferSource, signed as BufferSource));
});

test("a push service's answer decides what happens, and redirects are not followed", async () => {
  const vapid = await loadVapid(await vapidSecret(), "https://example.org");
  const { subscription } = await device("https://fcm.googleapis.com/x");
  const seen: RequestInit[] = [];
  const answer = (status: number) => deliver(async (_url, init) => { seen.push(init); return { status }; }, vapid, subscription, { kind: "frozen" }, 0);
  const results = [];
  for (const status of [201, 200, 404, 410, 413, 301, 400, 403, 429, 500]) results.push(await answer(status));
  assert.deepEqual(results, ["sent", "sent", "gone", "gone", "drop", "retry", "retry", "retry", "retry", "retry"]);
  assert.equal(await deliver(async () => { throw new Error("offline"); }, vapid, subscription, {}, 0), "retry");
  // Google's push service says "gone" of a browser that has only just signed up.
  const later = (shownAt: number) => deliver(async () => ({ status: 410 }), vapid, subscription, {}, 100_000, shownAt);
  assert.deepEqual([await later(100_000), await later(41_000), await later(40_000)], ["retry", "retry", "gone"]);
  assert.equal(seen[0]!.redirect, "manual");
  assert.equal(seen[0]!.method, "POST");
  assert.equal((seen[0]!.headers as Record<string, string>)["Content-Encoding"], "aes128gcm");
});

test("the key script writes the private half to a 0600 file, prints only the public half, and never overwrites", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vapid-"));
  try {
    const script = fileURLToPath(new URL("../scripts/vapid.mjs", import.meta.url));
    const file = join(dir, "key");
    const run = spawnSync(process.execPath, [script, file], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const secret = await readFile(file, "utf8");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal(run.stdout.trim(), (await loadVapid(secret, "https://example.org")).publicKey);
    assert.ok(!(run.stdout + run.stderr).includes(secret));
    assert.notEqual(spawnSync(process.execPath, [script, file]).status, 0);
    assert.equal(await readFile(file, "utf8"), secret);
    assert.notEqual(spawnSync(process.execPath, [script]).status, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
