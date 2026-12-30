// Paying with a robber watching, on a real page and testnet. The owner has a passkey (Chrome's virtual one) and two PINs.
// The sister has a browser profile of her own and her link. A third person has only the vault's address, like anybody who
// looks it up on the public ledger. Not part of `npm test`.
//   npm run test:forced -w web                      the published page
//   npm run test:forced -w web -- http://localhost:8788
//   SERVICE=http://localhost:8787 …                 with an alert service that runs here (live-people.ts)
import assert from "node:assert/strict";
import type { Page, Route } from "playwright-core";
import { TESTNET } from "../../sdk/src/network";
import { Rpc } from "../../sdk/src/rpc";
import push from "../push.json";
import { passkeys } from "./browser";
import { people, shots } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("forced");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const [PIN, ALARM] = ["2580", "7319"];
/** The payments that the owner's page shows as everybody can look them up, the newest last. */
const paid = (owner: Page) => owner.locator(".everyone a").evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href.split("/").pop()!));

try {
  const owner = await person("owner", "#forced", true);
  await owner.getByLabel("Your PIN").fill(PIN);
  await owner.getByLabel("Your alarm PIN").fill(ALARM);
  await press(owner, passkeys ? "Create the vault with a passkey" : /browser key/);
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
    // And alone: the rest of the page would show behind its round corners.
    await phone.evaluate((e) => {
      (e as HTMLElement).style.cssText = `position:fixed;inset:0 auto auto 0;width:${e.clientWidth}px;visibility:visible`;
      document.body.style.visibility = "hidden";
    });
    pictures[`${amount} ${pin}`] = await phone.screenshot({ path: `${shots}forced-phone-${amount.slice(1)}-${pin === PIN ? "pin" : "alarm"}.png`, animations: "disabled" });
    await phone.evaluate((e) => { (e as HTMLElement).style.cssText = document.body.style.visibility = ""; });
    const said = (await phone.innerText()).replace(/\d+ (min|s)\b/g, "N min");
    say(`${amount} with the ${pin === PIN ? "PIN" : "alarm PIN"}: ${said.split("\n").filter(Boolean).slice(1, 3).join(", ")} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    return said;
  };
  const { hash } = new URL((await owner.getByRole("link", { name: "Open her page" }).getAttribute("href"))!, "https://x.invalid");
  const [, address, key] = hash.match(/^#watch\/(C[A-Z2-7]{55})\/([\w-]{43})$/)!;
  const [sister, anybody] = await Promise.all([person("sister", hash), person("anybody", `#watch/${address}`)]);
  await Promise.all([heading(sister, "Nothing is leaving."), heading(anybody, "Nothing is leaving.")]);
  assert.ok(!sister.url().includes(key!), "the key does not stay in the address bar");

  const calm = await pay("$85", PIN);
  await Promise.all([heading(sister, "Money is leaving."), heading(anybody, "Money is leaving.")]);
  say("everybody who looks sees the $85 waiting");
  await press(owner, "Done");
  const forced = await pay("$85", ALARM);
  assert.equal(forced, calm, "the phone says the same");
  assert.ok(pictures[`$85 ${PIN}`]!.equals(pictures[`$85 ${ALARM}`]!), "and shows the same, to the pixel");
  await heading(sister, "The alarm PIN was used.");
  await sister.getByText("Do not call or message their phone.").waitFor();
  await sister.getByText("Until then, only you can see this alarm.").waitFor();
  say("the sister sees the alarm");
  // Both payments are on the anybody's page by now, or will be: only then does it count that there is nothing else.
  await anybody.locator(".leaving li").nth(1).waitFor();
  await heading(anybody, "Money is leaving.");
  assert.doesNotMatch(await anybody.locator("body").innerText(), /alarm|forc/i);
  say("anybody else sees two payments of $85 that wait, and no alarm");
  await heading(owner, "The same screen twice.");
  assert.equal(await owner.locator(".everyone td.number").count(), 2);
  const [withPin, withAlarm] = await paid(owner);
  await Promise.all([shot(owner, "owner"), shot(sister, "sister"), shot(anybody, "anybody")]);
  await press(owner, "Done");
  // The robber puts the phone on a network of their own, which lets everything through but our alert service.
  const block = (route: Route) => route.abort();
  await owner.context().route(`${push.ORBIT_PUSH_URL}/**`, block);
  assert.match(await pay("$10", ALARM), /Paid/, "a small payment is made");
  await anybody.getByText("$90").first().waitFor();
  assert.doesNotMatch(await anybody.locator("body").innerText(), /alarm|forc|is frozen/i);
  say("with the alert service blocked, the phone still hides the alarm: anybody else sees $10 paid");
  await owner.context().unroute(`${push.ORBIT_PUSH_URL}/**`, block);
  await press(owner, "Done");

  await press(sister, "Freeze the vault");
  await Promise.all([sister, anybody].map((page) => page.getByText("The money is safe: the vault is frozen and nothing can leave.").waitFor()));
  await heading(anybody, "The alarm PIN was used.");
  say("the sister froze it, and now everybody can see that");
  const rpc = new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init));
  const { events } = await rpc.events({ contract: address!, startLedger: await rpc.latestLedger() - 60 });
  const freeze = events.find((e) => e.topics.some((t) => t.t === "symbol" && t.v === "frozen_changed"))?.txHash;
  assert.match(await pay("$10", ALARM), /Waiting|Paid/, "the phone still pays, or lets it wait, as it would on any day");

  await press(owner, "Open the vault again");
  await heading(owner, "“Send me everything.”");
  await heading(sister, "Nothing is leaving.");
  say("safe again: the phone and the recovery card opened the vault");
  // What the browsers say about the blocked service, each in its own words.
  assert.deepEqual(problems.filter((p) => !/ERR_FAILED|Cross-Origin Request Blocked/.test(p)), []);
  // The pictures in the README come from one run, and this is what they show: "pictures" in testnet-deployment.json.
  console.log("On the ledger:", JSON.stringify({ vault: address, withPin, withAlarm, freeze, alarmKey: Buffer.from(key!, "base64url").toString("hex") }));
  console.log("PASS");
} catch (e) {
  await failed();
  console.error("FAIL", e instanceof Error ? e.message.slice(0, 600) : e, problems);
  process.exitCode = 1;
} finally {
  await close();
}
