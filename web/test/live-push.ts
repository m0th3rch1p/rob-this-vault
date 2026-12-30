/**
 * Does an alert arrive with the page closed? Real Chrome, the real alert service, the browser
 * vendor's real push servers, and a real theft on testnet. Takes about two minutes.
 *
 *   ORBIT_PUSH_URL=… ORBIT_PUSH_KEY=… npm run build && npm run test:push -w web
 *   ALARM=hidden npm run test:push -w web   the owner is forced to pay and types the alarm PIN; the watcher has a helper's link
 *   ALARM=public npm run test:push -w web   the same, but nobody guards the vault, so the alarm PIN freezes it at once
 *   SERVICE=http://localhost:8787 …         with an alert service that runs here (live-people.ts). Build the page with its key first:
 *                                           ORBIT_PUSH_KEY=… npm run build
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { createForced, createRobberyEngine, memoryStorage } from "../../sdk/src/index";
import push from "../push.json";
import { keyText } from "../src/helper";
import { launchOptions } from "./browser";
import { useService } from "./live-people";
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

const alarm = process.env.ALARM;
/** The phone's question before a payment. The service answers pages only, so it is asked as one. */
const watched = async (address: string) => {
  const response = await fetch(`${process.env.SERVICE ?? push.ORBIT_PUSH_URL}/guard?vault=${address}`, { headers: { Origin: "http://localhost" }, signal: AbortSignal.timeout(3_000) });
  return (await response.json() as { guarded?: boolean }).guarded === true;
};
const forced = alarm ? createForced({ storage: memoryStorage(), ...(alarm === "hidden" ? { watched } : {}) }) : null;
const engine = forced?.engine ?? createRobberyEngine({ storage: memoryStorage() });
const created = await (forced ? forced.create("browser-key", { pin: "2580", alarm: "7319" }) : engine.create("browser-key"));
assert.equal(created.status, "accepted", JSON.stringify(created));
const vault = engine.getState().vault!.address;
say(`vault ${vault}`);
const seed = alarm === "hidden" ? forced!.alarmSeed()! : null;
const said = alarm === "hidden" ? { title: "The alarm PIN was used", body: /^Someone may be forcing the owner to pay \$85\. Do not call or message their phone\. Only you can see this\. The vault’s page shows where, if their phone knew\. The vault freezes by itself in \d+ minutes, before money can leave\.$/ }
  : alarm ? { title: "The alarm PIN froze the vault", body: /^Someone may be forcing the owner to pay\. Do not call their phone\. The money is safe\.$/ }
    : { title: "Money is leaving the vault", body: /^\$85 is waiting\. It leaves in (9|10) minutes unless someone freezes the vault\.$/ };

const server = process.env.PUSH_PAGE ? null : await serve({ port }) as import("node:http").Server;
const profile = mkdtempSync(join(tmpdir(), "orbit-push-"));
const context = await chromium.launchPersistentContext(profile, {
  ...launchOptions(), headless: process.env.HEADED !== "1",
  // Playwright turns off the connection that push messages arrive on.
  ignoreDefaultArgs: ["--disable-background-networking"],
});
try {
  await context.grantPermissions(["notifications"], { origin: at });
  await useService(context);
  const watch = await context.newPage();
  await watch.goto(`${at}/${seed ? `#watch/${vault}/${keyText(seed)}` : `#watch/${vault}`}`);
  // Her page hands over what the service needs, so from here on the alarm can hide.
  if (seed) for (const end = Date.now() + 60_000; !await watched(vault).catch(() => false); await new Promise((r) => setTimeout(r, 1_000))) assert.ok(Date.now() < end, "nobody guards the vault");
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
  const alert = await until(context, said.title, 90);
  assert.match(alert.body, said.body);
  say(`alert after ${((Date.now() - from) / 1000).toFixed(0)} s with the page closed: ${alert.title}. ${alert.body}`);
} finally {
  await context.close();
  server?.close();
  rmSync(profile, { recursive: true, force: true });
}
