/**
 * The latch on testnet, on wallets that run the exact programs of smart wallets on mainnet (same hashes). For each program:
 * a wallet with one key loses money, its owner attaches the latch, and the same key is tried again. Then the paper code, and two
 * helpers who give the wallet a new key. The wait is a minute here, so that the whole story fits; people would choose a day.
 *
 *   npx tsx scripts/latch.ts                       against the published latch (three to four minutes)
 *   npx tsx scripts/latch.ts --beside              on wallets that carry a policy already, as many on mainnet do (five to six minutes)
 *   npx tsx scripts/latch.ts --publish             also write the steps to testnet-deployment.json
 *   npx tsx scripts/latch.ts --deploy <wasm dir>   put your own build on testnet first
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  TESTNET, TestnetChain, WALLET_PROGRAMS, checkWallet, codeLedgerKey, contractIdFor, createWallet, encodePanicCode, feeKeyFromSeed, fromHex, hostUploadWasm,
  latchCodeSigner, latchOn, p256RandomScalar, randomBytes, sc, sendWithFeeKey, softwareSigner, tokenCalls, waitForTransaction, type LatchSettings, type Outcome,
} from "../sdk/src/index";
import { deploy, recorder, storedSeed, writeDeployment, type Step } from "./testnet";

const args = process.argv.slice(2);
const publishing = args.includes("--publish");
const file = new URL("../testnet-deployment.json", import.meta.url);
const recorded = () => JSON.parse(readFileSync(file, "utf8")) as { contracts: Record<string, unknown>; latch?: object };
const dollars = (n: number) => BigInt(n) * 10_000_000n;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

let net = TESTNET;
if (args.includes("--deploy")) {
  const made = await deploy(TESTNET, args[args.indexOf("--deploy") + 1]!, await feeKeyFromSeed(storedSeed("deployer")), ["latch"]);
  net = made.net;
  writeDeployment(net.contracts);
  const now = recorded();
  now.contracts["the latch"] = { id: net.contracts.latch, wasmHash: net.contracts.latchWasmHash, ...(made.tx["deploy latch"] ? { tx: made.tx["deploy latch"] } : {}) };
  writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`latch ${net.explorer}/contract/${net.contracts.latch}`);
}
const { latch } = net.contracts;
const token = net.dollar.contract;
const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
const WAIT = 12;

/** The policy that asks for one signature, exactly as wallets with these programs carry it on mainnet. */
const POLICIES: Record<string, string> = {
  c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1: "f72a11de6e2d5d2495d98fe61e04cd13544e64156a5a3be83ef8c2e403d14a94",
  f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783: "3ab60a613d8d982748c9a3aa8cbfebd5b231938b648eba94b8573dbb38020b2d",
};
async function policyOnTestnet(hash: string): Promise<string> {
  await import(new URL("./programs.mjs", import.meta.url).href);
  const deployer = await feeKeyFromSeed(storedSeed("deployer"));
  const chain = new TestnetChain({ net, fetch: (url, init) => fetch(url, init), feeKey: async () => deployer });
  const { rpc } = chain.deps;
  const wasmHash = fromHex(hash);
  if (!await rpc.alive(codeLedgerKey(wasmHash))) {
    const wasm = new Uint8Array(readFileSync(new URL(`../.cache/programs/${hash.slice(0, 8)}.wasm`, import.meta.url)));
    const out = await sendWithFeeKey(rpc, net, deployer, { type: "invoke", host: hostUploadWasm(wasm), auth: [] }, Date.now);
    if (out.status !== "sent" || await waitForTransaction(rpc, out.hash, { attempts: 40, delayMs: 2_000 }) !== "SUCCESS") throw new Error(`the policy ${hash.slice(0, 8)} was not uploaded`);
  }
  const address = contractIdFor(net.passphrase, deployer.address, wasmHash);
  if (!await chain.contractExists(address)) await chain.create(deployer, wasmHash, hash, [], "Creating the policy");
  return address;
}

