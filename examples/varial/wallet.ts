/** The real extension in a browser of its own, with a new wallet on testnet. try.ts has our patch in it, unchanged.ts has nothing of ours. */
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";

export const HORIZON = "https://horizon-testnet.stellar.org";
export const PASSWORD = "Usual-password-1";
export const json = async (path: string): Promise<any> => (await fetch(HORIZON + path)).json();

/**
 * Varial asks a server of its own for balances, and hands it the payments. That server is not ours to use. So this one
 * stands in for it here: it gives what Horizon says, and passes every payment on to Horizon as it is.
 */
export const standIn = () => createServer(async (request, response) => {
  const answer = (body: unknown, status = 200): void => {
    response.writeHead(status, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const url = request.url ?? "";
  if (request.method === "OPTIONS") return answer({});
  if (url.includes("/submit-tx")) {
    let body = "";
    for await (const part of request) body += part;
    const sent = await fetch(`${HORIZON}/transactions`, { method: "POST", body: new URLSearchParams({ tx: JSON.parse(body).signed_xdr }) });
    return answer(await sent.json(), sent.status);
  }
  if (url.includes("/rpc-health")) return answer({ status: "healthy" });
  const account = /\/account-balances\/(G[A-Z2-7]{55})/.exec(url)?.[1];
  if (!account) return answer({});
  const { balances } = await json(`/accounts/${account}`);
  const total = balances?.find((one: any) => one.asset_type === "native")?.balance;
  answer({
    balances: total ? { native: { token: { type: "native", code: "XLM" }, total, available: total, sellingLiabilities: "0", buyingLiabilities: "0", minimumBalance: "1" } } : {},
    isFunded: Boolean(total), subentryCount: 0, error: { horizon: null, soroban: null },
  });
}).listen(3002);

export async function openWallet(build: string, viewport: { width: number; height: number }): Promise<{ context: BrowserContext; page: Page; home: string }> {
  const extension = resolve(build);
  const context = await chromium.launchPersistentContext("", {
    headless: false, viewport, colorScheme: "dark", reducedMotion: "reduce",
    args: ["--headless=new", "--disable-gpu", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const home = `chrome-extension://${worker.url().split("/")[2]}/index.html`;
  // A wallet that was just installed opens a page of its own.
  const welcome = (one: Page): boolean => one.url().startsWith(home);
  const page = context.pages().find(welcome) ?? await context.waitForEvent("page", welcome);
  page.setDefaultTimeout(45_000);
  await makeWallet(page, home);
  return { context, page, home };
}

async function makeWallet(page: Page, home: string): Promise<void> {
  await page.getByText("Create new wallet").click();
  await page.locator("#new-password-input").fill(PASSWORD);
  await page.locator("#confirm-password-input").fill(PASSWORD);
  await page.locator("#termsOfUse-input").check({ force: true });
  await page.getByText("Confirm").click();
  await page.getByText("Show recovery phrase").click();
  const words = await page.getByTestId("word").allInnerTexts();
  await page.getByTestId("display-mnemonic-phrase-next-btn").click({ force: true });
  // A phrase can have the same word twice.
  for (const word of words) await page.getByLabel(word, { exact: true }).and(page.locator(":not(:checked)")).first().check({ force: true });
  await page.getByTestId("display-mnemonic-phrase-confirm-btn").click();
  await page.getByText("You’re all set!").waitFor();
  await page.goto(`${home}#/`);
  await openSettings(page);
  await page.getByTestId("settings-network-link").click();
  await page.getByTestId("network-settings-select").selectOption("Test Net");
  await page.goto(`${home}#/`);
  await page.getByRole("button", { name: "Fund with Friendbot" }).click();
  await page.getByTestId("account-assets").waitFor();
}

export async function openSettings(page: Page): Promise<void> {
  await page.getByTestId("account-chip").click();
  await page.getByTestId("account-sheet-settings").click();
}
