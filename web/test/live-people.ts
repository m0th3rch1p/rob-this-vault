// People with a browser profile of their own, for the tests that run on a real page and the test network.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright-core";
import push from "../push.json";
import { isNoise, launchBrowser, passkeys } from "./browser";

export const site = process.argv[2] ?? "https://rob-this-vault.blackcat.co.ke";
export const shots = fileURLToPath(new URL("../.shots/live/", import.meta.url));
/**
 * SERVICE=http://localhost:8787: the pages talk to an alert service that runs here (`npx wrangler dev` in push/) instead of the deployed one.
 * COOKIE=name=value: for a page that is not open to everybody yet.
 */
export async function useService(context: BrowserContext, instead = process.env.SERVICE): Promise<void> {
  const [name, value] = process.env.COOKIE?.split("=") ?? [];
  if (name && value) await context.addCookies([{ name, value, url: site }]);
  if (!instead) return;
  await context.route(`${push.ORBIT_PUSH_URL}/**`, async (route) => {
    try {
      await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(push.ORBIT_PUSH_URL, instead) }) });
    } catch {
      // Not running, or the browser was closed meanwhile.
      await route.abort().catch(() => {});
    }
  });
}

export async function people(prefix: string) {
  await mkdir(shots, { recursive: true });
  const browser = await launchBrowser();
  const began = Date.now();
  const problems: string[] = [];
  return {
    /** What the pages complained about. */
    problems,
    say: (text: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`),
    shot: (page: Page, name: string) => page.screenshot({ path: `${shots}${prefix}-${name}.png` }),
    close: () => browser.close(),
    /** What everybody's screen showed when it went wrong. */
    async failed() {
      for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${shots}${prefix}-failed-${i}.png` });
    },
    /** `passkey`: Chrome's virtual authenticator answers every prompt. */
    async person(name: string, path: string, passkey = false, device: BrowserContextOptions = {}): Promise<Page> {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"], ...device });
      await useService(context);
      const page = await context.newPage();
      page.setDefaultTimeout(150_000);
      page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(`${name}: ${m.text().slice(0, 200)} ${m.location().url.slice(0, 120)}`));
      if (passkey && passkeys) {
        const devtools = await context.newCDPSession(page);
        await devtools.send("WebAuthn.enable");
        await devtools.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
        });
      }
      await page.goto(`${site}/${path}`);
      return page;
    },
  };
}
