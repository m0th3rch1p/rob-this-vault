/**
 * Stellar TEST NETWORK only. Runs the whole story headless through the same engine the web app
 * uses, with software keys, then tries the attacks the page does not show.
 *
 *   npm run testnet                                  against the published contracts
 *   npm run testnet -- --deploy <wasm dir>           upload your own build first
 *   npm run testnet -- --deploy <wasm dir> --publish also write testnet-deployment.json
 *
 * Without --publish nothing in the repository changes. Keys are throwaway, stored in
 * ~/.config/orbit-vault/ and never printed.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  AUTH_LIFETIME_LEDGERS, DEMO, P256_N, RecordStore, Rpc, STROOPS_PER_CENT, TESTNET, TestnetChain,
  authPayloadScVal, diagnosticSignatureFailure, fromBase64, codeLedgerKey, constructorArgs, contractErrorCode, contractIdFor, createEngine,
  encodeInvocation, extendEntry, feeKeyFromSeed, fromHex, hostCreateContract, hostInvoke, hostUploadWasm, memoryStorage,
  backupKey, backupSigner, panicSigner, p256PublicKey, p256RandomScalar, p256Sign, randomNonce, recoveryChallenge, sendWithFeeKey, signCall, simulateCall,
  softwareSigner, toHex, toNative, tokenCalls, unsignedEnvelope, utf8, vaultCalls, waitForTransaction,
  type ActionId, type AuthEntry, type ChainPort, type EngineDeps, type FeeKey, type InvokeContract, type Operation,
  type Outcome, type SignedCall, type Simulation, type VaultKey, type VaultNetwork, type VaultRecord, type VaultSigner,
} from "../sdk/src/index";

export interface Step {
  step: string;
  ok: boolean;
  expected: "success" | "refused";
  code?: number;
  detail: string;
  tx?: string;
}

export interface Run {
  net: VaultNetwork;
  steps: Step[];
  demoVault: string;
}

const xlm = (stroops: number | bigint) => (Number(stroops) / 1e7).toFixed(0);
const random = (n: number) => new Uint8Array(randomBytes(n));

/** What the network says to a P-256 signature from before the current epoch. */
export function staleSignature(sim: Simulation): boolean {
  return !!sim.error && contractErrorCode(sim.error) === null && sim.error.includes("Error(Auth, InvalidAction)")
    && diagnosticSignatureFailure((sim.events ?? []).map(fromBase64));
}

export function recorder(net: VaultNetwork) {
  const steps: Step[] = [];
  function record(given: Step): void {
    // A refusal with no transaction was only simulated, and the published evidence has to say so.
    const simulated = given.expected === "refused" && !given.tx && !given.detail.includes("(in simulation)");
    const step = simulated ? { ...given, detail: `${given.detail} (in simulation)` } : given;
    steps.push(step);
    console.log(`${step.ok ? "PASS" : "FAIL"} ${step.step}: ${step.detail}${step.tx ? ` [${net.explorer}/tx/${step.tx}]` : ""}`);
  }
  /** `expect`: "success", or the contract error codes that count. */
  function outcome(step: string, out: Outcome, expect: "success" | number[], note = ""): void {
    const tx = out.status !== "problem" && out.proof.kind === "ledger" ? out.proof.hash : undefined;
    const got = out.status === "accepted" ? `accepted, fee paid by ${out.sponsoredBy}`
      : out.status === "refused" ? `refused #${out.code} ${out.name}${out.proof.kind === "simulation" ? " (in simulation)" : " (on the ledger)"}`
        : `${out.reason}: ${out.detail}`;
    const ok = expect === "success" ? out.status === "accepted" : out.status === "refused" && expect.includes(out.code);
    record({
      step, ok, expected: expect === "success" ? "success" : "refused",
      ...(out.status === "refused" ? { code: out.code } : {}),
      detail: note ? `${got}; ${note}` : got, ...(tx ? { tx } : {}),
    });
  }
  return { steps, record, outcome };
}

export interface StoryOptions {
  net: VaultNetwork;
  /** A chain for this vault's storage. Tests and local networks replace it. */
  chain?(store: RecordStore): ChainPort & TestnetChain;
}

