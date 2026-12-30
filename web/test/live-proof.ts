// The page "Check it yourself" on a real site, with the real servers: does every claim hold? Not part of `npm test`.
//   node --import tsx test/live-proof.ts http://localhost:8788
import assert from "node:assert/strict";
import { people } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("proof");
try {
  const began = Date.now();
  const page = await person("anyone", "#proof", false);
  await page.locator('main[aria-busy="false"]').waitFor({ timeout: 120_000 });
  say(`${(await page.locator(".tally p").innerText()).trim()}, after ${((Date.now() - began) / 1000).toFixed(0)} s`);
  assert.deepEqual(await page.locator("li.failed").allInnerTexts(), []);
  assert.equal(await page.getByRole("status").innerText(), "Everything we claim here is on the ledger.");
  await shot(page, "all");
  // The wallet check asks the main network first, and our example with one key is only on testnet.
  assert.deepEqual(problems.filter((p) => !/404 .*horizon\.stellar\.org\/accounts\/G/.test(p)), []);
  console.log("PASS");
} catch (e) {
  await failed();
  console.error("FAIL", e instanceof Error ? e.message.slice(0, 600) : e, problems);
  process.exitCode = 1;
} finally {
  await close();
}
