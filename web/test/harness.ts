// Shared by the browser tests and the screenshot script. Every browser started here must be closed by its caller.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { AddressInfo } from "node:net";
// @ts-expect-error plain JS modules
import { buildWeb } from "../build.mjs";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

export async function start(options: { evidenceRoot?: string; push?: { url: string; key: string } } = {}) {
  const custom = options.evidenceRoot ? join(options.evidenceRoot, "dist") : undefined;
  const { outdir } = await buildWeb({ scripted: true, outdir: custom, evidenceRoot: options.evidenceRoot, push: options.push });
  const server = await serve({ dir: outdir, port: 0 });
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const system = process.env.CHROME ?? "/usr/bin/google-chrome";
  let browser: Browser;
  try {
    browser = await chromium.launch(process.env.CHROME || existsSync(system) ? { executablePath: system } : {});
  } catch (error) {
    // Without this the listening server keeps the test run alive for ever.
    server.close();
    throw error;
  }
  return {
    browser,
    url,
    async stop() {
      await browser.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

export const FAST = "?stepMs=40&actionMs=60&ledgerMs=600000";

export async function ready(page: Page, url: string, query = FAST) {
  await page.goto(url + query);
  await page.getByRole("button", { name: "Create the vault with a passkey" }).click();
  await page.getByRole("button", { name: "Hand the phone to the thief" }).click();
}
