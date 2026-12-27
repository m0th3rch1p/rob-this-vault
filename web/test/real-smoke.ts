// Loads the production build (real engine) and reports errors and requests: node --import tsx test/real-smoke.ts [--create | --watch C...]
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
// @ts-expect-error plain JS modules
import { buildWeb } from "../build.mjs";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

const out = fileURLToPath(new URL("../.shots/", import.meta.url));
const { outdir } = await buildWeb();
const server = await serve({ dir: outdir, port: 0 });
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome" }).catch((error) => {
  server.close();
  throw error;
});
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const seen: string[] = [];
  page.on("console", (m) => seen.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => seen.push(`pageerror: ${e.message}`));
  page.on("request", (r) => !r.url().startsWith("http://localhost") && seen.push(`request: ${new URL(r.url()).origin}`));
  const began = Date.now();
  await page.goto(`http://localhost:${(server.address() as AddressInfo).port}`);
  await page.getByRole("heading", { name: "Rob this vault." }).waitFor();
  console.log(`first view in ${Date.now() - began} ms`);
  await page.screenshot({ path: `${out}real-opening.png`, fullPage: true });
  if (process.argv.includes("--create")) {
    await page.getByRole("button", { name: "No passkey? Use a browser key" }).click();
    await page.getByRole("heading", { name: /Your vault is ready/ }).or(page.locator(".problem")).waitFor({ timeout: 120_000 });
    await page.screenshot({ path: `${out}real-create.png`, fullPage: true });
    console.log(await page.locator("main").innerText());
  }
  const watched = process.argv[process.argv.indexOf("--watch") + 1];
  if (process.argv.includes("--watch")) {
    await page.goto(`http://localhost:${(server.address() as AddressInfo).port}/#watch/${watched}`);
    await page.reload();
    await page.locator("h1", { hasNotText: "Checking the vault" }).waitFor({ timeout: 60_000 });
    await page.screenshot({ path: `${out}real-watch.png`, fullPage: true });
    console.log(await page.locator("main").innerText());
  }
  console.log([...new Set(seen)].join("\n") || "no console output, no third-party requests");
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
