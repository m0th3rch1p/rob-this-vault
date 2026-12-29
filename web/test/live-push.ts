/**
 * Does an alert arrive with the page closed? Real Chrome, the real alert service, the browser
 * vendor's real push servers, and a real theft on testnet. Takes about two minutes.
 *
 *   ORBIT_PUSH_URL=… ORBIT_PUSH_KEY=… npm run build && npm run test:push -w web
 *   ALARM=1 npm run test:push -w web        the owner is forced to pay and types the alarm PIN
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { createForced, createRobberyEngine, memoryStorage } from "../../sdk/src/index";
import { launchOptions } from "./browser";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

const port = Number(process.env.PORT ?? 8791);
const at = process.env.PUSH_PAGE ?? `http://localhost:${port}`;
const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);

/** What the browser is showing, asked from a page of the site that is not the watch page. */
async function shown(context: BrowserContext): Promise<Array<{ title: string; body: string }>> {
  const page = await context.newPage();
  try {
    await page.goto(`${at}/favicon.svg`);
    return await page.evaluate(async () => {
      const worker = await navigator.serviceWorker.getRegistration("/");
      return ((await worker?.getNotifications()) ?? []).map((n) => ({ title: n.title, body: n.body }));
    });
  } finally {
    await page.close();
  }
}

async function until(context: BrowserContext, title: string, seconds: number) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 2_000))) {
    const found = (await shown(context)).find((n) => n.title === title);
    if (found) return found;
  }
  throw new Error(`"${title}" did not arrive in ${seconds} seconds; showing ${JSON.stringify(await shown(context))}`);
}

const forced = process.env.ALARM ? createForced({ storage: memoryStorage() }) : null;
const engine = forced?.engine ?? createRobberyEngine({ storage: memoryStorage() });
const created = await (forced ? forced.create("browser-key", { pin: "2580", alarm: "7319" }) : engine.create("browser-key"));
assert.equal(created.status, "accepted", JSON.stringify(created));
const vault = engine.getState().vault!.address;
say(`vault ${vault}`);

const server = process.env.PUSH_PAGE ? null : await serve({ port }) as import("node:http").Server;
const profile = mkdtempSync(join(tmpdir(), "orbit-push-"));
const context = await chromium.launchPersistentContext(profile, {
  ...launchOptions(), headless: process.env.HEADED !== "1",
  // Playwright turns off the connection that push messages arrive on.
  ignoreDefaultArgs: ["--disable-background-networking"],
});
try {
  await context.grantPermissions(["notifications"], { origin: at });
  const watch = await context.newPage();
  await watch.goto(`${at}/#watch/${vault}`);
  await watch.getByRole("button", { name: "Notify me when something changes" }).click();
  await watch.getByText("Alerts are on, even when this page is closed.").waitFor({ timeout: 30_000 });
  await until(context, "Alerts are on", 30);
  say("first message arrived");
  await watch.close();
  say("watch page closed");
  // IDLE=120: the thief comes later, when both the browser and the service have gone quiet.
  await new Promise((r) => setTimeout(r, Number(process.env.IDLE ?? 0) * 1000));

  const theft = await (forced ? forced.pay(8500, "7319") : engine.attempt("queue-drain"));
  assert.equal(theft.status, forced ? "done" : "accepted", JSON.stringify(theft));
  const from = Date.now();
  say(forced ? "the owner was made to send $85, and typed the alarm PIN" : "thief queued the $85");
  const alert = await until(context, forced ? "The alarm PIN was used" : "Money is leaving the vault", 90);
  assert.match(alert.body, forced ? /^Someone may be forcing the owner to pay\. Do not call/ : /^\$85 is waiting\. It leaves in (9|10) minutes unless someone freezes the vault\.$/);
  say(`alert after ${((Date.now() - from) / 1000).toFixed(0)} s with the page closed: ${alert.title}. ${alert.body}`);
} finally {
  await context.close();
  server?.close();
  rmSync(profile, { recursive: true, force: true });
}
