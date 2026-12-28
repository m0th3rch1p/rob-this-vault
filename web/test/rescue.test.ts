// The new phone and the guardians, on the scripted vault: what each person sees, and what happens when it goes wrong.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { FAST, ready, start } from "./harness";
import { HELPER_CODES, PANIC_CODE } from "./scripted-engine";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
let site: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;

before(async () => {
  mkdirSync(shots, { recursive: true });
  if (!skipped) site = await start();
});
after(async () => site?.stop());

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);
const snap = (page: Page, name: string) => page.screenshot({ path: `${shots}${page.viewportSize()!.width}-rescue-${name}.png`, fullPage: true });

/** A robbed and frozen vault, and its owner at the frozen screen. */
async function robbed(width = 360, height = 740, freeze = true) {
  await context?.close();
  context = await site.browser.newContext({ viewport: { width, height }, permissions: ["clipboard-read", "clipboard-write"] });
  // The checker runs inside the page, and the test runner's compiler leaves calls to this helper in it.
  await context.addInitScript("globalThis.__name = (f) => f");
  const owner = await context.newPage();
  await ready(owner, site.url);
  const address = await owner.evaluate(`JSON.parse(localStorage.getItem("orbit-scripted")).state.vault.address`) as string;
  if (freeze) {
    await owner.evaluate(`scripted.attempt("panic-freeze", { panicCode: ${JSON.stringify(PANIC_CODE)} })`);
    await heading(owner, "Nothing can leave.");
  }
  const open = async (hash: string) => {
    const page = await context.newPage();
    await page.goto(`${site.url}/${FAST}${hash}`);
    return page;
  };
  return { owner, address, open, phone: () => open(`#recover/${address}`) };
}

async function asked(phone: Page) {
  await press(phone, "No passkey? Use a browser key");
  await heading(phone, "Who can help?");
  await press(phone, "Prepare the request");
  await heading(phone, "Ask your guardians.");
}