export function engineFor(options: StoryOptions) {
  const store = new RecordStore(memoryStorage());
  const chain = options.chain?.(store) ?? new TestnetChain({
    net: options.net,
    fetch: (url, init) => fetch(url, init),
    feeKey: () => feeKeyFromSeed(fromHex(store.get()!.feeSeed)),
    channelsKeys: {
      get: async () => store.get()?.channelsKey ?? null,
      set: async (channelsKey) => store.set({ ...store.get()!, channelsKey }),
    },
  });
  const deps: EngineDeps = {
    net: options.net, store, chain, random,
    passkeys: { available: async () => false, create: () => Promise.reject(new Error("no passkeys here")), signer: () => { throw new Error("no passkeys here"); } },
    now: () => Date.now(),
    schedule: () => () => {},
  };
  return { engine: createEngine(deps), store, chain };
}

/** Creation is resumable: a slow step on a busy network is simply run again. */
async function createVault(engine: ReturnType<typeof createEngine>, log: ReturnType<typeof recorder>, step: string): Promise<void> {
  let out = await engine.create("browser-key");
  for (let tries = 1; tries < 4 && out.status === "problem" && out.retryable; tries++) {
    console.log(`  ${out.detail} Trying again.`);
    out = await engine.create("browser-key");
  }
  log.outcome(step, out, "success");
  if (engine.getState().phase !== "ready") throw new Error("there is no vault to test");
}

/** Wait until the ledger reaches `target`. */
async function waitForLedger(chain: ChainPort, target: number): Promise<void> {
  for (;;) {
    const latest = await chain.latestLedger();
    if (latest >= target) return;
    console.log(`  waiting for ledger ${target}, ${target - latest} to go`);
    await new Promise((done) => setTimeout(done, Math.min(target - latest, 6) * 1_000));
  }
}

export async function story(options: StoryOptions, log: ReturnType<typeof recorder>): Promise<string> {
  const { engine, chain } = engineFor(options);
  await createVault(engine, log, "Create the vault, check its setup, add 100 test dollars");
  const view = () => engine.getState().vault!;
  console.log(`  vault ${view().address}`);

  const act = async (label: string, action: ActionId, expect: "success" | number[], input?: { panicCode: string }, note?: () => string) => {
    const out = await engine.attempt(action, input);
    log.outcome(label, out, expect, note?.());
    return out;
  };
  const balance = () => `balance $${(view().balanceCents / 100).toFixed(2)}`;
  const check = (step: string, ok: boolean, detail: string) => log.record({ step, ok, expected: "success", detail });

  await act("Thief buys a $10 coffee", "buy-coffee", "success", undefined, balance);
  await act("Thief takes $85", "drain-now", [134], undefined, balance);
  await act("Thief approves an allowance", "approve-allowance", [135]);
  await act("Thief queues new guardians", "swap-guardians", "success");
  await act("Thief queues a higher limit", "raise-limit", "success");
  await act("Thief queues the $85", "queue-drain", "success", undefined, () => `${view().queue.length} waiting`);
  await act("Victim enters the panic code", "panic-freeze", "success", { panicCode: engine.getState().panicCode! });
  check("The queued theft is gone and the vault is frozen", view().queue.length === 0 && view().freeze === "panic",
    `${view().queue.length} waiting, freeze ${view().freeze}`);
  await act("Thief spends while frozen", "thief-spend-frozen", [107]);
  await act("Victim starts recovery with two guardians", "start-recovery", "success");
  await act("Thief tries to veto the recovery", "thief-veto", [137]);
  await act("Finishing early is refused", "finalize-recovery", [114]);
  await waitForLedger(chain, view().recovery!.executableAtLedger + 1);
  await act("Recovery finishes", "finalize-recovery", "success");
  check("The old key is revoked and the vault is open", view().originalOwnerRevoked && view().freeze === "none",
    `revoked ${view().originalOwnerRevoked}, freeze ${view().freeze}`);
  // The old key's rule is gone: either OpenZeppelin or the vault says so.
  await act("The old key can no longer spend", "buy-coffee", [106, 3000, 3002, 3003, 3016]);
  await act("The new phone spends $5", "new-owner-spend", "success", undefined, balance);
  check("Stolen: the coffee. Saved: the rest", view().balanceCents === 8_500, `${balance()} after $10 stolen and $5 spent by the owner`);
  return view().address;
}

/**
 * The round the thief wins: nobody presses panic and the delay runs out. Started first and
 * finished last, so that the ten-minute wait passes while the other steps run.
 */
