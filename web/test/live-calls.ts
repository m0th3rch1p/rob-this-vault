/**
 * Does the call for help of a wallet that is no vault of ours reach its helper with the page closed? Real Chrome, the real
 * alert service, the browser vendor's real push servers, and an ordinary account that pays on testnet. About two minutes.
 *
 *   npm run build && npm run test:calls -w web
 *   SMART=1 npm run test:calls -w web      with a smart wallet
 *   LATCH=1 npm run test:calls -w web      with savings that an ordinary account opens, where the payment has to wait
 *   PUSH_PAGE=https://rob-this-vault.blackcat.co.ke npm run test:calls -w web      with the page that is online
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import {
  LEDGERS_PER_DAY, TESTNET, TESTNET_NATIVE_CONTRACT, TestnetChain, concat, decodeStrKey, mapLink, networkId, p256RandomScalar, randomBytes, sc, softwareSigner, toBase64, toBase64Url, tokenCalls, type Outcome,
} from "../../sdk/src/index";
import { ed25519Sign } from "../../sdk/src/ed25519";
import { alarmNumber, fromAccount, type ToSign } from "../../sdk/src/hidden-alarm";
import { softwareAccount } from "../../sdk/src/account-key";
import { createWallet, latchCodeSigner, latchOn, latchPolicy } from "../../sdk/src/latch";
import { DEMO_PROGRAM } from "../../sdk/src/latch-demo";
import { WALLET_PROGRAMS, walletCall } from "../../sdk/src/oz-account";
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

const alarmKey = randomBytes(32);
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
interface Payer { address: string; what: string; /** 85 XLM or dollars. Its number is random, or it calls for help. */ pay(alarm: boolean): Promise<string>; /** As the wallet pays by itself, where nobody types a PIN. */ payWithoutPin?(): Promise<string> }

/** The number stands in the sender's own address. */
async function ordinaryAccount(): Promise<Payer> {
  const owner = await feeKeyFromSeed(randomBytes(32));
  await fetch(`https://friendbot.stellar.org/?addr=${owner.address}`);
  let sequence = BigInt((await ask(`/accounts/${owner.address}`)).sequence);
  const pay = async (pin: "usual" | "alarm" | null): Promise<string> => {
    sequence += 1n;
    const to = (await feeKeyFromSeed(randomBytes(32))).address;
    const plain = unsignedEnvelope({ source: owner.address, sequence, fee: 100, validUntil: Math.floor(Date.now() / 1000) + 120, operation: { type: "batch", steps: [{ op: { type: "create", address: to, xlm: 850_000_000n } }] } });
    const number = pin === "alarm" ? alarmNumber(alarmKey, TESTNET.passphrase, fromAccount(owner.address, sequence), PLACE) : new DataView(randomBytes(8).buffer).getBigInt64(0);
    const body = pin ? concat(new XdrWriter().u32(0x100).u64(number).bytes(), plain.slice(8, -4)) : plain.slice(4, -4);
    const hash = new Uint8Array(createHash("sha256").update(concat(networkId(TESTNET.passphrase), Uint8Array.of(0, 0, 0, 2), body)).digest());
    const signed = new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(owner.address).payload.slice(28)).varOpaque(await ed25519Sign(hash, owner.seed)).bytes();
    const answer = await ask("/transactions", { method: "POST", body: new URLSearchParams({ tx: toBase64(signed) }) });
    assert.equal(answer.successful, true, JSON.stringify(answer.extras ?? answer));
    return answer.hash;
  };
  return { address: owner.address, what: "an ordinary account", pay: (alarm) => pay(alarm ? "alarm" : "usual"), payWithoutPin: () => pay(null) };
}

