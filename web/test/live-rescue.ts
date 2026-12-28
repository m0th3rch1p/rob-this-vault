// The recovery between separate people, on a real page and testnet: the owner, the sister, two guardians and the new
// phone each in their own browser profile. The passkeys come from Chrome's virtual authenticator. Not part of `npm test`.
//   npm run test:rescue -w web                      the published page
//   npm run test:rescue -w web -- http://localhost:8788
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright-core";
import { launchOptions } from "./browser";

const site = process.argv[2] ?? "https://maweng-orbit.binasta.workers.dev";
const shots = fileURLToPath(new URL("../.shots/live/", import.meta.url));
await mkdir(shots, { recursive: true });
const browser = await chromium.launch(launchOptions());
const began = Date.now();
const say = (text: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`);
const problems: string[] = [];

async function person(name: string, path: string, passkey = false): Promise<Page> {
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
}
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const copied = (page: Page) => page.evaluate("navigator.clipboard.readText()") as Promise<string>;
const shot = (page: Page, name: string) => page.screenshot({ path: `${shots}rescue-${name}.png` });

try {
  const owner = await person("owner", "", true);
  await press(owner, "Create the vault with a passkey");
  await owner.getByRole("button", { name: "Hand the phone to the thief" }).waitFor();
  say("the owner has a vault");
  await owner.getByText("Do it with real people and a second phone").click();
  const codes = await owner.locator(".helper-code").allInnerTexts();
  assert.equal(codes.length, 4);
  const panic = (await owner.locator(".papercard .code").innerText()).replace(/\s+/g, "-");
  await press(owner, "Copy the new-phone link");
  const link = new URL(await copied(owner));
  const vault = link.hash.split("/")[1]!;
  await press(owner, "Hand the phone to the thief");
  await owner.locator('[data-action="queue-drain"]').click();
  await owner.locator('#slip[data-attempt="queue-drain"]').waitFor();
  say("the thief queued the $85");

  const sister = await person("sister", `#watch/${vault}`);
  await sister.getByLabel("Panic code").fill(panic);
  await press(sister, "Freeze the vault");
  await heading(sister, "Frozen. Nothing can leave.");
  say("the sister froze it");

  const phone = await person("new phone", link.hash, true);
  await press(phone, "Make a passkey on this phone");
  await heading(phone, "Who can help?");
  await phone.getByLabel("Guardian 1").uncheck();
  await phone.getByLabel("Guardian 3").check();
  await press(phone, "Prepare the request");
  await heading(phone, "Ask your guardians.");
  const number = await phone.locator(".checknumber").innerText();
  await press(phone, "Copy the guardian link");
  const request = new URL(await copied(phone));
  await shot(phone, "phone");
  for (const n of [1, 2]) {
    const guardian = await person(`guardian ${n + 1}`, request.hash);
    await heading(guardian, "Is it really your friend?");
    assert.equal(await guardian.locator(".checknumber").innerText(), number, "both screens show the same number");
    await guardian.getByLabel("I know the voice, and the number is the same").check();
    await guardian.getByLabel("Your guardian code").fill(codes[n]!);
    if (n === 1) await shot(guardian, "guardian");
    await press(guardian, "Approve");
    await heading(guardian, "You said yes.");
    await guardian.getByText("Your approval is on its way.").waitFor();
    say(`guardian ${n + 1} approved`);
  }
  await heading(phone, "Both said yes.");
  await press(phone, "Start moving the vault");
  await heading(phone, "The vault is moving here.");
  say("the recovery started");
  await heading(phone, "Ready to finish.");
  await press(phone, "Finish");
  await heading(phone, "The vault is yours again.");
  await phone.getByText("$100 is in it.").waitFor();
  await press(phone, "Prove it: pay $5 with the new key");
  await phone.getByText("Paid $5 with this phone’s key.").waitFor();
  await shot(phone, "owned");
  say(`the new phone owns the vault and paid $5: ${vault}`);
  assert.deepEqual(problems, []);
  console.log("PASS");
} catch (error) {
  for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${shots}rescue-failed-${i}.png` });
  console.log("FAIL", error, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