export async function collectScenario(options: StoryOptions, log: ReturnType<typeof recorder>): Promise<() => Promise<void>> {
  const { engine, chain } = engineFor(options);
  await createVault(engine, log, "Vault for the unanswered theft");
  log.outcome("Thief queues the $85 and nobody answers", await engine.attempt("queue-drain"), "success");
  log.outcome("Collecting before the delay is refused", await engine.attempt("collect-drain"), [114]);
  return async () => {
    const item = engine.getState().vault!.queue.find((q) => q.kind === "transfer");
    if (!item) throw new Error("the queued transfer is not there");
    await waitForLedger(chain, item.executableAtLedger + 1);
    log.outcome("After the delay the thief collects: this round is lost", await engine.attempt("collect-drain"), "success");
    // The public servers can lag a few seconds behind the ledger that paid the thief.
    let left = engine.getState().vault!.balanceCents;
    for (let tries = 0; left !== 1_500 && tries < 10; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      await engine.refresh();
      left = engine.getState().vault!.balanceCents;
    }
    log.record({ step: "Without the panic code the $85 is gone", ok: left === 1_500, expected: "success", detail: `balance $${(left / 100).toFixed(2)}` });
  };
}

/** Attacks the page does not show, on a second vault. */
export async function attacks(options: StoryOptions, log: ReturnType<typeof recorder>): Promise<void> {
  const { engine, store, chain } = engineFor(options);
  await createVault(engine, log, "Second vault for the other attacks");
  const r = store.get() as VaultRecord;
  const vault = r.vault!;
  const { net } = options;
  const calls = vaultCalls(vault);
  const token = tokenCalls(net.dollar.contract);
  const owner = softwareSigner(fromHex(r.ownerScalar!));
  const thief = (await feeKeyFromSeed(fromHex(r.thiefSeed))).address;
  const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
  const saved = (seed: string) => backupSigner(fromHex(seed));
  const rule = async (role: string, args?: unknown[]) => {
    const found = (await chain.readRules(vault)).find((x) => x.role === role
      && (!args || args.every((a, i) => String(a instanceof Uint8Array ? toHex(a) : a) === String(x.args[i] instanceof Uint8Array ? toHex(x.args[i] as Uint8Array) : x.args[i]))));
    if (!found) throw new Error(`no ${role} rule`);
    return found.id;
  };
  const request = async (call: InvokeContract, signers = [owner], ruleId?: number): Promise<SignedCall> => ({
    vault, call, signers, verifiers, ruleId: ruleId ?? await rule("Owner"), epoch: await chain.readEpoch(vault),
    twins: [token.transfer(vault, thief, 1n), calls.setFrozen(true)],
  });
  const attempt = async (step: string, expect: "success" | number[], call: InvokeContract, signers = [owner], ruleId?: number) => {
    const out = await chain.call(await request(call, signers, ruleId));
    log.outcome(step, out, expect);
    return out;
  };
  const ten = 1_000n * STROOPS_PER_CENT;

  {
    // A thief holding the phone signs ahead: before the freeze, and again during it. Neither
    // signature may be worth anything once the owner has the vault back.
    const deps = chain.deps;
    const spend = token.transfer(vault, thief, 1n * STROOPS_PER_CENT);
    // Long-lived, so that expiry cannot be the reason for a refusal.
    const presign = async () => signCall(deps, await request(spend), spend, randomNonce(random), await chain.latestLedger() + 7 * 17_280);
    const before = await presign();
    const control = await simulateCall(deps, spend, before);
    if (control.error) throw new Error(`the pre-signed transfer was not valid to begin with: ${control.error.slice(0, 120)}`);
    await attempt("Panic freeze with the freeze key", "success", calls.setFrozen(true), [panicSigner(fromHex(r.panicSeed))], await rule("Freeze"));
    const during = await presign();
    // The vault's own refusal shows that this signature verifies for now.
    const frozen = await simulateCall(deps, spend, during);
    const frozenCode = frozen.error ? contractErrorCode(frozen.error) : null;
    log.record({
      step: "A transfer signed during the freeze is refused while frozen", ok: frozenCode === 107, expected: "refused",
      ...(frozenCode === null ? {} : { code: frozenCode }),
      detail: frozen.error ? `refused #${frozenCode} (in simulation)` : "ACCEPTED",
    });
    const recovery = saved(r.recoverySeed);
    {
      // The recovery key's own signature with one byte changed, next to a good one from the phone.
      const forged: VaultSigner = { ...recovery, sign: async (digest) => { const s = await recovery.sign(digest); s[4_000]! ^= 1; return s; } };
      const call = calls.setFrozen(false);
      const input = await request(call, [owner, forged], await rule("Unfreeze", [recovery.publicKey]));
      const sim = await simulateCall(deps, call, await signCall(deps, input, call, randomNonce(random), await chain.latestLedger() + 100));
      log.record({
        step: "A damaged post-quantum signature is refused", ok: staleSignature(sim), expected: "refused",
        detail: sim.error ? "ML-DSA-65 verification failed: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier" : "ACCEPTED",
      });
    }
    await attempt("Owner and the recovery key unfreeze", "success", calls.setFrozen(false), [owner, recovery], await rule("Unfreeze", [recovery.publicKey]));
    for (const [step, entry] of [
      ["A transfer signed before the freeze is refused afterwards", before],
      ["A transfer signed while frozen is refused afterwards", during],
    ] as const) {
      const sim = await simulateCall(deps, spend, entry);
      const stale = staleSignature(sim);
      log.record({
        step, ok: stale, expected: "refused",
        detail: !sim.error ? "ACCEPTED" : stale
          ? "the signature no longer verifies: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier"
          : `failed for another reason: ${sim.error.slice(0, 120)}`,
      });
    }
    await attempt("A fresh signature for the same transfer works", "success", spend);
  }

  await attempt("Burning the dollars is refused", [135], token.burn(vault, ten));

  {
    // The same signature with s replaced by n - s: valid ECDSA, but not what the network accepts.
    const deps = chain.deps;
    const input = await request(token.transfer(vault, thief, 1n));
    const [good] = await signCall(deps, input, input.call, 7n, await chain.latestLedger() + 100) as [AuthEntry];
    const payload = toNative(good.credentials!.signature) as { signers: Record<string, Uint8Array> };
    const low = Object.values(payload.signers)[0]!;
    const s = P256_N - BigInt(`0x${toHex(low.slice(32))}`);
    const signature = new Uint8Array([...low.slice(0, 32), ...fromHex(s.toString(16).padStart(64, "0"))]);
    const bad: AuthEntry = {
      ...good,
      credentials: { ...good.credentials!, signature: authPayloadScVal([{ verifier: verifiers.p256, publicKey: owner.publicKey, signature }], [input.ruleId]) },
    };
    const sim = await simulateCall(deps, input.call, [bad]);
    log.record({
      step: "A high-S signature is refused", ok: !!sim.error, expected: "refused",
      detail: sim.error ? `refused: ${/Error\([^)]*\)/.exec(sim.error)?.[0] ?? "host error"}` : "ACCEPTED",
    });
  }

  await attempt("First $10 payment", "success", token.transfer(vault, thief, ten));
  await attempt("A second $10 the same day is refused (limit is $15)", [134], token.transfer(vault, thief, ten));

  await attempt("Thief queues $85", "success", calls.queueTransfer(net.dollar.contract, thief, DEMO.drain));
  const first = (await chain.readQueue(vault)).transfers[0]!;
  await attempt("Running it before the delay is refused", [114], calls.executeTransfer(first.id), [], 0);
  await attempt("Owner cancels it", "success", calls.cancelQueued(first.id));
  await attempt("The cancelled transfer cannot run", [138], calls.executeTransfer(first.id), [], 0);
  await attempt("Draining directly after the cancel is refused", [134], token.transfer(vault, thief, DEMO.drain));

  const startRecovery = async (step: string, initiator: Parameters<typeof calls.initiateRecovery>[0], signers: VaultSigner[], ruleId: number) => {
    const scalar = p256RandomScalar(random);
    const newOwner: VaultKey = { kind: "p256", publicKey: p256PublicKey(scalar) };
    const proof = p256Sign(recoveryChallenge(vault, newOwner), scalar);
    await attempt(step, "success", calls.initiateRecovery(initiator, newOwner, proof), signers, ruleId);
  };

  // No panic: the owner may veto alone, but instant spending stops for one transfer delay.
  await startRecovery("Recovery starts with the recovery key", { type: "RecoveryKey" }, [saved(r.recoverySeed)], await rule("Recovery"));
  await attempt("Owner alone vetoes it", "success", calls.vetoRecovery());
  await attempt("Spending right after a solo veto is refused", [134], token.transfer(vault, thief, 1n * STROOPS_PER_CENT));

  // Owner plus the third guardian ends a recovery that the other two started.
  await startRecovery("Recovery starts with two guardians", { type: "Guardians", i: 0, j: 1 },
    [saved(r.guardianSeeds[0]), saved(r.guardianSeeds[1])], await rule("Guardians", [0, 1]));
  const third = saved(r.guardianSeeds[2]);
  await attempt("Owner and the third guardian veto it together", "success",
    calls.vetoRecoveryCosigned(third.publicKey), [owner, third], await rule("Unfreeze", [third.publicKey]));

  await attempt("The panic key cannot move money", [103, 3002, 3016], token.transfer(vault, thief, 1n), [panicSigner(fromHex(r.panicSeed))], await rule("Freeze"));
}

