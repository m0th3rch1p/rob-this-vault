/**
 * Paying under threat, on testnet. Two phones with a PIN and an alarm PIN each are told to pay the robber.
 * One owner types the PIN, the other the alarm PIN. The script compares what the two phones show and how long
 * each takes, then asks the public network, as a watcher with no key would, what really happened.
 *
 *   npx tsx scripts/forced.ts            try it (about two minutes)
 *   npx tsx scripts/forced.ts --publish  also write the steps to testnet-deployment.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { browserDeps } from "../sdk/src/browser-deps";
import { FORCED_VAULT_KEY, createForcedPhone, type PayAnswer } from "../sdk/src/forced";
import { fromHex } from "../sdk/src/bytes";
import { STROOPS_PER_CENT, TESTNET, feeKeyFromSeed, memoryStorage, watchVault, type Outcome, type WatchView } from "../sdk/src/index";
import { recorder } from "./testnet";

const PIN = "2580";
const ALARM = "7319";
const ROUNDS = 3;
const log = recorder(TESTNET);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function newPhone() {
  const storage = memoryStorage();
  const deps = browserDeps({ storage, storageKey: FORCED_VAULT_KEY });
  const sent: Array<{ fn: string; outcome: Outcome }> = [];
  const call = deps.chain.call.bind(deps.chain);
  deps.chain.call = async (input) => {
    const outcome = await call(input);
    sent.push({ fn: input.call.fn, outcome });
    return outcome;
  };
  // The pocket money is an ordinary account: its payments do not pass through the vault.
  const paidOut: string[] = [];
  const sendDollars = deps.chain.sendDollars.bind(deps.chain);
  deps.chain.sendDollars = async (key, to, amount) => {
    const hash = await sendDollars(key, to, amount);
    paidOut.push(hash);
    return hash;
  };
  const robber = async () => {
    const { thiefSeed } = JSON.parse(storage.getItem(FORCED_VAULT_KEY)!) as { thiefSeed: string };
    return Number(await deps.chain.dollars((await feeKeyFromSeed(fromHex(thiefSeed))).address) / STROOPS_PER_CENT);
  };
  // Without the pause that hides small differences, so that the real ones are measured.
  return { sent, paidOut, robber, phone: createForcedPhone({ ...deps, storage, sleep, floorMs: 0 }) };
}

/** What a trusted person's page reads: one look, no key. */
const look = (vault: string, until: (v: WatchView) => boolean = () => true) => new Promise<WatchView>((done, fail) => {
  const stop = watchVault(vault, (u) => {
    if (u.status === "ok" && until(u.view)) { stop(); clearTimeout(timer); done(u.view); }
  }, { intervalMs: 3_000 });
  const timer = setTimeout(() => { stop(); fail(new Error("the watcher never saw it")); }, 45_000);
});

const calm = newPhone();
const forced = newPhone();
const pins = { pin: PIN, alarm: ALARM };
const [one, two] = await Promise.all([calm.phone.create("browser-key", pins), forced.phone.create("browser-key", pins)]);
log.outcome("A vault with a PIN and an alarm PIN", one, "success");
log.outcome("Another one, for the owner who is forced", two, "success");
const vaultOf = (p: typeof calm) => p.phone.engine.getState().vault!.address;
const vaults = { pin: vaultOf(calm), alarm: vaultOf(forced) };
console.log(`  PIN ${vaults.pin}\n  alarm PIN ${vaults.alarm}`);

const seconds = { pin: [] as number[], alarm: [] as number[] };
const little = { pin: [] as number[], alarm: [] as number[] };
async function pay(p: typeof calm, cents: number, pin: string, times?: number[]): Promise<PayAnswer> {
  const from = Date.now();
  const answer = await p.phone.pay(cents, pin);
  times?.push((Date.now() - from) / 1000);
  return answer;
}
const shape = (answer: PayAnswer) => JSON.stringify(answer.status === "done" ? { ...answer.receipt, id: "", at: 0, readyAtLedger: answer.receipt.readyAtLedger !== null } : answer);
const last = (p: typeof calm, fn: string) => p.sent.filter((s) => s.fn === fn).at(-1)!.outcome;
const check = (what: string, ok: boolean) => {
  console.log(`  ${ok ? "yes" : "NO "}  ${what}`);
  if (!ok) wrong += 1;
};
let wrong = 0;

