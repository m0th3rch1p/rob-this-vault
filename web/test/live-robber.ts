// Rounds of the robber test on a real page and testnet, with Chrome's virtual passkey. Not part of `npm test`.
//   node --import tsx test/live-robber.ts http://localhost:8788
import assert from "node:assert/strict";
import { people } from "./live-people";

const ROUNDS = Number(process.argv[3] ?? 2);
const { person, problems, say, shot, close, failed } = await people("robber");
try {
  const page = await person("owner", "#robber-test", true);
  const press = (name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
  const began = Date.now();
  await press("Start with a passkey");
  await page.getByRole("button", { name: "Show me my two PINs" }).waitFor();
  say(`the first two vaults took ${((Date.now() - began) / 1000).toFixed(0)} s`);
  for (let n = 1; n <= ROUNDS; n++) {
    await press("Show me my two PINs");
    const types = await page.locator(".mypins dd").allInnerTexts();
    await press("I know them. Show the phone");
    for (const [i, pin] of types.entries()) {
      await page.getByRole("heading", { level: 1, name: `Payment ${i + 1} of 2` }).waitFor();
      await press(/^Send \$85/);
      for (const d of pin) await page.locator(".keys").getByRole("button", { name: d, exact: true }).click();
      await page.locator(".payphone").getByText("Waiting").waitFor();
      await press("Done");
    }
    await press("The first one");
    await page.getByRole("button", { name: "Next person" }).waitFor();
    say(`person ${n}: ${await page.locator("h1").innerText()}`);
    await shot(page, `answer-${n}`);
    await press("Next person");
  }
  const { results } = await page.evaluate(() => {
    const { people, void: v } = JSON.parse(localStorage["orbit.robber-test.v1"]);
    return { results: { people, v } };
  });
  assert.equal(results.v, 0);
  assert.equal(results.people.length, ROUNDS);
  for (const p of results.people) say(`alarm in payment ${p.alarm}; the phone answered after ${p.seconds.join(" s and ")} s`);
  assert.deepEqual(problems, []);
  console.log("PASS");
} catch (e) {
  await failed();
  console.error("FAIL", e instanceof Error ? e.message.slice(0, 600) : e, problems);
  process.exitCode = 1;
} finally {
  await close();
}
