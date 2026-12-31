// "Pay from the wallet you have" with a wallet app on a phone, on a real page, WalletConnect's real relay and testnet. The wallet
// is played here by WalletConnect's own library, which this project does not use itself. Put it beside the project first:
//   npm install --prefix .cache/wc --ignore-scripts @walletconnect/sign-client@2.21.8 jsqr@1.4.0 pngjs@7.0.0
//   npm run test:phone -w web                      the published page
//   DEVICE=phone npm run test:phone -w web         the page open on the phone itself
//   npm run test:phone -w web -- http://localhost:8788
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { Page } from "playwright-core";
import { TESTNET, readPayment } from "../../sdk/src/index";
import { decodeStrKey, fromBase64, toBase64 } from "../../sdk/src/bytes";
import { ed25519Sign } from "../../sdk/src/ed25519";
import { paymentHash } from "../../sdk/src/send";
import { feeKeyFromSeed } from "../../sdk/src/tx";
import { XdrWriter } from "../../sdk/src/xdr";
import settings from "../walletconnect.json";
import { people } from "./live-people";

const beside = createRequire(new URL("../../.cache/wc/package.json", import.meta.url));
const { SignClient } = beside("@walletconnect/sign-client");
const readCode = beside("jsqr");
const { PNG } = beside("pngjs");

const { person, problems, say, shot, close, failed } = await people(`phone-${process.env.DEVICE ?? "computer"}`);
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const [PIN, ALARM] = ["2580", "7319"];
/** Where the page is open: beside the phone with the wallet app, which reads a code from the screen, or on it. */
type Device = "computer" | "phone";
const device: Device = process.env.DEVICE === "phone" ? "phone" : "computer";

/** A phone's wallet app: it says yes to a page, and signs or refuses what it is asked, after `thinks` milliseconds. */
async function walletApp() {
  const key = await feeKeyFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  assert.ok((await fetch(`${TESTNET.friendbotUrl}/?addr=${key.address}`)).ok, "friendbot");
  const app = await SignClient.init({ projectId: settings.ORBIT_WALLETCONNECT_ID, metadata: { name: "Test Wallet", description: "", url: "https://example.org", icons: [], redirect: { universal: "https://example.org/open" } }, logger: "silent", telemetryEnabled: false });
  const asked: string[] = [];
  let answer: "sign" | "refuse" = "sign";
  const thinks = 1_500;
  app.on("session_proposal", async ({ id, params }: any) => {
    assert.deepEqual(params.optionalNamespaces.stellar.methods, ["stellar_signXDR"], "nothing but signing one payment at a time");
    const { acknowledged } = await app.approve({ id, namespaces: { stellar: { accounts: [`stellar:testnet:${key.address}`], methods: ["stellar_signXDR"], events: ["accountsChanged"] } } });
    await acknowledged();
  });
  app.on("session_request", async ({ id, topic, params }: any) => {
    const { xdr } = params.request.params;
    asked.push(xdr);
    const body = fromBase64(xdr).slice(4, -4);
    await new Promise((done) => setTimeout(done, thinks));
    const signed = () => ed25519Sign(paymentHash("testnet", body), key.seed).then((signature) => toBase64(new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(key.address).payload.slice(28)).varOpaque(signature).bytes()));
    await app.respond({ topic, response: answer === "sign" ? { id, jsonrpc: "2.0", result: { signedXDR: await signed() } } : { id, jsonrpc: "2.0", error: { code: 5000, message: "User rejected the request" } } });
  });
  return { owner: key.address, asked, scan: (code: string) => app.pair({ uri: code }), will: (next: typeof answer) => { answer = next; } };
}