/** The unchanged program of Stellar's Smart Account Kit. The number stands in what the wallet's key signs. */
async function smartWallet(): Promise<Payer> {
  const payer = await feeKeyFromSeed(randomBytes(32));
  const chain = new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: async () => payer });
  await chain.ensureAccount(payer);
  const key = softwareSigner(p256RandomScalar(randomBytes));
  const verifiers = { p256: TESTNET.contracts.p256Verifier, webauthn: TESTNET.contracts.webauthnVerifier };
  const signers = sc.vec([sc.vec([sc.symbol("External"), sc.address(verifiers.p256), sc.bytes(key.publicKey)])]);
  const { address } = await chain.create(payer, randomBytes(32), DEMO_PROGRAM, [signers, { t: "map", v: [] }], "Creating the wallet");
  const xlm = tokenCalls(TESTNET_NATIVE_CONTRACT);
  const sent = (out: Outcome) => {
    assert.ok(out.status === "accepted" && out.proof.kind === "ledger", JSON.stringify(out));
    return out.proof.hash;
  };
  sent(await chain.callAs(payer, xlm.transfer(payer.address, address, 2_000_000_000n)));
  const wallet = { address, library: WALLET_PROGRAMS[DEMO_PROGRAM]!, verifiers };
  return {
    address, what: "a smart wallet",
    pay: async (alarm) => sent(await chain.call({
      ...walletCall(TESTNET.passphrase, wallet, xlm.transfer(address, payer.address, 850_000_000n), [key]),
      ...(alarm && { nonce: (it: ToSign) => alarmNumber(alarmKey, TESTNET.passphrase, it, PLACE) }),
    })),
  };
}

/** What the page "Keep your wallet" makes. Both payments are more than the daily amount, so they are announced and wait. */
async function savings(): Promise<Payer> {
  const [payer, owner, ...friends] = await Promise.all([1, 2, 3, 4].map(() => feeKeyFromSeed(randomBytes(32))));
  const chain = new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: async () => payer! });
  await Promise.all([payer!, owner!].map((one) => chain.ensureAccount(one)));
  const { latch, p256Verifier: p256, webauthnVerifier: webauthn } = TESTNET.contracts;
  const token = TESTNET.dollar.contract;
  const key = softwareAccount(owner!);
  const { wallet } = await createWallet(chain, payer!, randomBytes(32), DEMO_PROGRAM, { library: WALLET_PROGRAMS[DEMO_PROGRAM]!, verifiers: { p256, webauthn } }, key,
    [latchPolicy(latch, { token, daily: 150_000_000n, delayLedgers: LEDGERS_PER_DAY, codes: [latchCodeSigner(alarmKey).publicKey], helpers: friends.map((one) => one.address) })]);
  return {
    address: wallet.address, what: "savings that an ordinary account opens",
    async pay(alarm) {
      const out = await latchOn(chain, latch, wallet).announce(key, tokenCalls(token).transfer(wallet.address, payer!.address, 850_000_000n), alarm ? (it) => alarmNumber(alarmKey, TESTNET.passphrase, it, PLACE) : undefined);
      assert.ok(out.status === "accepted" && out.proof.kind === "ledger", JSON.stringify(out));
      return out.proof.hash;
    },
  };
}

const owner = await (process.env.LATCH === "1" ? savings() : process.env.SMART === "1" ? smartWallet() : ordinaryAccount());
say(`${owner.what}: ${TESTNET.explorer}/${owner.address.startsWith("C") ? "contract" : "account"}/${owner.address}`);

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

  say(`85 with the everyday PIN: ${TESTNET.explorer}/tx/${await owner.pay(false)}`);
  await new Promise((done) => setTimeout(done, 45_000));
  assert.deepEqual((await shown(context, at)).map((n) => n.title), ["Alerts are on"], "an ordinary payment is no news");
  if (owner.payWithoutPin) {
    const tx = await owner.payWithoutPin();
    const since = Date.now();
    say(`85 without a PIN: ${TESTNET.explorer}/tx/${tx}`);
    const alert = await until(context, at, "Used without a PIN", 90);
    say(`alert after ${((Date.now() - since) / 1000).toFixed(0)} s with the page closed: ${alert.title}. ${alert.body}`);
  }
  const hash = await owner.pay(true);
  const from = Date.now();
  say(`85 with the alarm PIN: ${TESTNET.explorer}/tx/${hash}`);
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
