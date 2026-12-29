// Paying with a robber watching, on a real page and testnet. The owner has a passkey (Chrome's virtual one) and two PINs;
// the sister has a browser profile of her own and knows only the link. Not part of `npm test`.
//   npm run test:forced -w web                      the published page
//   npm run test:forced -w web -- http://localhost:8788
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { people, shots } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("forced");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const [PIN, ALARM] = ["2580", "7319"];

try {
  const owner = await person("owner", "#forced", true);
  await owner.getByLabel("Your PIN").fill(PIN);
  await owner.getByLabel("Your alarm PIN").fill(ALARM);
  await press(owner, "Create the vault with a passkey");
  const began = Date.now();
  await heading(owner, "“Send me everything.”");
  say(`the owner has a vault and two PINs (${((Date.now() - began) / 1000).toFixed(0)} s to set up)`);
  const phone = owner.locator(".payphone");
  const pictures: Record<string, Buffer> = {};
  /** Pays, and returns what the phone says, without the minutes, which run down. */
  const pay = async (amount: string, pin: string) => {
    await press(owner, new RegExp(`^Send \\${amount}`));
    for (const digit of pin) await owner.locator(".keys").getByRole("button", { name: digit, exact: true }).click();
    const from = Date.now();
    await phone.getByRole("button", { name: "Done" }).waitFor();
    // In one fixed place: the game's own text above it has another height in each round, which moves edges by a pixel.
    await phone.evaluate((e) => { (e as HTMLElement).style.cssText = `position:fixed;inset:0 auto auto 0;width:${e.clientWidth}px;z-index:9`; });
    pictures[`${amount} ${pin}`] = await phone.screenshot({ path: `${shots}forced-phone-${amount.slice(1)}-${pin === PIN ? "pin" : "alarm"}.png`, animations: "disabled" });
    await phone.evaluate((e) => { (e as HTMLElement).style.cssText = ""; });
    const said = (await phone.innerText()).replace(/\d+ (min|s)\b/g, "N min");
    say(`${amount} with the ${pin === PIN ? "PIN" : "alarm PIN"}: ${said.split("\n").filter(Boolean).slice(1, 3).join(", ")} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    return said;
  };
  const link = (await owner.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
  const sister = await person("sister", new URL(link, "https://x.invalid").hash);
  await heading(sister, "Nothing is leaving.");

  const calm = await pay("$85", PIN);
  await heading(sister, "Money is leaving.");
  say("the sister sees the $85 waiting");
  await press(owner, "Done");
  const forced = await pay("$85", ALARM);
  assert.equal(forced, calm, "the phone says the same");
  assert.ok(pictures[`$85 ${PIN}`]!.equals(pictures[`$85 ${ALARM}`]!), "and shows the same, to the pixel");
  await heading(sister, "The alarm PIN was used.");
  await sister.getByText("Do not call or message their phone.").waitFor();
  say("the sister sees the alarm, from the public network only");
  await heading(owner, "They saw the same screen twice.");
  await Promise.all([shot(owner, "owner"), shot(sister, "sister")]);
  await press(owner, "Done");
  assert.match(await pay("$10", ALARM), /Paid/, "a small payment is made even though the vault is frozen");

  await press(owner, "Open the vault again");
  await heading(owner, "“Send me everything.”");
  await heading(sister, "Nothing is leaving.");
  say("safe again: the phone and the recovery card opened the vault");
  assert.deepEqual(problems, []);
  console.log("PASS");
} catch (e) {
  await failed();
  console.error("FAIL", e instanceof Error ? e.message.slice(0, 600) : e, problems);
  process.exitCode = 1;
} finally {
  await close();
}
