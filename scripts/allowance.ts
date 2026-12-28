/**
 * An allowance key on testnet: a second device that may pay one shop, up to $5 at a time and $8 a day, and
 * only while Reflector's price feed says that the test dollar is worth a dollar. Then the forced case: the owner
 * is made to hold the phone, and that phone alone freezes the vault, which also ends the allowance.
 * Takes about 12 minutes, because adding a key has to wait like any other risky change.
 *
 *   npx tsx scripts/allowance.ts            try it
 *   npx tsx scripts/allowance.ts --publish  also write the steps to testnet-deployment.json
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  STROOPS_PER_CENT, TESTNET, encodeStrKey, fromHex, p256RandomScalar, softwareSigner, tokenCalls, vaultCalls,
  type InvokeContract, type VaultSigner,
} from "../sdk/src/index";
import { engineFor, recorder } from "./testnet";

const random = (n: number) => new Uint8Array(randomBytes(n));
const net = TESTNET;
const log = recorder(net);
const { engine, store, chain } = engineFor({ net });
log.outcome("The owner makes a vault with $100", await engine.create("browser-key"), "success");
if (engine.getState().phase !== "ready") process.exit(1);

const vault = engine.getState().vault!.address;
console.log(`  vault ${vault}`);
const phone = softwareSigner(fromHex(store.get()!.ownerScalar!));
const helper = softwareSigner(p256RandomScalar(random));
const shop = encodeStrKey("contract", random(32));
const stranger = encodeStrKey("contract", random(32));
const calls = vaultCalls(vault);
const token = tokenCalls(net.dollar.contract);
const cents = (n: number) => BigInt(n) * STROOPS_PER_CENT;
const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };

async function attempt(step: string, expect: "success" | number[], call: InvokeContract, signer: VaultSigner | null, ruleId = 0): Promise<void> {
  log.outcome(step, await chain.call({
    vault, call, signers: signer ? [signer] : [], verifiers, ruleId, epoch: await chain.readEpoch(vault),
    twins: [token.transfer(vault, stranger, 1n), calls.setFrozen(true)],
  }), expect);
}
const ownerRule = (await chain.readRules(vault)).find((r) => r.role === "Owner")!.id;

await attempt("The owner asks for an allowance key", "success", calls.queueChange({
  type: "AddSession",
  grant: {
    key: { kind: "p256", publicKey: helper.publicKey }, token: net.dollar.contract, maxPerTx: cents(500), dailyCap: cents(800),
    expiresAtLedger: await chain.latestLedger() + 17_280, destinations: [shop],
  },
}), phone, ownerRule);
const [waiting] = (await chain.readQueue(vault)).changes;
if (!waiting) throw new Error("the change is not in the queue");
await attempt("Adding it before the delay is refused", [114], calls.executeChange(waiting.id), null);
for (let left = 1; left > 0;) {
  left = waiting.executableAtLedger + 1 - await chain.latestLedger();
  console.log(`  ${left} ledgers to wait`);
  if (left > 0) await new Promise((done) => setTimeout(done, Math.min(left, 12) * 5_000));
}
await attempt("After the delay the key is added", "success", calls.executeChange(waiting.id), null);
// Kept: after the freeze the vault no longer lists it.
const [allowance] = await chain.readSessionRules(vault);
if (allowance === undefined) throw new Error("the key is not in the vault");
await attempt("The allowance key pays the shop $5, checked against Reflector's price", "success", token.transfer(vault, shop, cents(500)), helper, allowance);
await attempt("Paying anyone else is refused", [120], token.transfer(vault, stranger, cents(100)), helper, allowance);
await attempt("More than $5 at a time is refused", [122], token.transfer(vault, shop, cents(501)), helper, allowance);
await attempt("More than $8 a day is refused", [123], token.transfer(vault, shop, cents(400)), helper, allowance);
await attempt("The phone alone freezes the vault", "success", calls.setFrozen(true), phone, ownerRule);
await attempt("The allowance key is dead after the freeze", [106, 107], token.transfer(vault, shop, cents(100)), helper, allowance);
await attempt("The phone alone cannot unfreeze it", [104, 135, 107], calls.setFrozen(false), phone, ownerRule);

const failed = log.steps.filter((s) => !s.ok).length;
console.log(`\n${log.steps.length - failed} as expected, ${failed} not`);
if (!failed && process.argv.includes("--publish")) {
  const file = new URL("../testnet-deployment.json", import.meta.url);
  const recorded = JSON.parse(readFileSync(file, "utf8"));
  const steps = log.steps.map(({ step, expected, code, tx }) => ({ step, expected, ...(code ? { code } : {}), ...(tx ? { tx } : {}) }));
  writeFileSync(file, `${JSON.stringify({ ...recorded, allowance: { vault, steps } }, null, 2)}\n`);
}
process.exit(failed ? 1 : 0);