async function whole(device: Device) {
  const wallet = await walletApp();
  const owner = await person("owner", "#send", false, device === "phone" ? { userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36" } : { viewport: { width: 1280, height: 800 } });
  owner.setDefaultTimeout(60_000);
  await owner.getByLabel("Your PIN", { exact: true }).fill(PIN);
  await owner.getByLabel("Your alarm PIN").fill(ALARM);
  await press(owner, device === "phone" ? "Use my wallet app" : "Use the wallet app on my phone");
  const asks = owner.getByRole("dialog");
  let code: string;
  if (device === "phone") {
    const link = (await asks.getByRole("link", { name: "Open Varial" }).getAttribute("href"))!;
    assert.ok(link.startsWith("freighterwallet://wc-redirect/wc?uri=wc%3A"), link.slice(0, 40));
    code = decodeURIComponent(link.split("uri=")[1]!);
  } else {
    const { data, width, height } = PNG.sync.read(await asks.getByRole("img", { name: "The code for your wallet app" }).screenshot());
    code = readCode(new Uint8ClampedArray(data), width, height)?.data;
    assert.ok(code?.startsWith("wc:"), "a camera can read the picture");
  }
  await shot(owner, "1-connect");
  await wallet.scan(code);
  await heading(owner, "Pay from your wallet");
  say(`${device}: the wallet app is connected`);
  const { hash } = new URL((await owner.getByRole("link", { name: "Open her page" }).getAttribute("href"))!);
  assert.ok(hash.startsWith(`#watch/${wallet.owner}/`), "the account of the wallet app");
  await press(owner, "She has it. Hide it here");
  const sister = await person("sister", hash);
  await heading(sister, "No call for help.");
  const phone = owner.getByRole("region", { name: "Your payment" });
  const pay = async (pin: string) => {
    await press(owner, "To yourself, to try it");
    await press(owner, "Go on");
    for (const digit of pin) await phone.getByRole("button", { name: digit, exact: true }).click();
  };
  wallet.will("refuse");
  await pay(ALARM);
  await phone.getByText("You said no in your wallet. Nothing was sent.").waitFor();
  await press(owner, "Back");
  wallet.will("sign");
  // Loaded again, as a phone does with a page that it had put away: the wallet stays connected.
  await owner.reload();
  await heading(owner, "Pay from your wallet");
  const said: string[] = [];
  for (const pin of [PIN, ALARM]) {
    await pay(pin);
    const from = Date.now();
    await asks.getByRole("heading", { name: "Confirm in your wallet app" }).waitFor();
    assert.equal(await asks.getByRole("link", { name: "Open Test Wallet" }).count(), device === "phone" ? 1 : 0, "a way to the app, where it is on the same phone");
    await phone.getByText("Sent", { exact: true }).waitFor();
    said.push(await phone.innerText());
    const url = (await phone.getByRole("link").getAttribute("href"))!;
    say(`${device}: 1 XLM with the ${pin === PIN ? "PIN" : "alarm PIN"}, asked, signed and on the ledger in ${((Date.now() - from) / 1000).toFixed(1)} s: ${url}`);
    if (pin === PIN) {
      await owner.waitForTimeout(8_000);
      assert.equal(await sister.getByRole("heading", { level: 1 }).innerText(), "No call for help.");
    } else {
      await heading(sister, "A payment calls for help.");
      assert.equal(await sister.getByRole("link", { name: "the payment that called" }).getAttribute("href"), url);
      say(`${device}: the sister hears it ${((Date.now() - from) / 1000).toFixed(0)} s after the PIN`);
    }
    await press(owner, "Done");
  }
  assert.equal(said[0], said[1], "the page says the same");
  // What the wallet app shows is the same too: the refused one and both others pay the same sum to the same address.
  assert.deepEqual(wallet.asked.map((xdr) => readPayment(xdr)), Array(3).fill({ from: wallet.owner, to: wallet.owner, amount: "1", coin: "XLM" }));
  assert.equal(new Set(wallet.asked.map((xdr) => xdr.length)).size, 1);
}

try {
  await whole(device);
  // An account that is not on the main network: the browser notes the answer.
  assert.deepEqual(problems.filter((one) => !/404 .*\/accounts\/G/.test(one)), []);
  say("done");
} catch (error) {
  await failed();
  throw error;
} finally {
  await close();
}
// The library keeps its line open.
process.exit();