// ---- deployment ----------------------------------------------------------------

const keyDir = join(homedir(), ".config", "orbit-vault");

export function storedSeed(name: string): Uint8Array {
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  const file = join(keyDir, name);
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  chmodSync(file, 0o600);
  return fromHex(readFileSync(file, "utf8").trim());
}

type Built = "hybrid_verifier" | "webauthn_verifier" | "smart_vault" | "latch";
const PLACES = { hybrid_verifier: "p256Verifier", webauthn_verifier: "webauthnVerifier", latch: "latch", smart_vault: null } as const;

export async function deploy(base: VaultNetwork, wasmDir: string, deployer: FeeKey, names: readonly Built[] = ["hybrid_verifier", "webauthn_verifier", "smart_vault"]): Promise<{ net: VaultNetwork; tx: Record<string, string> }> {
  const rpc = new Rpc(base.rpcUrl, (url, init) => fetch(url, init));
  // Uploading is priced by size and can pass what one transaction's fee field holds.
  const net: VaultNetwork = { ...base, maxFeeStroops: 0xffffffff, feeBumpMaxStroops: 1_000_000_000_000 };
  const tx: Record<string, string> = {};
  const balance = async (key: FeeKey) => (await rpc.account(key.address))?.balance ?? 0n;
  const fund = async (key: FeeKey) => {
    if (await rpc.account(key.address)) return;
    await fetch(`${net.friendbotUrl}?addr=${key.address}`);
    for (let i = 0; i < 10; i++) {
      if (await rpc.account(key.address)) return;
      await new Promise((done) => setTimeout(done, 2_000));
    }
    throw new Error("friendbot did not fund the account");
  };
  const send = async (key: FeeKey, operation: Operation, label: string): Promise<string> => {
    const out = await sendWithFeeKey(rpc, net, key, operation, Date.now);
    if (out.status !== "sent") throw new Error(`${label}: ${out.status === "unknown" ? "outcome unknown" : out.reason}`);
    if (await waitForTransaction(rpc, out.hash, { attempts: 40, delayMs: 2_000 }) !== "SUCCESS") throw new Error(`${label}: failed (${out.hash})`);
    console.log(`  ${label}: ${net.explorer}/tx/${out.hash}`);
    return out.hash;
  };
  /** Friendbot gives 10,000 test XLM per account: gather as many as the price needs. */
  const gather = async (need: bigint) => {
    while (await balance(deployer) < need) {
      console.log(`  deployer has ${xlm(await balance(deployer))} of ${xlm(need)} XLM, merging another friendbot account`);
      const donor = await feeKeyFromSeed(random(32));
      await fund(donor);
      await send(donor, { type: "merge", into: deployer.address }, "merge");
    }
  };

  await fund(deployer);
  const contracts = { ...net.contracts };
  for (const name of names) {
    const wasm = new Uint8Array(readFileSync(join(wasmDir, `${name}.wasm`)));
    const hash = sha256(wasm);
    const field = PLACES[name];
    if (name === "latch") contracts.latchWasmHash = toHex(hash);
    if (field) {
      const published = net.contracts[field];
      if (published && await rpc.contractCode(published) === toHex(hash)) {
        console.log(`  ${name} already deployed with this code: ${published}`);
        continue;
      }
    }
    if (!await rpc.alive(codeLedgerKey(hash))) {
      const trial = await rpc.simulate(unsignedEnvelope({
        source: deployer.address, sequence: 1n, fee: 100, validUntil: Math.floor(Date.now() / 1000) + 180,
        operation: { type: "invoke", host: hostUploadWasm(wasm), auth: [] },
      }));
      if (trial.error) throw new Error(`cannot price the upload of ${name}: ${trial.error.slice(0, 200)}`);
      const price = BigInt(trial.minResourceFee ?? 0);
      console.log(`  uploading ${name} (${wasm.length} bytes) costs about ${xlm(price)} test XLM`);
      await gather(price + price / 4n + 2_000_000_000n);
      tx[`upload ${name}`] = await send(deployer, { type: "invoke", host: hostUploadWasm(wasm), auth: [] }, `upload ${name}`);
    }
    if (!field) {
      contracts.vaultWasmHash = toHex(hash);
      continue;
    }
    const id = contractIdFor(net.passphrase, deployer.address, hash);
    if (!await rpc.contractExists(id)) {
      tx[`deploy ${name}`] = await send(deployer, {
        type: "invoke", host: hostCreateContract({ deployer: deployer.address, salt: hash, wasmHash: hash, args: [] }), auth: [],
      }, `deploy ${name}`);
    }
    contracts[field] = id;
  }
  return { net: { ...base, contracts }, tx };
}

