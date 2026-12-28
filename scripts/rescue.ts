/**
 * A recovery between people who share nothing but links, on testnet. The old phone, the sister, two
 * guardians and the new phone each get their own storage and their own connection; the approvals
 * travel through the published mailbox. No key is ever handed from one to another.
 *
 *   npx tsx scripts/rescue.ts            try it
 *   npx tsx scripts/rescue.ts --publish  also write the steps to testnet-deployment.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  createRobberyEngine, freezeWithCode, memoryStorage, openGuardian, openRescue, type Outcome, type RescueView,
} from "../sdk/src/index";

const mailbox = process.env.MAILBOX ?? (JSON.parse(readFileSync(new URL("../web/push.json", import.meta.url), "utf8")) as { ORBIT_PUSH_URL: string }).ORBIT_PUSH_URL;
/** The service only takes notes from the page, which a browser always names. */
const asPage: typeof fetch = (input, init) => fetch(input, String(input).startsWith(mailbox)
  ? { ...init, headers: { ...init?.headers, Origin: "https://maweng-orbit.binasta.workers.dev" } } : init);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const began = Date.now();
const steps: Array<{ step: string; expected: "success" | "refused"; tx?: string }> = [];

function done(step: string, out: Outcome, refusal?: number): void {
  const right = refusal === undefined ? out.status === "accepted" : out.status === "refused" && out.code === refusal;
  const tx = out.status !== "problem" && out.proof.kind === "ledger" ? out.proof.hash : undefined;
  console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s ${right ? "PASS" : "FAIL"} ${step} ${tx ?? ""}${right ? "" : ` ${JSON.stringify(out)}`}`);
  if (!right) process.exit(1);
  steps.push({ step, expected: refusal === undefined ? "success" : "refused", ...(tx ? { tx } : {}) });
}
function good<T extends object>(value: T | { status: "problem"; detail: string } | null): T {
  if (value && "status" in value && value.status === "problem") {
    console.log(`FAIL ${(value as { detail: string }).detail}`);
    process.exit(1);
  }
  return value as T;
}

const oldPhone = createRobberyEngine({ storage: memoryStorage() });
done("The owner makes a vault with $100", await oldPhone.create("browser-key"));
const vault = oldPhone.getState().vault!.address;
const { panicCode, helperCodes } = oldPhone.getState();
console.log(`       vault ${vault}`);
done("The thief queues the $85", await oldPhone.attempt("queue-drain"));
done("The sister freezes it with the panic code", await freezeWithCode(vault, panicCode!));

const newPhone = openRescue(vault, { mailbox, storage: memoryStorage(), fetch: asPage });
good(await newPhone.makeKey("browser-key"));
good(await newPhone.ask([0, 2]));
const { link, check } = newPhone.state().request!;
for (const n of [0, 2]) {
  const guardian = openGuardian(link, { mailbox, fetch: asPage });
  const view = good(await guardian.look());
  if (!("check" in view) || view.check !== check) throw new Error("the numbers differ");
  const approved = good(await guardian.approve(helperCodes!.guardians[n]!));
  console.log(`       guardian ${n + 1} approved ${check}, delivered: ${"delivered" in approved && approved.delivered}`);
}
const approvals = good(await newPhone.collect()) as number[];
if (approvals.length !== 2) throw new Error(`the new phone found ${approvals.length} approvals`);
done("Two guardians approve separately and recovery starts", await newPhone.send());
done("The thief cannot veto it", await oldPhone.attempt("thief-veto"), 137);
for (;;) {
  const view = good(await newPhone.look()) as RescueView;
  if (view.recovery && view.recovery.mine && view.latestLedger > view.recovery.executableAtLedger) break;
  await pause(4_000);
}
done("The new key finishes the recovery", await newPhone.finish());
let owned = false;
for (let i = 0; i < 15 && !owned; i++) {
  owned = (good(await newPhone.look()) as RescueView).owned;
  if (!owned) await pause(2_000);
}
if (!owned) throw new Error("the new phone does not own the vault");
done("The new key pays $5", await newPhone.pay(500));
console.log(`\nThe new phone never held a key or a file of the old one. ${steps.length} steps in ${((Date.now() - began) / 1000).toFixed(0)} s.`);

if (process.argv.includes("--publish")) {
  const file = new URL("../testnet-deployment.json", import.meta.url);
  const recorded = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, `${JSON.stringify({ ...recorded, separate: { vault, steps } }, null, 2)}\n`);
}
process.exit(0);
