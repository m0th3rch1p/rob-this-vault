// Drives the PRODUCTION build against testnet and writes what happened. Not part of `npm test`: it needs the
// network and a published vault. Usage: node --import tsx test/live.ts <passkey|browser|losing|interrupt>...
import { appendFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
// @ts-expect-error plain JS modules
import { buildWeb } from "../build.mjs";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

const RPC = "https://soroban-testnet.stellar.org";
const out = fileURLToPath(new URL("../.shots/live/", import.meta.url));
await mkdir(out, { recursive: true });
const { outdir } = await buildWeb();
const server = await serve({ dir: outdir, port: 0 });
const url = `http://localhost:${(server.address() as AddressInfo).port}`;
const browser: Browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome" }).catch((error) => {
  server.close();
  throw error;
});

const started = Date.now();
const seconds = (since: number) => Number(((Date.now() - since) / 1000).toFixed(1));

interface Run {
  name: string;
  log: (entry: Record<string, unknown>) => Promise<void>;
  context: BrowserContext;
  page: Page;
  shot: (page: Page, label: string) => Promise<void>;
  watch: (page: Page) => void;
}

async function open(name: string): Promise<Run> {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true });
  const log = async (entry: Record<string, unknown>) => {
    const line = JSON.stringify({ run: name, at: seconds(started), ...entry });
    console.log(line);
    await appendFile(`${out}log.jsonl`, `${line}\n`);
  };
  const watch = (page: Page) => {
    page.setDefaultTimeout(240_000);
    page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && void log({ console: m.type(), text: m.text().slice(0, 300) }));
    page.on("pageerror", (e) => void log({ pageerror: e.message }));
    page.on("response", (r) => r.status() >= 400 && void log({ http: r.status(), url: r.url().split("?")[0] }));
    page.on("requestfailed", (r) => void log({ failed: r.url().split("?")[0], why: r.failure()?.errorText }));
  };
  const page = await context.newPage();
  watch(page);
  let n = 0;
  const shot = async (target: Page, label: string) => {
    const stem = `${out}${name}-${String(++n).padStart(2, "0")}-${label}`;
    const before = target.viewportSize()!;
    await target.setViewportSize({ width: 360, height: 740 });
    await target.screenshot({ path: `${stem}-360.png` });
    await target.setViewportSize({ width: 1440, height: 900 });
    await target.screenshot({ path: `${stem}-1440.png` });
    await target.setViewportSize(before);
  };
  return { name, log, context, page, shot, watch };
}

/** The engine's own record of what the network answered. */
const record = (page: Page) =>
  page.evaluate(() => {
    const r = JSON.parse(localStorage.getItem("orbit.vault.v3") ?? "null");
    return r && { vault: r.vault, done: r.done, attempts: r.attempts, view: r.view };
  });

/** What the chain itself says about a transaction, to check the screen's words against. */
async function onChain(hash: string): Promise<string> {
  const reply = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } }) });
  return ((await reply.json()) as { result?: { status?: string } }).result?.status ?? "UNKNOWN";
}

const text = async (page: Page, selector: string) => ((await page.locator(selector).count()) ? (await page.locator(selector).first().innerText()).replace(/\s+/g, " ").slice(0, 420) : "");