/** Puts one of the programs from `programs.mjs` on testnet, under the hash that it has on mainnet. Most are there already. */
export async function fromMainnet({ deps: { rpc, net } }: TestnetChain, payer: FeeKey, hash: string): Promise<void> {
  if (await rpc.alive(codeLedgerKey(fromHex(hash)))) return;
  await import(new URL("./programs.mjs", import.meta.url).href);
  const wasm = new Uint8Array(readFileSync(new URL(`../.cache/programs/${hash.slice(0, 8)}.wasm`, import.meta.url)));
  const out = await sendWithFeeKey(rpc, net, payer, { type: "invoke", host: hostUploadWasm(wasm), auth: [] }, Date.now);
  if (out.status !== "sent" || await waitForTransaction(rpc, out.hash, { attempts: 40, delayMs: 2_000 }) !== "SUCCESS") throw new Error(`the program ${hash.slice(0, 8)} was not uploaded`);
}

/** A vault with real-money delays. Empty, kept only so that its configuration can be read. */
async function productionVault(net: VaultNetwork, log: ReturnType<typeof recorder>): Promise<string> {
  const { chain, store } = engineFor({ net });
  const payer = await feeKeyFromSeed(storedSeed("production-payer"));
  store.set({ feeSeed: toHex(storedSeed("production-payer")), channelsKey: null } as VaultRecord);
  await chain.ensureAccount(payer);
  const key = (name: string): VaultKey => ({ kind: "p256", publicKey: p256PublicKey(storedSeed(name)) });
  const saved = (name: string): VaultKey => ({ kind: "p256", publicKey: backupKey(storedSeed(name)) });
  const owner = key("production-owner");
  // A new vault whenever the code or a verifier changes.
  const salt = sha256(utf8(JSON.stringify([toHex(owner.publicKey), net.contracts])));
  const vault = contractIdFor(net.passphrase, payer.address, salt);
  let tx: string | undefined;
  if (!await chain.contractExists(vault)) {
    tx = await chain.deploy(payer, salt, constructorArgs({
      owner,
      verifiers: { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier },
      oracle: { oracle: net.oracle.contract, asset: net.oracle.asset, decimals: net.oracle.decimals },
      policy: { token: net.dollar.contract, instantDailyCap: DEMO.instantDailyCap, transferDelayLedgers: 17_280, recoveryDelayLedgers: 34_560 },
      protection: {
        recoveryKey: saved("production-recovery"),
        guardians: [saved("production-guardian-1"), saved("production-guardian-2"), saved("production-guardian-3")],
        freezeKeys: [saved("production-freeze")],
      },
    }));
  }
  const config = await chain.readConfig(vault);
  log.record({
    step: "A vault with production delays", expected: "success",
    ok: config.productionDelays && config.policy.transferDelayLedgers === 17_280 && config.policy.recoveryDelayLedgers === 34_560,
    detail: `${vault}: transfers wait 17280 ledgers, recovery 34560`, ...(tx ? { tx } : {}),
  });
  return vault;
}

