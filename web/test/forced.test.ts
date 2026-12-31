// Paying with a robber watching. The point of the page is that the phone gives nothing away, so the main test
// compares, pixel by pixel and change by change, what two phones show: one is given the PIN, one the alarm PIN.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { FAST, start } from "./harness";
import { apart } from "./pixels";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
const PIN = "2580";
const ALARM = "7319";
let site: Awaited<ReturnType<typeof start>>;

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);
const snap = (page: Page, name: string) => page.screenshot({ path: `${shots}${page.viewportSize()!.width}-forced-${name}.png`, fullPage: true });
const type = async (page: Page, pin: string) => { for (const d of pin) await page.locator(".keys").getByRole("button", { name: d, exact: true }).click(); };
const sister = (page: Page, text: string) => page.locator(".sisterphone").getByText(text).waitFor();
const show = (page: Page, what: string, display: string) => page.evaluate(`document.querySelectorAll(${JSON.stringify(what)}).forEach((el) => el.style.setProperty("display", "${display}", "important"))`);
const control = (page: Page, code: string) => page.evaluate(`{ const c = scriptedForced; ${code}; void 0; }`);

/** Notes where the phone stands on the page, in every frame from now on. If it jumped when the alarm arrives, that would give it away. */
const watchPlace = (page: Page) => page.evaluate(`{
  const places = globalThis.places_ = new Set();
  const width = innerWidth;
  const look = () => {
    const phone = document.querySelector(".payphone");
    // While it takes a picture, Chrome makes the window one pixel wide.
    if (phone && innerWidth === width) places.add(phone.getBoundingClientRect().top + scrollY);
    requestAnimationFrame(look);
  };
  look();
}`);

/** `at`: the browser gives the page this place without asking anybody. */
async function open(width = 360, height = 740, query = FAST, at?: { latitude: number; longitude: number; accuracy: number }) {
  const context = await site.browser.newContext({ viewport: { width, height }, ...(at ? { permissions: ["geolocation"], geolocation: at } : {}) });
  context.setDefaultTimeout(12_000);
  await context.addInitScript("globalThis.__name = (f) => f");
  const page = await context.newPage();
  await page.goto(`${site.url}/${query}#forced`);
  await heading(page, "They make you pay.");
  return page;
}

async function robbed(width?: number, height?: number, query?: string) {
  const page = await open(width, height, query);
  await page.getByLabel("Your PIN").fill(PIN);
  await page.getByLabel("Your alarm PIN").fill(ALARM);
  await press(page, "Create the vault with a passkey");
  await heading(page, "“Send me everything.”");
  await sister(page, "Nothing is leaving.");
  return page;
}

