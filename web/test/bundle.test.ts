// The shipped page must never contain, or be able to show, the scripted engine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain JS module
import { buildWeb, readEvidence, readPush } from "../build.mjs";
import { RECORDS } from "../../scripts/checks";
import { PANIC_CODE, SENTINEL } from "./scripted-engine";

const web = fileURLToPath(new URL("..", import.meta.url));
const read = async (dir: string) =>
  (await Promise.all((await readdir(dir)).filter((f) => /\.(js|css|html)$/.test(f)).map((f) => readFile(join(dir, f), "utf8")))).join("\n");

test("the production build has no scripted engine and stays small", async () => {
  const out = await mkdtemp(join(web, ".meta-build-"));
  try {
    const { metafile, gzip, proof, phone } = await buildWeb({ outdir: out });
    const inputs = Object.keys(metafile.inputs);
    assert.deepEqual(inputs.filter((path) => /(^|\/)test\//.test(path) && !path.includes("node_modules")), []);
    assert.ok(inputs.some((path) => path.endsWith("sdk/src/engine.ts")), "the real engine is bundled");
    const text = await read(out);
    for (const marker of [SENTINEL, PANIC_CODE, "scripted", "example.invalid"]) assert.ok(!text.includes(marker), `found ${marker}`);
    assert.ok(gzip < 150 * 1024, `${gzip} bytes of gzipped JavaScript`);
    assert.ok(proof < 75 * 1024, `${proof} more for whoever opens the page "Check it yourself"`);
    assert.ok(phone < 40 * 1024, `${phone} more for whoever uses a wallet app on a phone`);
    // That page gets every record there is, as it is in the repository.
    const there = await Promise.all(Object.entries(RECORDS).map(async ([name, file]) => [name, await readFile(join(web, "..", file), "utf8").catch(() => null)] as const));
    assert.deepEqual(JSON.parse(await readFile(join(out, "records.json"), "utf8")), Object.fromEntries(there.flatMap(([name, text]) => (text ? [[name, JSON.parse(text)]] : []))));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("the scripted build says so on the page", async () => {
  const out = await mkdtemp(join(web, ".meta-build-"));
  try {
    await buildWeb({ scripted: true, outdir: out });
    assert.ok((await read(out)).includes(SENTINEL));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("nothing is loaded from another origin, and the policy limits connections", async () => {
  const headers = await readFile(join(web, "public/_headers"), "utf8");
  assert.match(headers, /default-src 'none'/);
  assert.doesNotMatch(headers, /unsafe-(inline|eval)/);
  // A map, which a helper can ask for.
  assert.deepEqual(headers.match(/(?<=[ ;](frame|child)-src )[^;]+/g), ["https://www.openstreetmap.org"]);
  const hosts = headers.match(/connect-src ([^;]+)/)![1]!.split(" ").filter((h) => h !== "'self'");
  assert.deepEqual(hosts.sort(), ["https://channels.openzeppelin.com", "https://friendbot.stellar.org", "https://horizon-testnet.stellar.org", "https://horizon.stellar.org", "https://mainnet.sorobanrpc.com", "https://rob-this-vault-push.binasta.workers.dev", "https://rpc.lightsail.network", "https://soroban-rpc.testnet.stellar.gateway.fm", "https://soroban-testnet.stellar.org", "wss://relay.walletconnect.org"]);
  const html = await readFile(join(web, "public/index.html"), "utf8");
  assert.doesNotMatch(html, /(src|href)="https?:/);
});

test("evidence links come from the published deployment file, and only from it", async () => {
  const root = await mkdtemp(join(web, ".meta-build-"));
  try {
    await writeFile(join(root, "package.json"), "{}");
    assert.deepEqual(await readEvidence(root), { code: null, production: null, links: [], highlights: [], latch: null, spot: null, alarm: null, open: null, census: null, ordinary: null, robberies: null });
    const id = (c: string) => `C${c.repeat(55)}`;
    await writeFile(join(root, "testnet-deployment.json"), JSON.stringify({
      contracts: { "passkey verifier": { id: id("A") }, "the latch": { id: id("E") } },
      vaults: { demo: id("B"), production: id("D") },
      anyWallet: { wallets: [{ program: "aa" }, { program: "cc" }] },
      ordinary: { pin: "e".repeat(64), alarm: "f".repeat(64) },
      steps: [{ step: "Thief takes $85", ok: true, tx: "a".repeat(64) }, { step: "Recovery finishes", ok: false, tx: "b".repeat(64) }, { step: "Victim enters the panic code", ok: true }],
    }));
    assert.equal((await readEvidence(root)).latch, null, "without the count there is nothing to say about it");
    assert.equal((await readEvidence(root)).ordinary, `https://stellar.expert/explorer/testnet/tx/${"f".repeat(64)}`, "the one that calls for help");
    await writeFile(join(root, "mainnet-census.json"), JSON.stringify({ closed: "2026-12-30T11:49:07Z", wallets: 10, asleep: 6, notRead: 1, oneKey: 8, makers: [{ mostCommon: { aa: 5, bb: 2 } }, { mostCommon: { cc: 1 } }] }));
    await writeFile(join(root, "mainnet-copies.json"), JSON.stringify({ date: "2026-12-29", wallets: 7, oneKeyCanEmpty: 6, robbedWithoutAndHeldWithTheLatch: 5 }));
    await writeFile(join(root, "mainnet-robbery.json"), JSON.stringify({ left: { open: "500000" }, contracts: { open: id("F") }, vault: { steps: [{ step: "The freeze, signed beforehand, is sent", tx: "c".repeat(64) }] } }));
    const onMain = await readEvidence(root);
    assert.deepEqual(onMain.open, { url: `https://stellar.expert/explorer/public/contract/${id("F")}`, coins: 0.05 });
    assert.deepEqual(onMain.highlights.map((h: { stamp: string; url: string }) => [h.stamp, h.url]), [["Frozen", `https://stellar.expert/explorer/public/tx/${"c".repeat(64)}`]], "the main network's own steps, and only those that are there");
    await rm(join(root, "mainnet-robbery.json"));
    const { production, links, highlights, latch, census } = await readEvidence(root);
    assert.deepEqual([latch.url.endsWith(id("E")), latch.date, latch.wallets, latch.oneKey, latch.held], [true, "2026-12-29", 7, 6, 5]);
    assert.deepEqual(census, { date: "2026-12-30T11:49:07Z", wallets: 10, asleep: 6, readable: 9, oneKey: 8, alarm: 6 }, "with the programs that the alarm was tried in");
    assert.ok(production.endsWith(id("D")));
    assert.deepEqual(links.map((l: { label: string }) => l.label), ["A vault like yours, with demo delays", "A vault with real delays: 24 and 48 hours", "Passkey verifier contract"]);
    assert.deepEqual(highlights.map((h: { stamp: string }) => h.stamp), ["Refused"], "only steps that passed and have a transaction");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("closed-page alerts are built in only when both settings are there and allowed", async () => {
  const url = "https://rob-this-vault-push.binasta.workers.dev";
  const key = `B${"A".repeat(86)}`;
  assert.equal(await readPush({}), null);
  assert.deepEqual(await readPush({ ORBIT_PUSH_URL: `${url}/`, ORBIT_PUSH_KEY: key }), { url, key });
  assert.deepEqual(await readPush({ ORBIT_PUSH_URL: url, ORBIT_PUSH_KEY: key, ORBIT_TELEGRAM_BOT: "SomeVaultBot" }), { url, key, bot: "SomeVaultBot" });
  await assert.rejects(readPush({ ORBIT_PUSH_URL: url, ORBIT_PUSH_KEY: key, ORBIT_TELEGRAM_BOT: "someone" }), /username of a bot/);
  await assert.rejects(readPush({ ORBIT_PUSH_URL: url }), /go together/);
  await assert.rejects(readPush({ ORBIT_PUSH_KEY: key }), /go together/);
  await assert.rejects(readPush({ ORBIT_PUSH_URL: url, ORBIT_PUSH_KEY: "nope" }), /public key/);
  await assert.rejects(readPush({ ORBIT_PUSH_URL: "https://elsewhere.example", ORBIT_PUSH_KEY: key }), /connect-src/);
});
