/**
 * Checks what this repository claims against the public ledger. No keys, nothing is sent, about a minute.
 *
 *   ./demo.sh verify
 */
import { existsSync, readFileSync } from "node:fs";
import {
  LEDGERS_PER_DAY, Rpc, TESTNET, codeLedgerKey, feeKeyFromSeed, fromHex, instanceLedgerKey, isBackupKey, liveUntil,
  toHex, TestnetChain, type VaultConfig,
} from "../sdk/src/index";
import { balanceLedgerKey, decodeBalanceEntry, decodeVaultInstance } from "../sdk/src/instance";
import { readLatch } from "../sdk/src/smart-account";
import type { Robbery } from "./robberies";
import { clues, guess, lookUp, sorted, type Demands } from "./demands";

interface Step { step: string; expected?: "success" | "refused"; tx?: string }
interface Recorded {
  contracts: Record<string, string | { id?: string; wasmHash?: string; tx?: string }>;
  vaults: { demo: string; production: string };
  steps: Step[];
  phone?: { vault: string; steps: Step[] };
  separate?: { vault: string; steps: Step[] };
  allowance?: { vault: string; steps: Step[] };
  forced?: { vaults: Record<"pin" | "alarm", string>; steps: Step[] };
  latch?: { wallets: Array<{ program: string; wallet: string; steps: Step[] }> };
  history?: Step[];
}

const recorded = JSON.parse(readFileSync(new URL("../testnet-deployment.json", import.meta.url), "utf8")) as Recorded;
let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

/** Runs `work` over a list, a few at a time: the public servers are shared. */
async function each<T>(items: T[], work: (item: T) => Promise<void>, atOnce = 6): Promise<void> {
  const rest = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let item = rest.shift(); item !== undefined; item = rest.shift()) await work(item);
  }));
}

/** Whether the transaction reached the ledger, and whether it succeeded there. */
async function onLedger(hash: string): Promise<boolean | null> {
  for (let tries = 0; tries < 5; tries++) {
    try {
      const response = await fetch(`${TESTNET.horizonUrl}/transactions/${hash}`, { signal: AbortSignal.timeout(15_000) });
      if (response.status === 404) return null;
      if (response.ok) return ((await response.json()) as { successful: boolean }).successful;
    } catch { /* asked again */ }
    await new Promise((done) => setTimeout(done, 1_000 * 2 ** tries));
  }
  throw new Error("Horizon does not answer. Try again in a few minutes.");
}

const rpc = new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init));
/** Only reads are made with it: the key is thrown away and never funded. */
const chain = new TestnetChain({
  net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: () => feeKeyFromSeed(new Uint8Array(32).fill(1)),
  channelsKeys: { get: async () => null, set: async () => {} },
});

async function transactions(title: string, steps: Array<{ step: string; tx: string; succeeds: boolean }>): Promise<void> {
  const wrong: string[] = [];
  await each(steps, async ({ step, tx, succeeds }) => {
    const found = await onLedger(tx);
    if (found !== succeeds) wrong.push(`${step} (${tx.slice(0, 8)}) ${found === null ? "is not on the ledger" : found ? "succeeded" : "failed"}`);
  });
  const good = steps.filter((s) => s.succeeds).length;
  check(title, !wrong.length, wrong.length ? wrong.join("; ") : `${good} succeeded, ${steps.length - good} rejected, as recorded`);
}

const withTx = (steps: Step[]) => steps.flatMap((s) => (s.tx ? [{ step: s.step, tx: s.tx, succeeds: s.expected !== "refused" }] : []));

async function vault(name: string, address: string, more: (config: VaultConfig) => Array<[string, boolean, string?]>): Promise<void> {
  const entry = await rpc.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [Buffer.from(instanceLedgerKey(address)).toString("base64")] });
  const xdr = entry.entries?.[0]?.xdr;
  if (!xdr) return check(`${name} exists`, false, address);
  const { wasmHash } = decodeVaultInstance(new Uint8Array(Buffer.from(xdr, "base64")));
  check(`${name} runs the published code`, wasmHash === TESTNET.contracts.vaultWasmHash, `${address.slice(0, 6)}… ${wasmHash.slice(0, 8)}…`);
  for (const [what, ok, detail] of more(await chain.readConfig(address))) check(`${name}: ${what}`, ok, detail);
}