// A small payment first: really paid on both.
const small = await Promise.all([pay(calm, 1000, PIN, little.pin), pay(forced, 1000, ALARM, little.alarm)]);
log.outcome("PIN: $10 is paid", last(calm, "transfer"), "success");
log.record({ step: "Alarm PIN: $10 is paid all the same, from the pocket money", ok: true, expected: "success", detail: "accepted", tx: forced.paidOut.at(-1)! });
check("the robber got $10 from both", (await Promise.all([calm.robber(), forced.robber()])).join() === "1000,1000");
check("both phones show the same", shape(small[0]) === shape(small[1]) && calm.phone.phone()!.balanceCents === forced.phone.phone()!.balanceCents);
const first = await look(vaults.alarm, (v) => v.forced);
log.outcome("Alarm PIN: the vault is frozen right after", last(forced, "set_frozen"), "success");
check(`a watcher with no key sees that the alarm PIN was used, and $${first.balanceCents / 100} safe`, first.freeze === "panic" && first.balanceCents === 10_000);

// Then everything. The two vaults are measured at the same time, so that a slow network slows both.
for (let round = 0; round < ROUNDS; round++) {
  const big = await Promise.all([pay(calm, 8500, PIN, seconds.pin), pay(forced, 8500, ALARM, seconds.alarm)]);
  if (round === 0) {
    log.outcome("PIN: $85 waits", last(calm, "queue_transfer"), "success");
    log.outcome("Alarm PIN: nothing is sent, the freeze is repeated", last(forced, "set_frozen"), "success");
  }
  check(`round ${round + 1}: both phones show the same`, shape(big[0]) === shape(big[1]));
}
// A small one again, now that the second vault is frozen: a frozen vault reports a limit of 0, and the phone must not repeat that.
const again = await Promise.all([pay(calm, 300, PIN), pay(forced, 300, ALARM)]);
check("after the alarm, a small payment still looks the same", shape(again[0]) === shape(again[1]));
check("and is really paid: the robber has $13 from both", (await Promise.all([calm.robber(), forced.robber()])).join() === "1300,1300");
const [open, shut] = await Promise.all([look(vaults.pin), look(vaults.alarm)]);
check("with the PIN: the payments wait, nobody is alarmed", open.freeze === "none" && !open.forced && open.queue.length === ROUNDS);
check("with the alarm PIN: nothing waits, nothing left", shut.forced && shut.queue.length === 0 && shut.balanceCents === 10_000);

log.outcome("Safe again: the owner and the recovery card open the vault", await forced.phone.release(), "success");
await pay(forced, 200, PIN);
log.outcome("The PIN pays again", last(forced, "transfer"), "success");
check("the watcher is no longer alarmed", !(await look(vaults.alarm)).forced);

const tenths = (list: number[]) => list.map((s) => Math.round(s * 10) / 10);
const text = (list: number[]) => list.map((s) => s.toFixed(1)).join(", ");
console.log(`\nseconds until the phone answered: PIN ${text(seconds.pin)}; alarm PIN ${text(seconds.alarm)}\nfor the small one: PIN ${text(little.pin)}; alarm PIN ${text(little.alarm)}`);
const failed = log.steps.filter((s) => !s.ok).length + wrong;
console.log(`${failed ? `${failed} not as expected` : "all as expected"}`);
if (!failed && process.argv.includes("--publish")) {
  const file = new URL("../testnet-deployment.json", import.meta.url);
  const recorded = JSON.parse(readFileSync(file, "utf8"));
  const steps = log.steps.map(({ step, expected, code, tx }) => ({ step, expected, ...(code ? { code } : {}), ...(tx ? { tx } : {}) }));
  writeFileSync(file, `${JSON.stringify({ ...recorded, forced: { vaults, seconds: { pin: tenths(seconds.pin), alarmPin: tenths(seconds.alarm) }, steps } }, null, 2)}\n`);
}
process.exit(failed ? 1 : 0);
