/**
 * The browser for the browser tests: a Chromium-family one, found on Linux and on a Mac. TEST_BROWSER=webkit runs the
 * same tests in the engine of Safari and TEST_BROWSER=firefox in Firefox, after `npx playwright-core install <name>`.
 */
import { existsSync } from "node:fs";
import { test as nodeTest } from "node:test";
import { chromium, firefox, webkit, type Browser, type LaunchOptions, type Page } from "playwright-core";

const engine = process.env.TEST_BROWSER ?? "chromium";
const others = { firefox, webkit } as Record<string, typeof webkit | undefined>;

const apps = (name: string) => [`/Applications/${name}.app/Contents/MacOS/${name}`, `${process.env.HOME}/Applications/${name}.app/Contents/MacOS/${name}`];
const PLACES = process.platform === "darwin"
  ? ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"].flatMap(apps)
  : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"];

/** `CHROME` wins, right or wrong: whoever sets it wants to hear when it does not start. */
export const browserPath = (): string | null =>
  others[engine]?.executablePath() ?? process.env.CHROME ?? [...PLACES, chromium.executablePath()].find((path) => path && existsSync(path)) ?? null;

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

/** The page's own icon and fonts. When a browser fetches them says nothing about what the page sends. */
export const isOwnFile = (url: string): boolean => /\/(favicon\.svg|apple-touch-icon\.png|icon-\d+\.png|fonts\/[\w-]+\.woff2)$/.test(url);

/** Playwright's own doing: before a picture in WebKit it adds an empty style sheet, which the page's policy refuses. */
export const isNoise = (text: string): boolean => engine === "webkit" && text.startsWith("Refused to apply a stylesheet because its hash");

/** WebKit here says no to every notification, whatever the test allowed. */
const ALLOWED = `Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" }); Notification.requestPermission = async () => "granted";`;
/** Only Chrome lets a test read the clipboard. In the others the page still copies for real, and the test reads what it copied. */
const COPIED = `{
  let copied = "";
  const write = navigator.clipboard?.writeText.bind(navigator.clipboard);
  if (write) Object.assign(navigator.clipboard, { writeText: async (text) => { await write(text); copied = text; }, readText: async () => copied });
}`;

/** Taps a button that copies, and reads what it has copied once it says `done`. */
export async function copied(page: Page, button: string, done: string): Promise<string> {
  await page.getByRole("button", { name: button }).click();
  await page.getByRole("button", { name: done }).waitFor();
  return page.evaluate("navigator.clipboard.readText()") as Promise<string>;
}

/** Chrome can play a phone with a fingerprint reader. In the others the live tests use the page's own way out, a browser key. */
export const passkeys = !others[engine];

export async function launchBrowser(): Promise<Browser> {
  const other = others[engine];
  if (!other) return chromium.launch(launchOptions());
  const browser = await other.launch();
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext({ ...options, permissions: options?.permissions?.filter((name) => !name.startsWith("clipboard")) });
    await context.addInitScript(COPIED);
    if (engine === "webkit" && options?.permissions?.includes("notifications")) await context.addInitScript(ALLOWED);
    return context;
  };
  return browser;
}

/** WebKit sends what a page asks for through the page's worker, where a test cannot answer in place of a server. */
export async function reload(page: Page): Promise<void> {
  if (engine === "webkit") await page.evaluate("navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.map((r) => r.unregister())))");
  await page.reload();
}

/** `test`, except that every test is reported as skipped, with the reason, where there is no browser. */
export const skipped = skipBrowserTests();
export const test = (name: string, run: () => void | Promise<void>): void =>
  void (skipped ? nodeTest(name, { skip: skipped }, () => {}) : nodeTest(name, run));
/** For what a test does through Chrome's developer tools. */
export const testInChrome: typeof test = (name, run) =>
  others[engine] ? void nodeTest(name, { skip: "needs Chrome's developer tools" }, () => {}) : test(name, run);
