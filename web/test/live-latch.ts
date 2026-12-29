// The latch page on a real site and testnet: an ordinary wallet loses $30, one signature, and the same key is refused. Not part of `npm test`.
//   node --import tsx test/live-latch.ts http://localhost:8788
import assert from "node:assert/strict";
import { people } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("latch");
try {
  const page = await person("owner", "#latch", false);
  const press = (name: string | RegExp) => page.getByRole("button", { name }).click();
  const verdict = (text: string) => page.locator("#verdict", { hasText: text }).waitFor();
  const timed = async (what: string, work: () => Promise<unknown>) => {
    const began = Date.now();
    await work();
    say(`${what}: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  };
  const answer = (title: string, stamp: string) => page.locator(".latest").getByRole("heading", { name: `${title} ${stamp}` }).waitFor();
  await press("Make a wallet to try it on");
  await timed("a wallet with $100", () => verdict("Everything. At once."));
  await press("Take $30");
  await timed("the thief takes $30", () => answer("Take $30", "Paid"));
  await press("Add the latch");
  await timed("the latch goes on", () => verdict("At most $15 at once."));
  await press("Take the other $70");
  await timed("the rest is refused", () => answer("Take the rest", "Refused"));
  await press("Take the latch off");
  await timed("taking it off is refused", () => answer("Take the latch off", "Refused"));
  await press("Add a key of your own");
  await timed("a new key is refused", () => answer("Add a key of your own", "Refused"));
  // Loaded again, the page goes on with the same wallet.
  await page.reload();
  await verdict("At most $15 at once.");
  await press("Spend $10");
  await timed("$10 is paid", () => verdict("At most $5 at once."));
  await shot(page, "after");
  const check = await person("anyone", (await page.locator("#verdict ~ p a").getAttribute("href"))!, false);
  await check.getByRole("heading", { name: "At most $5 at once." }).waitFor();
  say(`the wallet check says: ${await check.locator(".answer h2").innerText()}`);
  await press("Use the paper code");
  await timed("the paper code freezes it", () => verdict("Nothing. It is frozen."));
  await press("Spend $10 as the thief");
  await timed("frozen", () => answer("Spend $10", "Refused"));
  const proofs = await page.locator(".tries a").evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
  say(`${proofs.length} transactions on the ledger`);
  assert.ok(proofs.length >= 6);
  await shot(page, "frozen");
  assert.deepEqual(problems, []);
  console.log("PASS");
} catch (e) {
  await failed();
  console.error("FAIL", e instanceof Error ? e.message.slice(0, 600) : e, problems);
  process.exitCode = 1;
} finally {
  await close();
}