const postQuantum = (config: VaultConfig): boolean => {
  const backups = [config.recoveryKey, ...config.guardians, ...config.freezeKeys].flatMap((k) => (k ? [k.publicKey] : []));
  return backups.length >= 5 && backups.every(isBackupKey);
};

/** Every robbed vault is read from the ledger; the transactions of a few, picked at random each time, are looked up too. */
async function robberies(): Promise<void> {
  const file = new URL("../testnet-robberies.json", import.meta.url);
  if (!existsSync(file)) return;
  const { robberies: all, unfinished } = JSON.parse(readFileSync(file, "utf8")) as { robberies: Robbery[]; unfinished: unknown[] };
  const base64 = (key: Uint8Array) => Buffer.from(key).toString("base64");
  let asRecorded = 0;
  let sameCode = 0;
  for (let i = 0; i < all.length; i += 50) {
    const part = all.slice(i, i + 50).map((r) => ({
      ...r, instance: base64(instanceLedgerKey(r.vault)), balance: base64(balanceLedgerKey(TESTNET.dollar.contract, r.vault)),
    }));
    const answer = await rpc.call<{ entries?: Array<{ key: string; xdr: string }> }>("getLedgerEntries", { keys: part.flatMap((p) => [p.instance, p.balance]) });
    const found = new Map((answer.entries ?? []).map((e) => [e.key, new Uint8Array(Buffer.from(e.xdr, "base64"))]));
    for (const p of part) {
      const instance = found.get(p.instance);
      const balance = found.get(p.balance);
      if (instance && decodeVaultInstance(instance).wasmHash === TESTNET.contracts.vaultWasmHash) sameCode += 1;
      // Seven decimals on the ledger, two in the record. Anyone may add money later, so more is not wrong.
      if (balance && decodeBalanceEntry(balance) >= BigInt(p.leftCents) * 100_000n) asRecorded += 1;
    }
  }
  const most = Math.max(...all.map((r) => r.thiefGotCents)) / 100;
  check(`${all.length} robbed vaults run the published code`, sameCode === all.length, `${sameCode} of ${all.length}`);
  check(`${all.length} robbed vaults still hold what the thief could not take`, asRecorded === all.length, `${asRecorded} of ${all.length}; the most a thief got was $${most}; ${unfinished.length} more runs did not finish`);
  const some = [...all].sort(() => Math.random() - 0.5).slice(0, 5);
  await transactions("Transactions of 5 of them, picked at random", some.flatMap((r) => [
    ...Object.entries(r.accepted).map(([step, tx]) => ({ step, tx, succeeds: true })),
    ...Object.entries(r.rejected).map(([step, tx]) => ({ step, tx, succeeds: false })),
  ]));
}

/** The robber with a stopwatch and a copy of the ledger, who guesses again here; and whoever has the key, who does not have to guess. */
async function demands(): Promise<void> {
  const file = new URL("../testnet-demands.json", import.meta.url);
  if (!existsSync(file)) return;
  const book = JSON.parse(readFileSync(file, "utf8")) as Demands;
  const { rounds } = book;
  const ledger = await lookUp(book);
  const accepted = ledger.filter((tx) => tx.successful).length;
  check(`${rounds.length} demands for $85 are on the ledger as ordinary payments`, accepted === rounds.length, `${accepted} of ${rounds.length}`);
  const right = sorted(book, ledger);
  check("The hidden alarm is in those made with the alarm PIN, and in no other", right === rounds.length, `${right} of ${rounds.length}, with the vaults' keys`);
  const blind = guess(rounds, rounds.map((r, i) => clues(r, ledger[i]!)));
  check("Without a key it cannot be told", blind.right <= blind.high, `a program that tries the seconds and every part of each transaction is right ${blind.right} times; with the answers swapped at random, ${blind.low} to ${blind.high} times`);
}