for (const [width, height] of [[360, 740], [1440, 900]] as const) {
  test(`at ${width}: a new phone and two guardians take the vault back`, async () => {
    const { owner, open, phone: newPhone } = await robbed(width, height);
    await owner.getByText("Do it with real people and a second phone").click();
    await owner.getByText(HELPER_CODES.guardians[2]!).waitFor();
    await clean(owner, "helper cards");
    await snap(owner, "cards");

    const phone = await newPhone();
    await heading(phone, "Take the vault back.");
    await phone.getByRole("button", { name: "Make a passkey on this phone" }).waitFor();
    assert.equal(await phone.getByText("Not frozen yet.").count(), 0);
    await clean(phone, "key");
    await snap(phone, "1-key");
    await press(phone, "No passkey? Use a browser key");
    await heading(phone, "Who can help?");
    await phone.getByLabel("Guardian 2").uncheck();
    await phone.getByRole("button", { name: "Choose two" }).waitFor();
    await phone.getByLabel("Guardian 3").check();
    await clean(phone, "helpers");
    await snap(phone, "2-helpers");
    await press(phone, "Prepare the request");
    await heading(phone, "Ask your guardians.");
    await phone.getByText("Send this link to guardians 1 and 3.").waitFor();
    const number = await phone.locator(".checknumber").innerText();
    await press(phone, "Copy the guardian link");
    const link = await phone.evaluate("navigator.clipboard.readText()") as string;
    assert.match(link, /#guardian\/scripted-request$/);
    await clean(phone, "waiting");
    await snap(phone, "3-waiting");

    for (const n of [0, 2]) {
      const friend = await open(link.slice(link.indexOf("#")));
      await heading(friend, "Is it really your friend?");
      assert.equal(await friend.locator(".checknumber").innerText(), number);
      await friend.getByLabel("Your guardian code").fill(HELPER_CODES.guardians[n]!);
      await press(friend, "Approve");
      await friend.getByText("Call them first").waitFor();
      await clean(friend, "guardian");
      if (n === 0) await snap(friend, "4-guardian");
      await friend.getByLabel("I know the voice, and the number is the same").check();
      await press(friend, "Approve");
      await heading(friend, "You said yes.");
      await clean(friend, "approved");
      if (n === 0) await snap(friend, "5-approved");
      await friend.close();
    }
    await heading(phone, "Both said yes.");
    await clean(phone, "both");
    await snap(phone, "6-both");
    await press(phone, "Start moving the vault");
    await heading(phone, "The vault is moving here.");
    await clean(phone, "moving");
    await snap(phone, "7-moving");
    await owner.evaluate("scripted.advance(13)");
    await heading(phone, "Ready to finish.");
    await press(phone, "Finish");
    await heading(phone, "The vault is yours again.");
    await clean(phone, "owned");
    await snap(phone, "8-owned");
    await press(phone, "Prove it: pay $5 with the new key");
    await phone.getByText("Paid $5 with this phone’s key.").waitFor();

    // The old page tells the truth too, and does not offer a key it does not have.
    await heading(owner, "The vault is yours again.");
    assert.equal(await owner.getByRole("button", { name: "Prove the new key works" }).count(), 0);
  });
}

test("when the service is down, approvals travel by hand", async () => {
  const { open, phone: newPhone } = await robbed();
  const phone = await newPhone();
  await asked(phone);
  const friend = await open("#guardian/scripted-request");
  await heading(friend, "Is it really your friend?");
  await friend.evaluate("scriptedRescue.mailboxDown = true");
  await friend.getByLabel("I know the voice, and the number is the same").check();
  await friend.getByLabel("Your guardian code").fill("0000-0000");
  await press(friend, "Approve");
  await friend.getByText("does not belong to this vault").waitFor();
  await friend.getByLabel("Your guardian code").fill(HELPER_CODES.guardians[0]!);
  await press(friend, "Approve");
  await friend.getByText("It could not be delivered by itself.").waitFor();
  await clean(friend, "by hand");
  await press(friend, "Copy the approval");
  const note = await friend.evaluate("navigator.clipboard.readText()") as string;

  await phone.bringToFront();
  await phone.getByText("Did a guardian send you a long text?").click();
  await phone.getByLabel("Approval").fill("nonsense");
  await press(phone, "Use this approval");
  await phone.getByText("That text is not a new approval of this request.").waitFor();
  await phone.getByLabel("Approval").fill(note);
  await press(phone, "Use this approval");
  await phone.locator(".answers li", { hasText: "Guardian 1" }).getByText("Approved").waitFor();
  await clean(phone, "one by hand");
});

test("an unfrozen vault, an ended request, a damaged link and a wrong address are explained", async () => {
  const { open, phone: newPhone } = await robbed(360, 740, false);
  const phone = await newPhone();
  await phone.getByText("Until it is, the old phone can cancel this.").waitFor();
  assert.match((await phone.getByRole("link", { name: "Freeze it first with the panic code." }).getAttribute("href"))!, /#watch\/C/);
  await clean(phone, "not frozen");
  await asked(phone);
  await phone.evaluate("scriptedRescue.stale = true");
  await phone.getByText("This request is no longer valid.").waitFor();
  await press(phone, "Choose other guardians");
  await heading(phone, "Who can help?");

  const damaged = await open("#guardian/half-a-link");
  await heading(damaged, "Nothing to approve.");
  await damaged.getByText("This recovery link is damaged.").waitFor();
  await clean(damaged, "damaged");
  const nowhere = await open("#recover/CNOWHERE");
  await heading(nowhere, "Cannot see the vault.");
  await clean(nowhere, "nowhere");
});

test("the recovery code alone is enough, and a reload keeps the place", async () => {
  const { phone: newPhone } = await robbed();
  const phone = await newPhone();
  await press(phone, "No passkey? Use a browser key");
  await heading(phone, "Who can help?");
  await phone.reload();
  await heading(phone, "Who can help?");
  await phone.getByText("I have the recovery code instead").click();
  await phone.getByLabel("Recovery code").fill(PANIC_CODE);
  await press(phone, "Start with this code");
  await phone.getByText("does not belong to this vault").waitFor();
  await phone.getByLabel("Recovery code").fill(HELPER_CODES.recovery);
  await clean(phone, "recovery code");
  await snap(phone, "recovery-code");
  await press(phone, "Start with this code");
  await heading(phone, "The vault is moving here.");
});