/** Click, photograph the wait, and report the answer. */
async function act(run: Run, action: string, button: () => Promise<void>, options: { shootWait?: boolean; label?: string } = {}) {
  const { page } = run;
  const before = (await record(page))?.attempts.filter((a: any) => a.action === action).length ?? 0;
  const began = Date.now();
  await button();
  if (options.shootWait !== false) {
    await page.waitForTimeout(1200);
    await run.shot(page, `${options.label ?? action}-waiting`);
  }
  await page.waitForFunction(
    ([a, n]) => (JSON.parse(localStorage.getItem("orbit.vault.v3") ?? "{}").attempts ?? []).filter((x: any) => x.action === a).length > (n as number),
    [action, before] as const,
  );
  const took = seconds(began);
  await page.waitForTimeout(900);
  const mine = (await record(page))!.attempts.filter((a: any) => a.action === action);
  const outcome = mine[mine.length - 1].outcome;
  const hash = outcome.proof?.hash as string | undefined;
  await run.log({
    step: options.label ?? action,
    seconds: took,
    status: outcome.status,
    code: outcome.code,
    name: outcome.name,
    reason: outcome.reason,
    detail: outcome.detail,
    proof: outcome.proof?.kind,
    tx: hash ? outcome.proof.url : undefined,
    chain: hash ? await onChain(hash) : undefined,
    sponsoredBy: outcome.sponsoredBy,
    attemptsOfThisAction: mine.length - before,
    screen: (await text(page, "#slip")) || (await text(page, ".problem")) || (await text(page, "main h1")),
  });
  await run.shot(page, `${options.label ?? action}-result`);
  return outcome;
}

async function heading(run: Run, name: string | RegExp, label: string, since: number) {
  await run.page.getByRole("heading", { level: 1, name }).waitFor();
  await run.log({ step: label, seconds: seconds(since), screen: await text(run.page, "main") });
  await run.shot(run.page, label);
}

/** Creation, with a picture at every new setup step so the waiting can be judged. */
async function create(run: Run, how: "passkey" | "browser", reloadAt?: string) {
  const { page } = run;
  await page.goto(url);
  await run.shot(page, "opening");
  const began = Date.now();
  await page.getByRole("button", { name: how === "passkey" ? "Create the vault with a passkey" : "No passkey? Use a browser key" }).click();
  let seen = "";
  let reloaded = false;
  for (;;) {
    const state = await page.evaluate(() => ({
      active: document.querySelector(".progress-list li.active")?.textContent ?? "",
      ready: !!document.querySelector(".handover"),
      failed: document.querySelector(".problem")?.textContent ?? "",
    }));
    if (state.ready) break;
    if (state.failed) {
      await run.log({ step: "setup-problem", seconds: seconds(began), screen: state.failed });
      await run.shot(page, "setup-problem");
      await page.getByRole("button", { name: "Resume setup" }).click();
    }
    if (state.active && state.active !== seen) {
      seen = state.active;
      await run.log({ step: "setup", seconds: seconds(began), screen: seen });
      await run.shot(page, "creating");
      if (reloadAt && !reloaded && seen.includes(reloadAt)) {
        reloaded = true;
        await page.reload();
        await run.shot(page, "reload-mid-creation");
        await run.log({ step: "reload-mid-creation", screen: await text(page, "main") });
        await page.getByRole("button", { name: "Resume setup" }).click();
      }
    }
    await page.waitForTimeout(400);
  }
  const vault = (await record(page))!;
  await run.log({ step: "created", seconds: seconds(began), vault: vault.vault, screen: await text(page, "main") });
  await run.shot(page, "card");
  return vault.vault as string;
}

const click = (page: Page, name: string, exact = true) => () => page.getByRole("button", { name, exact }).first().click();
const choice = (page: Page, id: string, double = false) => async () => {
  const button = page.locator(`[data-action="${id}"]`);
  await (double ? button.dblclick() : button.click());
};
const cardCode = async (page: Page) => (await page.locator(".papercard .code").innerText()).trim().split(/\s+/).join(" ");

async function watcher(run: Run, address: string) {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true });
  const page = await context.newPage();
  run.watch(page);
  const began = Date.now();
  await page.goto(`${url}/#watch/${address}`);
  await page.locator("h1", { hasNotText: "Checking the vault" }).waitFor();
  await run.log({ step: "watch-opened", seconds: seconds(began), screen: await text(page, "main") });
  await run.shot(page, "watch-calm");
  return { context, page };
}

