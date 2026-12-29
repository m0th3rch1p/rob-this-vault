/** Finds a Chromium-family browser for the browser tests, on Linux and on a Mac. */
import { existsSync } from "node:fs";
import { test as nodeTest } from "node:test";
import { chromium, type LaunchOptions } from "playwright-core";

const apps = (name: string) => [`/Applications/${name}.app/Contents/MacOS/${name}`, `${process.env.HOME}/Applications/${name}.app/Contents/MacOS/${name}`];
const PLACES = process.platform === "darwin"
  ? ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"].flatMap(apps)
  : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"];

/** `CHROME` wins, right or wrong: whoever sets it wants to hear when it does not start. */
export const browserPath = (): string | null =>
  process.env.CHROME ?? [...PLACES, chromium.executablePath()].find((path) => path && existsSync(path)) ?? null;

export const NO_BROWSER = "no Chrome, Chromium, Edge or Brave found. Run: npx playwright-core install chromium";

/**
 * Why the browser tests are skipped, or false. A machine without a browser can still run all the others.
 * CI may not skip them.
 */
function skipBrowserTests(): string | false {
  if (browserPath() || process.env.CI) return false;
  console.error(`\n  BROWSER TESTS SKIPPED: ${NO_BROWSER}\n`);
  return NO_BROWSER;
}

export function launchOptions(): LaunchOptions {
  const executablePath = browserPath();
  if (!executablePath) throw new Error(NO_BROWSER);
  // WITHOUT=soroban-testnet.stellar.org plays a live test as if that server were gone. Several with commas.
  const gone = process.env.WITHOUT ? [`--host-resolver-rules=${process.env.WITHOUT.split(",").map((host) => `MAP ${host} ~NOTFOUND`).join(",")}`] : [];
  // Drawing in software: starting a graphics process can hold up the first page for many seconds.
  return { executablePath, args: ["--disable-gpu", ...gone] };
}

/** `test`, except that every test is reported as skipped, with the reason, where there is no browser. */
export const skipped = skipBrowserTests();
export const test = (name: string, run: () => void | Promise<void>): void =>
  void (skipped ? nodeTest(name, { skip: skipped }, () => {}) : nodeTest(name, run));