/** `policy`: one the wallet carries before the latch comes. */
async function story(program: string, policy: string | null): Promise<{ program: string; policy: string | null; wallet: string; steps: Step[] }> {
  const log = recorder(net);
  const name = program.slice(0, 8) + (policy ? " with a policy" : "");
  const step = (what: string, out: Outcome, expect: "success" | number[]) => log.outcome(`${name}: ${what}`, out, expect);
  const [payer, thief, helper1, helper2] = await Promise.all([1, 2, 3, 4].map(() => feeKeyFromSeed(randomBytes(32))));
  // Wallets built with OpenZeppelin 0.5 ask the latch first and then refuse in their own words: no rule fits.
  const own = WALLET_PROGRAMS[program] === 5 ? [3002] : [];
  const MUST_WAIT = [7705, ...own];
  const FROZEN = [7704, ...own];
  const chain = new TestnetChain({ net, fetch: (url, init) => fetch(url, init), feeKey: async () => payer! });
  await chain.ensureAccount(payer!);
  await chain.outfit(payer!, [{ key: payer!, dollars: dollars(100) }, { key: thief!, dollars: 0n }, { key: helper1!, dollars: 0n }, { key: helper2!, dollars: 0n }]);
  const owner = softwareSigner(p256RandomScalar(randomBytes));
  const paper = randomBytes(16);
  const carries: Parameters<typeof createWallet>[6] = policy ? [[policy, sc.struct({ threshold: sc.u32(1) })]] : [];
  const { wallet, hash } = await createWallet(chain, payer!, randomBytes(32), program, { library: WALLET_PROGRAMS[program]!, verifiers }, owner, carries);
  log.record({ step: `${name}: A wallet that runs this program, with one key`, ok: await chain.codeHash(wallet.address) === program, expected: "success", detail: wallet.address, tx: hash });
  await chain.sendDollars(payer!, wallet.address, dollars(100));

  const on = latchOn(chain, latch, wallet);
  const verdict = async () => {
    const found = await checkWallet(wallet.address);
    return "verdict" in found ? found.verdict : null;
  };
  const says = async (what: string, kind: string) => {
    const now = await verdict();
    log.record({ step: `${name}: ${what}`, ok: now?.kind === kind, expected: "success", detail: JSON.stringify(now) });
  };
  const pay = (n: number, key = owner, twins = [tokenCalls(token).transfer(wallet.address, thief!.address, dollars(1))]) => on.pay(key, token, thief!.address, dollars(n), twins);

  await says("The wallet check says: everything, at once", "one-key");
  step("Without the latch the key sends $30 at once", await pay(30), "success");
  const settings: LatchSettings = {
    token, daily: dollars(15), delayLedgers: WAIT, codes: [latchCodeSigner(paper).publicKey, latchCodeSigner(randomBytes(16)).publicKey], helpers: [helper1!.address, helper2!.address],
  };
  step(`The owner attaches the latch, with ${policy ? "two signatures" : "one signature"}`, await on.attach(owner, settings), "success");
  await says("The wallet check says: $15 at once", "latched");

  const small = [tokenCalls(token).transfer(wallet.address, thief!.address, dollars(1))];
  step("The same key asks for the other $70", await pay(70), MUST_WAIT);
  step("The thief takes the latch off", await on.sign(owner, on.calls.removePolicy(0, latch, policy ? 1 : 0), small), MUST_WAIT);
  step("The thief adds a key", await on.sign(owner, on.calls.addSigner(0, softwareSigner(p256RandomScalar(randomBytes))), small), MUST_WAIT);
  step("The thief replaces the wallet's code", await on.sign(owner, on.calls.upgrade(fromHex(program), wallet.address), small), MUST_WAIT);
  step("The thief lets somebody else spend it", await on.sign(owner, tokenCalls(token).approve(wallet.address, thief!.address, dollars(70), await chain.latestLedger() + 10_000), small), MUST_WAIT);
  step("$10 for lunch goes at once", await pay(10), "success");
  step("$6 more is over the day's $15", await pay(6), MUST_WAIT);
  step("The thief announces $60", await on.announce(owner, tokenCalls(token).transfer(wallet.address, thief!.address, dollars(60))), "success");

  step("Somebody types the paper code on another phone", await on.freeze(encodePanicCode(paper)), "success");
  const frozen = await on.state();
  log.record({ step: `${name}: What was waiting is gone`, ok: frozen?.frozenBy === 0 && !frozen.waiting.length, expected: "success", detail: "frozen by the paper code" });
  step("Not even $1 leaves", await pay(1, owner, []), FROZEN);

  const fresh = softwareSigner(p256RandomScalar(randomBytes));
  const plan = [on.calls.addSigner(0, fresh), on.calls.removeSigner(0, owner)];
  step("One helper votes for a new key", await on.vote(helper1!, { rescue: plan }), "success");
  step("The second helper votes for the same", await on.vote(helper2!, { rescue: plan }), "success");
  const ready = (await on.state())!.rescue!.readyAtLedger;
  while (await chain.latestLedger() <= ready) await sleep(3_000);
  step("After the wait anyone adds the new key", await on.finish(plan[0]!), "success");
  step("and removes the stolen one", await on.finish(plan[1]!), "success");
  step("The new key pays $5", await pay(5, fresh), "success");
  const old = await pay(1, owner, []);
  log.record({ step: `${name}: The stolen key is worth nothing`, ok: old.status !== "accepted", expected: "refused", detail: old.status });
  const left = await chain.dollars(wallet.address);
  log.record({ step: `${name}: What is left`, ok: left === dollars(55), expected: "success", detail: `$${left / 10_000_000n} of $70 since the latch: $10 for the thief, $5 for the owner` });
  return { program, policy, wallet: wallet.address, steps: log.steps };
}

const only = args.find((a) => /^[0-9a-f]{8}$/.test(a));
const beside = args.includes("--beside");
const programs = Object.keys(beside ? POLICIES : WALLET_PROGRAMS).filter((p) => !only || p.startsWith(only));
const policies: Array<string | null> = [];
for (const p of programs) policies.push(beside ? await policyOnTestnet(POLICIES[p]!) : null);
const done = await Promise.allSettled(programs.map((p, i) => story(p, policies[i]!)));
const stories = done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
for (const d of done) if (d.status === "rejected") console.log(`FAIL ${(d.reason as Error).message}`);
const steps = stories.flatMap((s) => s.steps);
const failed = steps.filter((s) => !s.ok).length + (done.length - stories.length);
console.log(`${steps.length - steps.filter((s) => !s.ok).length}/${steps.length} passed on ${stories.length} of ${programs.length} programs`);
if (publishing && !failed && !only) {
  const slim = ({ step, expected, tx, code }: Step) => ({ step, expected, ...(code ? { code } : {}), ...(tx ? { tx } : {}) });
  const wallets = stories.map((s) => ({ program: s.program, ...(s.policy ? { policy: s.policy, policyCode: POLICIES[s.program] } : {}), wallet: s.wallet, steps: s.steps.map(slim) }));
  const before = recorded();
  writeFileSync(file, `${JSON.stringify({ ...before, latch: { ...before.latch, delayLedgers: WAIT, [beside ? "besideAPolicy" : "wallets"]: wallets } }, null, 2)}\n`);
  console.log("wrote testnet-deployment.json");
}
process.exit(failed ? 1 : 0);