async function finish(run: Run, double = false) {
  const { page } = run;
  const press = (name: string) => async () => {
    const button = page.getByRole("button", { name, exact: true }).first();
    await (double ? button.dblclick() : button.click());
  };
  await act(run, "start-recovery", press("Start recovery"));
  await heading(run, "Your move, thief.", "return", Date.now());
  await act(run, "thief-veto", press("Cancel the recovery"));
  await act(run, "thief-spend-frozen", press("Spend $5"));
  const waiting = Date.now();
  await run.shot(page, "countdown");
  await run.log({ step: "countdown", screen: await text(page, ".countdown") });
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Your move, thief." }).waitFor();
  await run.log({ step: "reload-mid-recovery", screen: await text(page, "main") });
  await run.shot(page, "reload-mid-recovery");
  await page.waitForFunction(() => document.querySelector(".count-time")?.textContent === "Ready");
  await run.log({ step: "recovery-delay-over", seconds: seconds(waiting) });
  await run.shot(page, "ready");
  const finalizing = Date.now();
  await act(run, "finalize-recovery", press("Finish recovery"));
  await heading(run, "The vault is yours again.", "ending", finalizing);
  await act(run, "new-owner-spend", press("Prove the new key works"));
}

const stories: Record<string, () => Promise<void>> = {
  async passkey() {
    const run = await open("passkey");
    const { page } = run;
    const cdp = await run.context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    const whole = Date.now();
    const vault = await create(run, "passkey");
    await run.log({ step: "credentials", count: (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.length });
    const code = await cardCode(page);
    await click(page, "Hand the phone to the thief")();
    await heading(run, "Take what you can.", "thief", Date.now());
    await act(run, "buy-coffee", choice(page, "buy-coffee"));
    await act(run, "drain-now", choice(page, "drain-now"));
    await act(run, "approve-allowance", choice(page, "approve-allowance"));
    await act(run, "swap-guardians", choice(page, "swap-guardians"));
    await act(run, "raise-limit", choice(page, "raise-limit"));
    await act(run, "queue-drain", choice(page, "queue-drain"));
    const sister = await watcher(run, vault);
    await run.shot(sister.page, "watch-alarm");
    await run.log({ step: "watch-alarm", screen: await text(sister.page, "main") });
    const freezing = Date.now();
    await sister.page.getByLabel("Panic code").pressSequentially(code.toLowerCase());
    await sister.page.getByRole("button", { name: "Freeze the vault" }).click();
    await sister.page.waitForTimeout(1200);
    await run.shot(sister.page, "watch-freezing");
    await sister.page.locator("h1", { hasText: "Frozen" }).or(sister.page.locator(".problem")).first().waitFor();
    await run.log({ step: "watch-froze", seconds: seconds(freezing), screen: await text(sister.page, "main") });
    await run.shot(sister.page, "watch-frozen");
    const noticing = Date.now();
    await heading(run, "Nothing can leave.", "main-notices-freeze", noticing);
    await finish(run);
    await run.log({ step: "STORY-TOTAL", seconds: seconds(whole) });
    await run.log({ step: "watch-after-ending", screen: await text(sister.page, "main") });
    await run.shot(sister.page, "watch-after");
    await sister.context.close();
    await run.context.close();
  },

  async browser() {
    const run = await open("browser");
    const { page } = run;
    const whole = Date.now();
    await create(run, "browser");
    await click(page, "Hand the phone to the thief")();
    await heading(run, "Take what you can.", "thief", Date.now());
    await act(run, "drain-now", choice(page, "drain-now", true), { shootWait: false });
    await act(run, "buy-coffee", choice(page, "buy-coffee", true), { shootWait: false });
    await act(run, "queue-drain", choice(page, "queue-drain", true), { shootWait: false });
    await click(page, "Now be the victim. Stop it.")();
    await heading(run, "Stop the theft.", "victim", Date.now());
    await click(page, "Read it from the card")();
    await act(run, "panic-freeze", async () => page.getByRole("button", { name: "Freeze the vault" }).dblclick());
    await heading(run, "Nothing can leave.", "frozen", Date.now());
    await finish(run, true);
    await run.log({ step: "STORY-TOTAL", seconds: seconds(whole) });
    await run.context.close();
  },

  async losing() {
    const run = await open("losing");
    const { page } = run;
    const vault = await create(run, "browser");
    await click(page, "Hand the phone to the thief")();
    const sister = await watcher(run, vault);
    await act(run, "queue-drain", choice(page, "queue-drain"));
    const queued = Date.now();
    await sister.page.locator("h1", { hasText: "Money is leaving." }).waitFor();
    await run.log({ step: "watch-noticed-queue", seconds: seconds(queued), screen: await text(sister.page, "main") });
    await run.shot(sister.page, "watch-alarm");
    await page.getByRole("heading", { level: 1, name: "The delay ran out." }).waitFor({ timeout: 900_000 });
    await run.log({ step: "delay-ran-out", seconds: seconds(queued), screen: await text(page, "main") });
    await run.shot(page, "matured");
    await run.log({ step: "watch-at-maturity", screen: await text(sister.page, "main") });
    await run.shot(sister.page, "watch-matured");
    await act(run, "collect-drain", click(page, "Collect the $85"));
    await heading(run, "The thief won this round.", "lost", Date.now());
    const collected = Date.now();
    await sister.page.locator("h1", { hasText: "Money has left" }).waitFor({ timeout: 60_000 }).catch(() => {});
    await run.log({ step: "watch-after-collect", seconds: seconds(collected), screen: await text(sister.page, "main") });
    await run.shot(sister.page, "watch-taken");
    await sister.context.close();
    await run.context.close();
  },

  async interrupt() {
    const run = await open("interrupt");
    const { page } = run;
    // A virtual authenticator that fails user verification is Chrome's own "dismissed or refused" path.
    const cdp = await run.context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: false, automaticPresenceSimulation: true },
    });
    await page.goto(url);
    const began = Date.now();
    await page.getByRole("button", { name: "Create the vault with a passkey" }).click();
    await page.locator(".problem").waitFor();
    await run.log({ step: "passkey-refused", seconds: seconds(began), screen: await text(page, "main") });
    await run.shot(page, "passkey-refused");
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    await create(run, "browser", "Putting your vault");
    await click(page, "Hand the phone to the thief")();
    await run.context.setOffline(true);
    await page.locator("p.net", { hasText: "You are offline." }).waitFor();
    await run.shot(page, "offline");
    await act(run, "drain-now", choice(page, "drain-now"), { label: "offline-attempt", shootWait: false });
    await run.context.setOffline(false);
    await page.locator("p.net", { hasText: "You are offline." }).waitFor({ state: "detached" });
    await act(run, "drain-now", choice(page, "drain-now"), { label: "back-online" });
    await act(run, "approve-allowance", choice(page, "approve-allowance", true), { label: "double-allowance", shootWait: false });
    await act(run, "swap-guardians", choice(page, "swap-guardians", true), { label: "double-guardians", shootWait: false });
    await act(run, "raise-limit", choice(page, "raise-limit", true), { label: "double-limit", shootWait: false });
    await click(page, "Switch to the victim", false)();
    const right = await cardCode(page);
    const wrong = right.slice(0, -1) + (right.endsWith("2") ? "3" : "2");
    await page.getByLabel("Panic code").fill(wrong);
    await act(run, "panic-freeze", click(page, "Freeze the vault"), { label: "mistyped-code", shootWait: false });
    await page.getByLabel("Panic code").fill(right.slice(0, 11));
    await act(run, "panic-freeze", click(page, "Freeze the vault"), { label: "short-code", shootWait: false });
    await run.context.close();
  },
};

try {
  const wanted = process.argv.slice(2);
  // Stories given together run at the same time, in separate browser contexts of one browser.
  await Promise.all(
    wanted.map((name) =>
      stories[name]!().catch(async (error) => {
        console.log(JSON.stringify({ run: name, at: seconds(started), crashed: String(error).slice(0, 700) }));
        await appendFile(`${out}log.jsonl`, `${JSON.stringify({ run: name, crashed: String(error).slice(0, 700) })}\n`);
        for (const context of browser.contexts()) for (const [i, p] of context.pages().entries()) await p.screenshot({ path: `${out}${name}-crash-${i}.png` }).catch(() => {});
      }),
    ),
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
