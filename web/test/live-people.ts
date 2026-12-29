// People with a browser profile of their own, for the tests that run on a real page and the test network.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright-core";
import { launchOptions } from "./browser";

export const site = process.argv[2] ?? "https://maweng-orbit.binasta.workers.dev";
export const shots = fileURLToPath(new URL("../.shots/live/", import.meta.url));

export async function people(prefix: string) {
  await mkdir(shots, { recursive: true });
  const browser = await chromium.launch(launchOptions());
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
    async person(name: string, path: string, passkey = false): Promise<Page> {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"] });
      const page = await context.newPage();
      page.setDefaultTimeout(150_000);
      page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && problems.push(`${name}: ${m.text().slice(0, 200)}`));
      if (passkey) {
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
