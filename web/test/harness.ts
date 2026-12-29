// Shared by the browser tests and the screenshot script. Every browser started here must be closed by its caller.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import type { AddressInfo } from "node:net";
import { launchOptions } from "./browser";
// @ts-expect-error plain JS modules
import { buildWeb } from "../build.mjs";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

let starts = 0;

export async function start(options: { evidenceRoot?: string; push?: { url: string; key: string; bot?: string } } = {}) {
  // A folder for each start, so that test files can run side by side.
  const own = fileURLToPath(new URL(`../dist-scripted/${process.pid}-${starts++}`, import.meta.url));
  const { outdir } = await buildWeb({ scripted: true, outdir: options.evidenceRoot ? join(options.evidenceRoot, "dist") : own, evidenceRoot: options.evidenceRoot, push: options.push });
  const server = await serve({ dir: outdir, port: 0 });
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  let browser: Browser;
  try {
    browser = await chromium.launch(launchOptions());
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
      await rm(own, { recursive: true, force: true });
    },
  };
}

export const FAST = "?stepMs=40&actionMs=60&ledgerMs=600000";

export async function ready(page: Page, url: string, query = FAST) {
  await page.goto(url + query);
  await page.getByRole("button", { name: "Create the vault with a passkey" }).click();
  await page.getByRole("button", { name: "Hand the phone to the thief" }).click();
}
