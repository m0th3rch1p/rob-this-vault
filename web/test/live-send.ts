// "Pay from the wallet you have" on a real page and testnet: the practice wallet pays twice, and the sister's page, in a browser
// profile of her own, says which of the two calls for help. examples/varial/unchanged.ts does the same with a real wallet.
//   npm run test:send -w web                      the published page
//   npm run test:send -w web -- http://localhost:8788
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { people } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("send");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

try {
  const owner = await person("owner", "#send");
  owner.setDefaultTimeout(60_000);
  await owner.getByLabel("Your PIN", { exact: true }).fill("2580");
  await owner.getByLabel("Your alarm PIN").fill("7319");
  await press(owner, "Use a practice wallet");
  await press(owner, "Confirm");
  await heading(owner, "Pay from your wallet");
  const { hash } = new URL((await owner.getByRole("link", { name: "Open her page" }).getAttribute("href"))!);
  await press(owner, "She has it. Hide it here");
  const sister = await person("sister", hash);
  await heading(sister, "No call for help.");
  const phone = owner.getByRole("region", { name: "Your payment" });
  const said: string[] = [];
  for (const pin of ["2580", "7319"]) {
    await press(owner, "To yourself, to try it");
    await press(owner, "Go on");
    for (const digit of pin) await phone.getByRole("button", { name: digit, exact: true }).click();
    await press(owner, "Confirm");
    const from = Date.now();
    await phone.getByText("Sent", { exact: true }).waitFor();
    said.push(await phone.innerText());
    say(`1 XLM with the ${pin === "2580" ? "PIN" : "alarm PIN"}, on the ledger after ${((Date.now() - from) / 1000).toFixed(1)} s: ${await phone.getByRole("link").getAttribute("href")}`);
    if (pin === "2580") {
      await owner.waitForTimeout(8_000);
      assert.equal(await sister.getByRole("heading", { level: 1 }).innerText(), "No call for help.");
    } else {
      const url = await phone.getByRole("link").getAttribute("href");
      await heading(sister, "A payment calls for help.");
      assert.equal(await sister.getByRole("link", { name: "the payment that called" }).getAttribute("href"), url);
      say(`the sister hears it ${((Date.now() - from) / 1000).toFixed(0)} s after the owner confirmed`);
      await Promise.all([shot(owner, "owner"), shot(sister, "sister")]);
    }
    await press(owner, "Done");
  }
  assert.equal(said[0], said[1], "the page says the same");
  // An account that is not there yet, and one that is not on the main network: the browser notes both answers.
  assert.deepEqual(problems.filter((one) => !/404 .*\/accounts\/G/.test(one)), []);
  say("done");
} catch (error) {
  await failed();
  throw error;
} finally {
  await close();
}
