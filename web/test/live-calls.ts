/**
 * Does the call for help of a wallet that is no vault of ours reach its helper with the page closed? Real Chrome, the real
 * alert service, the browser vendor's real push servers, and an ordinary account that pays on testnet. About two minutes.
 *
 *   npm run build && npm run test:calls -w web
 *   PUSH_PAGE=https://rob-this-vault.pages.dev npm run test:calls -w web      with the page that is online
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { TESTNET, concat, decodeStrKey, mapLink, networkId, randomBytes, toBase64, toBase64Url } from "../../sdk/src/index";
import { ed25519Sign } from "../../sdk/src/ed25519";
import { alarmNumber, fromAccount } from "../../sdk/src/hidden-alarm";
import { feeKeyFromSeed, unsignedEnvelope } from "../../sdk/src/tx";
import { XdrWriter } from "../../sdk/src/xdr";
import { launchOptions } from "./browser";
import { shown, until } from "./live-alerts";
import { useService } from "./live-people";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

const port = Number(process.env.PORT ?? 8791);
const at = process.env.PUSH_PAGE ?? `http://localhost:${port}`;
const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);
const ask = async (path: string, init?: RequestInit) => (await fetch(`${TESTNET.horizonUrl}${path}`, init)).json() as Promise<Record<string, any>>;

const owner = await feeKeyFromSeed(randomBytes(32));
await fetch(`https://friendbot.stellar.org/?addr=${owner.address}`);
let sequence = BigInt((await ask(`/accounts/${owner.address}`)).sequence);
const alarmKey = randomBytes(32);
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
say(`an ordinary account: ${TESTNET.explorer}/account/${owner.address}`);

/** 85 XLM to an address that is new. The number in the sender's address is random, or it calls for help. */
async function pay(alarm: boolean): Promise<string> {
  sequence += 1n;
  const to = (await feeKeyFromSeed(randomBytes(32))).address;
  const plain = unsignedEnvelope({ source: owner.address, sequence, fee: 100, validUntil: Math.floor(Date.now() / 1000) + 120, operation: { type: "batch", steps: [{ op: { type: "create", address: to, xlm: 850_000_000n } }] } });
  const number = alarm ? alarmNumber(alarmKey, TESTNET.passphrase, fromAccount(owner.address, sequence), PLACE) : new DataView(randomBytes(8).buffer).getBigInt64(0);
  const body = concat(new XdrWriter().u32(0x100).u64(number).bytes(), plain.slice(8, -4));
  const hash = new Uint8Array(createHash("sha256").update(concat(networkId(TESTNET.passphrase), Uint8Array.of(0, 0, 0, 2), body)).digest());
  const signed = new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(owner.address).payload.slice(28)).varOpaque(await ed25519Sign(hash, owner.seed)).bytes();
  const answer = await ask("/transactions", { method: "POST", body: new URLSearchParams({ tx: toBase64(signed) }) });
  assert.equal(answer.successful, true, JSON.stringify(answer.extras ?? answer));
  return answer.hash;
}

const server = process.env.PUSH_PAGE ? null : await serve({ port }) as import("node:http").Server;
const profile = mkdtempSync(join(tmpdir(), "orbit-calls-"));
// Playwright turns off the connection that push messages arrive on.
const context = await chromium.launchPersistentContext(profile, { ...launchOptions(), headless: process.env.HEADED !== "1", ignoreDefaultArgs: ["--disable-background-networking"] });
try {
  await context.grantPermissions(["notifications"], { origin: at });
  await useService(context);
  const open = async () => {
    const page = await context.newPage();
    await page.goto(`${at}/#watch/${owner.address}/${toBase64Url(alarmKey)}`);
    return page;
  };
  const page = await open();
  await page.getByRole("heading", { level: 1, name: "No call for help." }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Notify me when it calls for help" }).click();
  await page.getByText("Alerts are on, even when this page is closed.").waitFor({ timeout: 30_000 });
  await until(context, at, "Alerts are on", 30);
  await page.close();
  say("first message arrived, and the helper's page is closed");

  say(`85 XLM with the everyday PIN: ${TESTNET.explorer}/tx/${await pay(false)}`);
  await new Promise((done) => setTimeout(done, 45_000));
  assert.deepEqual((await shown(context, at)).map((n) => n.title), ["Alerts are on"], "an ordinary payment is no news");
  const hash = await pay(true);
  const from = Date.now();
  say(`85 XLM with the alarm PIN: ${TESTNET.explorer}/tx/${hash}`);
  const alert = await until(context, at, "A payment calls for help", 90);
  say(`alert after ${((Date.now() - from) / 1000).toFixed(0)} s with the page closed: ${alert.title}. ${alert.body}`);

  const again = await open();
  await again.getByRole("heading", { level: 1, name: "A payment calls for help." }).waitFor({ timeout: 30_000 });
  assert.equal(await again.getByRole("link", { name: "the payment that called" }).getAttribute("href"), `${TESTNET.explorer}/tx/${hash}`);
  const place = await again.locator(".spotted a").getAttribute("href");
  assert.equal(place, mapLink({ ...PLACE, within: 100 }));
  say(`her page says where the phone was: ${place}`);
  await again.getByRole("button", { name: "Stop alerts" }).click();
  await again.getByRole("button", { name: "Notify me when it calls for help" }).waitFor();
} catch (e) {
  for (const page of context.pages()) say(`the screen said: ${(await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 900)}`);
  throw e;
} finally {
  await context.close();
  server?.close();
  rmSync(profile, { recursive: true, force: true });
}