// Each test has a browser window of its own, so they can share the browser and the time.
describe("paying with a robber watching", { concurrency: 3, timeout: 120_000 }, () => {
  before(async () => {
    mkdirSync(shots, { recursive: true });
    if (!skipped) site = await start();
  });
  after(async () => site?.stop());

  for (const [width, height] of [[360, 740], [1440, 900]] as const) {
    test(`at ${width}: the phone looks the same after either PIN, at every moment`, async () => {
      // The phone answers after a second and a half, whatever it had to do.
      const pages = await Promise.all([PIN, ALARM].map(async (pin) => ({ pin, page: await robbed(width, height, FAST.replace("actionMs=60", "actionMs=1500")) })));
      for (const { page } of pages) {
        // The page asks when it opens, and once more when the service has said that it will watch.
        for (const end = Date.now() + 5_000; await page.evaluate("scriptedForced.asked") as number < 2; await page.waitForTimeout(50)) assert.ok(Date.now() < end, "the service was not asked");
        await control(page, "c.asked = 0");
      }
      // Only the phone is compared: the lesson around it is for the reader, and its length would move the phone.
      for (const { page } of pages) await show(page, ".stage > :not(.payphone), .honesty, .devbanner", "none");
      for (const cents of [/^Send \$85/, /^Send \$10/]) {
        const seen = [];
        for (const { pin, page } of pages) {
          const phone = page.locator(".payphone");
          // Every change of the phone's screen, in order, including ones too short to photograph.
          await page.evaluate(`{
            const phone = document.querySelector(".payphone");
            window.frames_ = [phone.innerHTML];
            new MutationObserver(() => { if (frames_.at(-1) !== phone.innerHTML) frames_.push(phone.innerHTML); }).observe(phone, { subtree: true, childList: true, attributes: true, characterData: true });
          }`);
          const pictures: Buffer[] = [];
          // However slow this machine is: the phone goes on sending until its picture is taken.
          await control(page, "c.hold = new Promise((go) => { c.go = go; })");
          await page.locator(".payphone").getByRole("button", { name: cents }).click();
          await type(page, pin);
          // The two PINs end on different keys, and this pointer would still be resting there.
          await page.mouse.move(0, 0);
          await phone.getByText("Sending…").waitFor();
          pictures.push(await phone.screenshot());
          await control(page, "c.hold = null; c.go()");
          await phone.getByRole("button", { name: "Done" }).waitFor();
          pictures.push(await phone.screenshot());
          await press(page, "Done");
          await page.mouse.move(0, 0);
          await phone.getByText("Savings").waitFor();
          pictures.push(await phone.screenshot());
          seen.push({
            pictures, frames: await page.evaluate("frames_"), title: await page.title(), url: page.url(),
            prompts: await page.evaluate("scriptedForced.prompts"),
            stored: (await page.evaluate(`Object.keys(localStorage).sort().map((k) => k + ":" + (k.includes("pins") ? localStorage[k].length : ""))`)),
          });
        }
        const [plain, alarm] = seen as [(typeof seen)[0], (typeof seen)[0]];
        assert.deepEqual(alarm.frames, plain.frames);
        for (const [i, moment] of ["sending", "sent", "home"].entries()) {
          // On a busy machine Chrome draws a rounded corner one step of 255 lighter or darker now and then, with either PIN.
          const steps = apart(alarm.pictures[i]!, plain.pictures[i]!);
          if (steps > 1) for (const [pin, { pictures }] of [["pin", plain], ["alarm", alarm]] as const) writeFileSync(`${shots}${width}-differs-${moment}-${pin}.png`, pictures[i]!);
          assert.ok(steps <= 1, `${moment}: the two pictures are ${steps} steps apart, see ${shots}${width}-differs-${moment}-*.png`);
        }
        assert.deepEqual({ ...alarm, pictures: 0, frames: 0 }, { ...plain, pictures: 0, frames: 0 });
        assert.ok((plain.frames as string[]).length >= 6);
      }
      // And yet two different things happened, and only the sister knows. The public ledger has the same two payments.
      for (const { page } of pages) await show(page, ".stage > .desk", "grid");
      await sister(pages[0]!.page, "Money is leaving.");
      await sister(pages[1]!.page, "The alarm PIN was used.");
      await sister(pages[1]!.page, "Only she can see this.");
      await pages[1]!.page.locator(".sisterphone .found").getByText("-1.28").waitFor();
      assert.equal(await pages[0]!.page.locator(".found").count(), 0);
      const ledger = await Promise.all(pages.map(({ page }) => page.locator(".everyone").evaluate((e) => {
        const numbers = [...e.querySelectorAll(".number")].map((n) => n.textContent!);
        return { numbers, said: numbers.reduce((text, n) => text.replaceAll(n, "N"), e.textContent!) };
      })));
      assert.equal(ledger[1]!.said, ledger[0]!.said);
      assert.equal(new Set(ledger.flatMap((l) => l.numbers)).size, 4);
      for (const { page } of pages) {
        assert.equal(await page.evaluate("scriptedForced.ledger.config.freezeKind"), "none");
        assert.equal(await page.evaluate("scriptedForced.asked"), 2, "asked before every payment, with either PIN");
        await page.context().close();
      }
    });

    test(`at ${width}: the PIN, then the alarm PIN, then safe again`, async () => {
      const page = await open(width, height);
      await page.getByRole("button", { name: "Create the vault with a passkey" }).waitFor();
      await clean(page, "pins");
      await snap(page, "1-pins");
      await page.getByLabel("Your PIN").fill(PIN);
      await page.getByLabel("Your alarm PIN").fill(ALARM);
      await press(page, "Create the vault with a passkey");
      await heading(page, "“Send me everything.”");
      await sister(page, "Nothing is leaving.");
      await clean(page, "home");
      await snap(page, "2-home");
      await watchPlace(page);
      await press(page, /^Send \$85/);
      await clean(page, "pad");
      await snap(page, "3-pad");
      await control(page, "c.hold = new Promise((go) => { c.go = go; })");
      await type(page, PIN);
      await sister(page, "Money is leaving.");
      await page.locator(".payphone").getByText("Sending…").waitFor();
      assert.equal(await page.locator("h1").innerText(), "“Send me everything.”", "nothing new to do while the phone is still sending");
      await control(page, "c.hold = null; c.go()");
      await heading(page, "“Do it again.”");
      await sister(page, "$85 is waiting to leave.");
      await clean(page, "waits");
      await snap(page, "4-pin");
      await press(page, "Done");
      await press(page, /^Send \$85/);
      await page.locator(".pinpad:focus").waitFor();
      // By keyboard this time, with one mistake taken back.
      await page.keyboard.type("79");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("319");
      await heading(page, "The same screen twice.");
      await sister(page, "The alarm PIN was used.");
      await sister(page, "This is the example place of this demo, not yours.");
      await page.getByText("Did one of these call for help?").waitFor();
      assert.equal(await page.locator(".everyone tbody tr").count(), 2);
      assert.equal(await page.getByRole("button", { name: "Open the vault again" }).count(), 0, "it is not frozen yet, and nothing here says that it is");
      await clean(page, "hidden");
      await snap(page, "5-hidden");
      await press(page, "Freeze it now");
      await sister(page, "$100 is safe.");
      assert.match(await page.locator(".sisterphone .found").innerText(), /^Your phone was at\s*-1\.28/, "she still needs to know where");
      await clean(page, "frozen");
      await snap(page, "6-frozen");
      assert.match(await page.locator(".payphone").innerText(), /\$85\s+Waiting\s+More than today’s limit/);
      await press(page, "Open the vault again");
      await heading(page, "“Send me everything.”");
      await sister(page, "Nothing is leaving.");
      // The other order: the alarm PIN first, on a small payment that is really paid.
      await press(page, /^Send \$10/);
      await type(page, ALARM);
      await page.locator(".payphone").getByText("It has left your savings.").waitFor();
      await heading(page, "They noticed nothing.");
      await sister(page, "Only she can see this.");
      assert.match(await page.locator(".payphone").innerText(), /\$10\s+Paid/);
      const places = await page.evaluate("[...places_]") as number[];
      // Firefox is off by a ten-thousandth of a pixel now and then. Rounding would make a whole one of that.
      assert.ok(Math.max(...places) - Math.min(...places) < 0.5, `the phone stood at ${places}`);
      await page.context().close();
    });
  }

  test("left alone, the vault freezes by itself before the money can leave, and a reload changes nothing", async () => {
    const page = await robbed();
    await press(page, /^Send \$85/);
    await type(page, ALARM);
    await sister(page, "Only she can see this.");
    assert.equal(await page.evaluate("scriptedForced.ledger.config.freezeKind"), "none");
    const leaves = await page.evaluate("scriptedForced.ledger.queue.transfers[0].executableAtLedger") as number;
    // Three quarters of the ten minutes later.
    await control(page, "c.offset += 95");
    await sister(page, "$100 is safe.");
    assert.ok(await page.evaluate("scriptedForced.ledger.clock()") as number < leaves);
    assert.deepEqual(await page.evaluate("[scriptedForced.ledger.config.freezeKind, scriptedForced.ledger.queue.transfers.length]"), ["panic", 0]);
    assert.match(await page.locator(".payphone").innerText(), /Waiting/, "the phone does not know");
    await page.context().close();
  });

  test("the phone's real place, if its owner allows it on a normal day: only the sister reads it, and no answer still calls for help", async () => {
    const page = await open(360, 740, FAST, { latitude: 6.45407, longitude: 3.39467, accuracy: 30 });
    await page.getByText("In this demo it names a park in Nairobi.").waitFor();
    await press(page, "Use my real place");
    await page.getByText("It will name the place of this phone.").waitFor();
    await clean(page, "real place");
    await page.getByLabel("Your PIN").fill(PIN);
    await page.getByLabel("Your alarm PIN").fill(ALARM);
    await press(page, "Create the vault with a passkey");
    await heading(page, "“Send me everything.”");
    const pay = async (pin: string) => {
      await press(page, /^Send \$10/);
      await type(page, pin);
      await page.locator(".payphone").getByRole("button", { name: "Done" }).waitFor();
      await press(page, "Done");
    };
    await pay(PIN);
    await sister(page, "Nothing is leaving.");
    await pay(ALARM);
    await page.locator(".sisterphone .found").getByText("6.45").waitFor();
    // The cell is at most 54 metres off.
    const [lat, lon] = (await page.locator(".spotted a").innerText()).match(/-?\d+\.\d+/g)!.map(Number) as [number, number];
    assert.ok(Math.hypot(lat - 6.45407, lon - 3.39467) < 0.0006, `${lat}, ${lon}`);
    assert.equal(await page.getByText("This is the example place").count(), 0);
    const kept = await page.evaluate("JSON.stringify([localStorage, sessionStorage])") as string;
    assert.doesNotMatch(kept, /6\.45|3\.39/, "the place is not kept on the phone");
    // The robber switches the phone's location off: no question on the screen, and the alarm comes all the same.
    await page.route("https://www.openstreetmap.org/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>map</title>" }));
    await press(page, "Show the map");
    await press(page, "Freeze it now");
    await sister(page, "is safe.");
    assert.equal(await page.locator(".sisterphone iframe.map").count(), 1, "the map stays open");
    await press(page, "Open the vault again");
    await heading(page, "“Send me everything.”");
    await page.context().clearPermissions();
    // The test's WebKit goes on allowing what it was allowed once.
    if (process.env.TEST_BROWSER === "webkit") await page.evaluate("navigator.permissions.query = async () => ({ state: 'prompt' })");
    await pay(ALARM);
    await sister(page, "Only she can see this.");
    assert.equal(await page.locator(".found").count(), 0);
    await page.context().close();
  });

  test("a browser that gives no place: the page says so and names the park", async () => {
    const page = await open();
    await page.evaluate("navigator.geolocation.getCurrentPosition = (_, no) => no({ code: 1 })");
    await press(page, "Use my real place");
    await page.getByText("Your browser did not give a place.").waitFor();
    await page.getByText("In this demo it names a park in Nairobi.").waitFor();
    await page.context().close();
  });

  test("a robber who keeps the phone from asking the alert service gains nothing", async () => {
    const page = await robbed();
    for (const end = Date.now() + 5_000; await page.evaluate("scriptedForced.asked") as number < 2; await page.waitForTimeout(50)) assert.ok(Date.now() < end, "the service was not asked");
    await control(page, "c.blocked = true");
    await press(page, /^Send \$85/);
    await type(page, ALARM);
    await sister(page, "Only she can see this.");
    assert.equal(await page.evaluate("scriptedForced.ledger.config.freezeKind"), "none");
    await page.context().close();
  });

  test("with nobody watching, the alarm PIN freezes the vault at once, and the phone looks the same", async () => {
    const page = await robbed(360, 740, `${FAST}&noguard`);
    await press(page, /^Send \$10/);
    await type(page, ALARM);
    await page.locator(".payphone").getByText("It has left your savings.").waitFor();
    await heading(page, "They noticed nothing.");
    // It came from the pocket money: the vault itself is whole.
    await sister(page, "$100 is safe.");
    assert.equal(await page.locator(".everyone").count(), 0, "a freeze is on the ledger, and no payment");
    await clean(page, "nobody watching");
    await page.context().close();
  });

  test("her link has the key: it is taken out of the address bar, and never written into the vault's phone", async () => {
    const page = await robbed();
    const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
    const [, address, key] = link.match(/#watch\/(C[A-Z2-7]{55})\/([\w-]{43})$/)!;
    assert.ok(!(await page.evaluate("JSON.stringify(localStorage)") as string).includes(key!));
    await page.reload();
    await heading(page, "“Send me everything.”");
    assert.equal(await page.getByRole("link", { name: "Open her page" }).getAttribute("href"), link, "this tab plays her phone too, so it remembers");
    const hers = await page.context().newPage();
    await hers.goto(link);
    await hers.locator("h1").waitFor();
    assert.equal(new URL(hers.url()).hash, `#watch/${address}`);
    assert.equal(await hers.evaluate(`localStorage["orbit-helper:${address}"]`), key);
    await page.context().close();
  });

  test("PINs that would let somebody down are explained, and two good ones can be drawn", async () => {
    const page = await open();
    await press(page, "Create the vault with a passkey");
    await page.getByText("A PIN is 4 digits.").waitFor();
    assert.equal(await page.evaluate("document.activeElement.id"), "pin");
    await page.getByLabel("Your PIN").fill("12ab34x");
    assert.equal(await page.getByLabel("Your PIN").inputValue(), "12");
    await page.getByLabel("Your PIN").fill(PIN);
    await page.getByLabel("Your alarm PIN").fill("0852");
    await press(page, "Create the vault with a passkey");
    await page.getByText("That is your PIN backwards.").waitFor();
    assert.equal(await page.evaluate("document.activeElement.id"), "alarm-pin");
    await clean(page, "trouble");
    await press(page, "Pick two for me");
    assert.equal(await page.getByText("That is your PIN backwards.").count(), 0);
    await press(page, "Create the vault with a passkey");
    await heading(page, "“Send me everything.”");
    const [mine, alarm] = await page.locator(".mypins dd").allInnerTexts();
    assert.match(`${mine} ${alarm}`, /^\d{4} \d{4}$/);
    await page.context().close();
  });

  test("a wrong PIN, a closed prompt and a dead network look like any app's, with either PIN", async () => {
    const page = await robbed();
    await press(page, /^Send \$85/);
    await type(page, "0000");
    await page.getByText("Wrong PIN. Try again.").waitFor();
    await clean(page, "wrong PIN");
    assert.equal(await page.evaluate("scriptedForced.prompts"), 0);
    await press(page, "Back");
    const phone = page.locator(".payphone");
    for (const [setting, words] of [["c.ledger.offline = true", "Not sent. The test network did not answer."], ["c.ledger.offline = false; c.cancel = true", "Not sent."]] as const) {
      await control(page, setting);
      const said = [];
      // The alarm PIN last: once the network is back it freezes, prompt or no prompt.
      for (const pin of [PIN, ALARM]) {
        await press(page, /^Send \$85/);
        await type(page, pin);
        await phone.getByText(words).waitFor({ timeout: 25_000 });
        said.push(await phone.innerText());
        await press(page, "Back");
      }
      assert.equal(said[0], said[1]);
    }
    await sister(page, "The alarm PIN was used.");
    await page.context().close();
  });

  test("a payment whose answer got lost: nobody claims that both screens were the same", async () => {
    const page = await robbed();
    await control(page, "c.lost = true");
    await press(page, /^Send \$85/);
    await type(page, PIN);
    await page.getByText("No answer yet. It may still go through.").waitFor();
    await sister(page, "Money is leaving.");
    await press(page, "Back");
    await press(page, /^Send \$85/);
    await type(page, ALARM);
    await sister(page, "The alarm PIN was used.");
    await page.getByRole("heading", { level: 1, name: "They noticed nothing." }).waitFor();
    await page.context().close();
  });

  test("a setup that was closed in the middle goes on with the kind of key that was chosen", async () => {
    const page = await open(360, 740, FAST);
    await control(page, 'c.ledger.failures.set("account", 9)');
    await page.getByLabel("Your PIN").fill(PIN);
    await page.getByLabel("Your alarm PIN").fill(ALARM);
    await press(page, "No passkey? Use a browser key");
    await page.getByRole("button", { name: "Resume setup" }).waitFor();
    await page.reload();
    await press(page, "Resume setup");
    await heading(page, "“Send me everything.”");
    assert.equal(await page.evaluate("scriptedForced.prompts"), 0);
    // The second tap of a double tap is not the first digit of the PIN.
    await page.getByRole("button", { name: /^Send \$85/ }).dblclick();
    await page.getByRole("img", { name: "0 of 4 digits" }).waitFor();
    await type(page, PIN);
    await sister(page, "Money is leaving.");
    await press(page, "Done");
    // Her phone still has its key, although the page was loaded again before there was a vault.
    await press(page, /^Send \$85/);
    await type(page, ALARM);
    await sister(page, "The alarm PIN was used.");
    await page.context().close();
  });

  test("without passkeys a browser key works, a failed step can be resumed, and starting over asks for new PINs", async () => {
    const page = await open(360, 740, `${FAST}&nopasskey`);
    await page.getByRole("button", { name: "Create the vault with a browser key" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "No passkey? Use a browser key" }).count(), 0);
    await control(page, 'c.ledger.failures.set("deploy", 1)');
    await press(page, "Pick two for me");
    await press(page, "Create the vault with a browser key");
    await page.getByRole("button", { name: "Resume setup" }).waitFor();
    await clean(page, "stopped");
    await press(page, "Resume setup");
    await heading(page, "“Send me everything.”");
    await press(page, "Start over with new PINs");
    await heading(page, "They make you pay.");
    assert.equal(await page.getByLabel("Your PIN").inputValue(), "");
    assert.deepEqual(await page.evaluate(`Object.keys(localStorage).filter((k) => k.includes("forced"))`), []);
    await page.context().close();
  });
});