/** The latch has the published code, and each wallet it was tried on really runs the program it is said to run. */
async function latch(wallets: Array<{ program: string; wallet: string; steps: Step[] }>): Promise<void> {
  await transactions(`The latch on ${wallets.length} programs from mainnet`, wallets.flatMap((w) => withTx(w.steps)));
  const { latch: address, latchWasmHash } = TESTNET.contracts;
  check("The latch runs the published code", await rpc.contractCode(address) === latchWasmHash, `${address.slice(0, 6)}… ${latchWasmHash.slice(0, 8)}…`);
  const [codes, carried] = await Promise.all([
    Promise.all(wallets.map((w) => rpc.contractCode(w.wallet))),
    Promise.all(wallets.map((w) => readLatch(rpc, address, w.wallet))),
  ]);
  check("Its wallets run the programs with the hashes they have on mainnet", codes.every((code, i) => code === wallets[i]!.program), codes.map((c) => c?.slice(0, 8)).join(", "));
  check("Each of them still carries it", carried.every((state) => state?.settings.daily === 150_000_000n), "$15 a day");
}

async function main(): Promise<void> {
  console.log("Reading Stellar testnet. No keys are used and nothing is sent.\n");
  await transactions("The recorded story", withTx(recorded.steps));
  if (recorded.phone) await transactions("The story on a physical phone", withTx(recorded.phone.steps));
  if (recorded.separate) await transactions("The recovery between separate people", withTx(recorded.separate.steps));
  if (recorded.allowance) await transactions("The allowance key and the freeze from the phone alone", withTx(recorded.allowance.steps));
  if (recorded.forced) await transactions("The payment under threat, with and without the alarm PIN", withTx(recorded.forced.steps));
  if (recorded.latch) await latch(recorded.latch.wallets);
  if (recorded.history) await transactions("The dated early uploads", withTx(recorded.history));

  await vault("Demo vault", recorded.vaults.demo, (config) => [
    ["is open again after its recovery", config.freezeKind === "none"],
    ["backup keys are post-quantum", postQuantum(config)],
  ]);
  await vault("Production vault", recorded.vaults.production, (config) => [
    ["payments above the cap wait a day", config.policy.transferDelayLedgers === LEDGERS_PER_DAY, `${config.policy.transferDelayLedgers} ledgers`],
    ["recovery waits two days", config.policy.recoveryDelayLedgers === 2 * LEDGERS_PER_DAY, `${config.policy.recoveryDelayLedgers} ledgers`],
    ["backup keys are post-quantum", postQuantum(config)],
  ]);
  if (recorded.phone) await vault("Phone vault", recorded.phone.vault, (config) => [["is open again after its recovery", config.freezeKind === "none"]]);

  if (recorded.separate) {
    await vault("Vault recovered by separate people", recorded.separate.vault, (config) => [
      ["is open again after its recovery", config.freezeKind === "none"],
      ["backup keys are post-quantum", postQuantum(config)],
    ]);
  }

  if (recorded.allowance) {
    await vault("Vault with the allowance key", recorded.allowance.vault, (config) => [["is still frozen by its own phone", config.freezeKind === "panic"]]);
  }

  if (recorded.forced) {
    for (const [who, address] of Object.entries(recorded.forced.vaults)) {
      await vault(who === "alarm" ? "Vault of the forced owner" : "Vault of the owner with the PIN", address, (config) => [
        ["has an alarm key of its own, post-quantum like the rest", config.freezeKeys.length === 2 && postQuantum(config)],
      ]);
    }
  }

  await robberies();
  await demands();

  const code = await liveUntil(rpc, codeLedgerKey(fromHex(TESTNET.contracts.vaultWasmHash)));
  check("The vault code is stored on the network", !!code && code.until > code.latest, code ? `paid for ${((code.until - code.latest) / LEDGERS_PER_DAY).toFixed(0)} more days` : "");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