export function writeDeployment(contracts: VaultNetwork["contracts"]): void {
  writeFileSync(new URL("../sdk/src/deployment.ts", import.meta.url), `/** Contracts on testnet. Rewritten by \`scripts/testnet.ts --publish\` and \`scripts/latch.ts --deploy\`. */
export const DEPLOYMENT = {
  p256Verifier: "${contracts.p256Verifier}",
  webauthnVerifier: "${contracts.webauthnVerifier}",
  vaultWasmHash: "${contracts.vaultWasmHash}",
  latch: "${contracts.latch}",
  latchWasmHash: "${contracts.latchWasmHash}",
};
`);
}

function publish(net: VaultNetwork, deployTx: Record<string, string>, vaults: { demo: string; production: string }, steps: Step[]): void {
  const production = steps.find((s) => s.step === "A vault with production delays")?.tx;
  const root = new URL("../", import.meta.url);
  const contracts = {
    "smart vault code": { wasmHash: net.contracts.vaultWasmHash, ...(deployTx["upload smart_vault"] ? { tx: deployTx["upload smart_vault"] } : {}) },
    "passkey verifier": { id: net.contracts.webauthnVerifier, ...(deployTx["deploy webauthn_verifier"] ? { tx: deployTx["deploy webauthn_verifier"] } : {}) },
    "software key verifier (P-256 and ML-DSA-65)": { id: net.contracts.p256Verifier, ...(deployTx["deploy hybrid_verifier"] ? { tx: deployTx["deploy hybrid_verifier"] } : {}) },
    "test dollar (USDC)": { id: net.dollar.contract, by: "Circle's, for tests" },
  };
  const file = new URL("testnet-deployment.json", root);
  // The other recorded runs (phone, separate people, allowance, history) are kept.
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { contracts?: Record<string, object> }) : {};
  const latch = before.contracts?.["the latch"];
  writeFileSync(file,
    `${JSON.stringify({ ...before, network: "testnet", date: new Date().toISOString().slice(0, 10), contracts: { ...contracts, ...(latch ? { "the latch": latch } : {}) }, vaults, vaultsMadeIn: production ? { production } : {}, steps }, null, 2)}\n`);
  writeDeployment(net.contracts);
  console.log("wrote testnet-deployment.json and sdk/src/deployment.ts");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf("--deploy");
  const wasmDir = at >= 0 ? args[at + 1] : null;
  if (wasmDir === undefined) throw new Error("--deploy needs the folder with the built wasm files");
  const publishing = args.includes("--publish");
  // Failure until proven otherwise: a run that stops half way, even silently, must not exit 0.
  process.exitCode = 1;

  let net = TESTNET;
  let deployTx: Record<string, string> = {};
  if (wasmDir) ({ net, tx: deployTx } = await deploy(TESTNET, wasmDir, await feeKeyFromSeed(storedSeed("deployer"))));
  if (!net.contracts.vaultWasmHash) throw new Error("no vault code is published yet: run with --deploy <wasm folder>");

  const log = recorder(net);
  const collect = await collectScenario({ net }, log);
  const demo = await story({ net }, log);
  // An attack run that cannot finish is a failure to report, not a reason to lose the rest of the run.
  await attacks({ net }, log).catch((e: Error) => log.record({ step: "The other attacks ran to the end", ok: false, expected: "success", detail: e.message }));
  const production = publishing ? await productionVault(net, log) : null;

  await collect();

  // Rent for the shared code, so that nobody's vault creation has to carry it.
  if (publishing) {
    const rpc = new Rpc(net.rpcUrl, (url, init) => fetch(url, init));
    const payer = await feeKeyFromSeed(storedSeed("deployer"));
    const cost = await extendEntry(rpc, net, payer, codeLedgerKey(fromHex(net.contracts.vaultWasmHash)), 45, 50_000_000_000);
    console.log(cost === null ? "  the vault code was not extended: too expensive today" : `  vault code paid for 45 days (${xlm(cost)} XLM)`);
  }

  const failed = log.steps.filter((s) => !s.ok).length;
  console.log(`${log.steps.length - failed}/${log.steps.length} passed`);
  if (publishing && !failed) publish(net, deployTx, { demo, production: production! }, log.steps);
  process.exitCode = failed || !log.steps.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
