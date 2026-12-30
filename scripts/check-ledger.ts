/**
 * Checks what this repository claims against the public ledger. No keys, nothing is sent, about 15 seconds.
 *
 *   ./demo.sh verify
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  LEDGERS_PER_DAY, Rpc, TESTNET, checkWallet, codeLedgerKey, feeKeyFromSeed, fromBase64, fromHex, instanceLedgerKey, isBackupKey, liveUntil,
  toHex, utf8, TestnetChain, type AuthEntry, type VaultConfig,
} from "../sdk/src/index";
import { alarmSight, carriesAlarm, placeIn, signedBy } from "../sdk/src/hidden-alarm";
import { balanceLedgerKey, decodeBalanceEntry, decodeVaultInstance } from "../sdk/src/instance";
import { DEMO_PROGRAM } from "../sdk/src/latch-demo";
import { MAINNET_READ } from "../sdk/src/network";
import { ALARM_WORDS, OPEN_VAULT, tryToRob, type RobAnswer } from "../sdk/src/open-vault";
import { placeText, type Place } from "../sdk/src/place";
import { withSpare } from "../sdk/src/spare";
import { readLatch } from "../sdk/src/smart-account";
import { EXAMPLES } from "../web/src/examples";
import type { Robbery } from "./robberies";
import { clues, guess, lookUp, shown, sorted, type Demands } from "./demands";

interface Step { step: string; expected?: "success" | "refused"; tx?: string; refused?: number }
interface Latched { program: string; wallet: string; steps: Step[] }
interface Recorded {
  contracts: Record<string, string | { id?: string; wasmHash?: string; tx?: string }>;
  vaults: { demo: string; production: string };
  vaultsMadeIn?: Record<string, string>;
  pictures?: { vault: string; withPin: string; withAlarm: string; freeze: string; alarmKey: string };
  steps: Step[];
  phone?: { vault: string; steps: Step[] };
  phoneAlarm?: { vault: string; steps: Step[]; alerts: Array<{ vault: string; tx: string; freeze: string }> };
  separate?: { vault: string; steps: Step[] };
  allowance?: { vault: string; steps: Step[] };
  forced?: { vaults: Record<"pin" | "alarm", string>; steps: Step[] };
  patchedKit?: { wallet: string; tx: string; alarmKey: string; place: Place };
  passkeyKit?: { wallet: string; pin: string; alarm: string; alarmKey: string; place: Place };
  anyWallet?: { alarmKey: string; place: Place; wallets: Array<{ maker: string; program: string; wallet: string; pin: string; alarm: string }> };
  latch?: { wallets: Latched[]; besideAPolicy?: Array<Latched & { policy: string; policyCode: string }> };
  history?: Step[];
}

const recorded = JSON.parse(readFileSync(new URL("../testnet-deployment.json", import.meta.url), "utf8")) as Recorded;
let failed = 0;
let passed = 0;
/** What the part that is running has found. */
const found = new AsyncLocalStorage<string[]>();
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else failed += 1;
  found.getStore()!.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

/** All parts at the same time. What they find is printed in their order. */
async function all(parts: Array<() => Promise<void>>): Promise<void> {
  const running = parts.map((part) => {
    const lines: string[] = [];
    return found.run(lines, part).then(() => lines);
  });
  // One that fails is reported when its turn comes.
  for (const part of running) part.catch(() => {});
  for (const part of running) for (const line of await part) console.log(line);
}

/** The public server is shared, so it gets ten questions at a time. */
const AT_ONCE = 10;
let asking = 0;
const queue: Array<() => void> = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (asking >= AT_ONCE) await new Promise<void>((go) => queue.push(go));
  else asking += 1;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else asking -= 1;
  }
}

/** Whether the transaction reached the ledger, and whether it succeeded there. */
async function onLedger(hash: string, horizon: string): Promise<boolean | null> {
  for (let tries = 0; tries < 5; tries++) {
    try {
      const response = await fetch(`${horizon}/transactions/${hash}`, { signal: AbortSignal.timeout(15_000) });
      if (response.status === 404) return null;
      if (response.ok) return ((await response.json()) as { successful: boolean }).successful;
    } catch { /* asked again */ }
    await new Promise((done) => setTimeout(done, 1_000 * 2 ** tries));
  }
  throw new Error("Horizon does not answer. Try again in a few minutes.");
}

const rpc = new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init));
/** Only reads are made with it: the key is thrown away and never funded. */
const chain = new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: () => feeKeyFromSeed(new Uint8Array(32).fill(1)) });

async function transactions(title: string, steps: Array<{ step: string; tx: string; succeeds: boolean }>, horizon = TESTNET.horizonUrl): Promise<void> {
  const wrong: string[] = [];
  await Promise.all(steps.map(async ({ step, tx, succeeds }) => {
    const it = await inTurn(() => onLedger(tx, horizon));
    if (it !== succeeds) wrong.push(`${step} (${tx.slice(0, 8)}) ${it === null ? "is not on the ledger" : it ? "succeeded" : "failed"}`);
  }));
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
  const { robberies: robbed, unfinished } = JSON.parse(readFileSync(file, "utf8")) as { robberies: Robbery[]; unfinished: unknown[] };
  const base64 = (key: Uint8Array) => Buffer.from(key).toString("base64");
  let asRecorded = 0;
  let sameCode = 0;
  for (let i = 0; i < robbed.length; i += 50) {
    const part = robbed.slice(i, i + 50).map((r) => ({
      ...r, instance: base64(instanceLedgerKey(r.vault)), balance: base64(balanceLedgerKey(TESTNET.dollar.contract, r.vault)),
    }));
    const answer = await rpc.call<{ entries?: Array<{ key: string; xdr: string }> }>("getLedgerEntries", { keys: part.flatMap((p) => [p.instance, p.balance]) });
    const entries = new Map((answer.entries ?? []).map((e) => [e.key, new Uint8Array(Buffer.from(e.xdr, "base64"))]));
    for (const p of part) {
      const instance = entries.get(p.instance);
      const balance = entries.get(p.balance);
      if (instance && decodeVaultInstance(instance).wasmHash === TESTNET.contracts.vaultWasmHash) sameCode += 1;
      // Seven decimals on the ledger, two in the record. Anyone may add money later, so more is not wrong.
      if (balance && decodeBalanceEntry(balance) >= BigInt(p.leftCents) * 100_000n) asRecorded += 1;
    }
  }
  const most = Math.max(...robbed.map((r) => r.thiefGotCents)) / 100;
  check(`${robbed.length} robbed vaults run the published code`, sameCode === robbed.length, `${sameCode} of ${robbed.length}`);
  check(`${robbed.length} robbed vaults still hold what the thief could not take`, asRecorded === robbed.length, `${asRecorded} of ${robbed.length}; the most a thief got was $${most}; ${unfinished.length} more runs did not finish`);
  const some = [...robbed].sort(() => Math.random() - 0.5).slice(0, 5);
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
  check("The hidden alarm and the place of the phone are in those made with the alarm PIN, and in no other", right === rounds.length, `${right} of ${rounds.length}, with the vaults' keys`);
  const told = rounds.filter((r, i) => Object.entries(shown(ledger[i]!, r.vault)).every(([name, is]) => r[name as keyof typeof r] === is)).length;
  check("The page's game shows them as they are on the ledger", told === rounds.length, `${told} of ${rounds.length}`);
  const blind = guess(rounds, rounds.map((r, i) => clues(r, ledger[i]!)));
  check("Without a key it cannot be told", blind.right <= blind.high, `a program that tries the seconds and every part of each transaction is right ${blind.right} times; with the answers swapped at random, ${blind.low} to ${blind.high} times`);
}

/** Two payments by one wallet. `at`: where the second one calls for help from, if they ask for the same and the key finds an alarm in that one only. */
async function twoPayments(wallet: string, pin: string, alarm: string, key: Uint8Array, net: { horizonUrl: string; passphrase: string } = TESTNET): Promise<{ at: string | null; numbers: string[] }> {
  const pair = await lookUp({ rounds: [{ tx: pin }, { tx: alarm }] }, net.horizonUrl);
  const signed = pair.map((tx) => signedBy(fromBase64(tx.envelope_xdr), wallet)[0]!);
  const [first, second] = signed as [AuthEntry, AuthEntry];
  const at = placeIn(key, net.passphrase, second);
  const right = pair.every((tx) => tx.successful) && toHex(first.invocation) === toHex(second.invocation) && !carriesAlarm(alarmSight(key), net.passphrase, first);
  return { at: right && at ? placeText(at) : null, numbers: signed.map((entry) => String(entry.credentials!.nonce)) };
}

interface Mainnet { program: string; wallet: string; robber: string; alarmKey: string; place: Place; steps: Array<{ step: string; tx: string }>; payments: Record<"pin" | "alarm", string>; numbers: Record<"pin" | "alarm", string> }

/** Two payments on Stellar's main network, from a wallet that runs the program of Stellar's Smart Account Kit. Only one of them calls for help. */
async function mainnet(): Promise<void> {
  const file = new URL("../mainnet-alarm.json", import.meta.url);
  if (!existsSync(file)) return;
  const { program, wallet, robber, alarmKey, place, steps, payments, numbers } = JSON.parse(readFileSync(file, "utf8")) as Mainnet;
  await transactions("The story on Stellar's main network", steps.map((s) => ({ ...s, succeeds: true })), MAINNET_READ.horizonUrl);
  const runs = await new Rpc(MAINNET_READ.rpcUrls[0], (url, init) => fetch(url, init)).contractCode(wallet);
  check("The wallet there runs the program of Stellar's Smart Account Kit", runs === program, runs?.slice(0, 8));
  const { at, numbers: found } = await twoPayments(wallet, payments.pin, payments.alarm, fromHex(alarmKey), MAINNET_READ);
  check("Both payments there ask for the same amount to the same address, and only the one with the alarm PIN calls for help",
    at === placeText(place) && found.join() === [numbers.pin, numbers.alarm].join(), `from ${at}, to ${robber.slice(0, 6)}…`);
}

interface Robbed {
  network: "mainnet" | "testnet"; token: string; robber: string; /** What is in the two vaults since the run, in the smallest unit of the token. */ left: Record<"vault" | "open", string>; programs: Record<string, string>; contracts: Record<string, string>;
  place: Place; vault: { steps: Step[] }; latch: { steps: Step[] };
}
const REFUSED = { send: 107, all: 107, thaw: 3002, helpers: 107 } as const;

/** Our vault on the main network, robbed; a second one that is frozen and open to everybody, robbed again here and now; and a wallet of another make, robbed with our latch on it. */
async function robbedOnMainnet(): Promise<void> {
  // ROBBERY: the file of a rehearsal, from scripts/mainnet-vault.ts.
  const file = process.env.ROBBERY ?? new URL("../mainnet-robbery.json", import.meta.url);
  if (!process.env.ROBBERY && !existsSync(file)) return;
  const { network, token, robber, left: atTheEnd, programs, contracts, place, vault: ours, latch: theirs } = JSON.parse(readFileSync(file, "utf8")) as Robbed;
  const net = network === "mainnet" ? { ...MAINNET_READ, rpcUrl: MAINNET_READ.rpcUrls[0], spareRpcUrl: MAINNET_READ.rpcUrls[1] } : TESTNET;
  await transactions("The two robberies on Stellar's main network", withTx([...ours.steps, ...theirs.steps]), net.horizonUrl);
  const there = new Rpc(net.rpcUrl, withSpare((url, init) => fetch(url, init), net));
  const names = Object.keys(contracts);
  const run = await Promise.all(names.map((name) => there.contractCode(contracts[name]!)));
  check("Our contracts there run the same programs as on testnet, and the wallet runs that of Stellar's Smart Account Kit",
    run.every((code, i) => code === programs[names[i] === "open" ? "vault" : names[i]!]) && programs.vault === TESTNET.contracts.vaultWasmHash && programs.latch === TESTNET.contracts.latchWasmHash, names.join(", "));

  const [pin, alarm] = ours.steps.filter((s) => s.step.startsWith("0.04 with"));
  const { at } = await twoPayments(contracts.vault!, pin!.tx!, alarm!.tx!, sha256(utf8(ALARM_WORDS)), net);
  check("The two demands for 0.04 KALE there ask for the same, and only the one with the alarm PIN calls for help", at === placeText(place), at ? `from ${at}` : "no alarm in it");

  const kept = await days(there, [...[contracts.open!, contracts.keys!, contracts.passkeys!].map(instanceLedgerKey), codeLedgerKey(fromHex(programs.vault!)), codeLedgerKey(fromHex(programs.keys!)), balanceLedgerKey(token, contracts.open!)]);
  check("The second vault there, and what is in it, is stored on the network", kept > 0, `paid for at least ${Math.floor(kept)} more days`);

  for (const [name, why] of [["open", REFUSED], ["vault", { send: 3002, all: 3002, thaw: 3002, helpers: 3002 }]] as const) {
    const answers: RobAnswer[] = [];
    const { left } = await tryToRob((url, init) => fetch(url, init), (answer) => answers.push(answer), { ...OPEN_VAULT, address: contracts[name]!, robber }, net);
    check(name === "open" ? "You have the phone of the second vault there, and its key still owns it. We signed everything a robber could, just now, and the network refused it" : "The first vault there has moved to a new phone. The key of the stolen one is worth nothing now",
      answers.length === 4 && answers.every(({ id, refused }) => refused?.code === why[id]) && left >= BigInt(atTheEnd[name]), `${answers.map(({ id, refused }) => `${id} #${refused?.code}`).join(", ")}; ${Number(left) / 1e7} KALE in it`);
  }
}

/** One payment that Stellar's Smart Account Kit made with our patch: examples/smart-account-kit. */
async function patchedKit({ wallet, tx, alarmKey, place }: NonNullable<Recorded["patchedKit"]>): Promise<void> {
  const [[made], succeeded] = await Promise.all([lookUp({ rounds: [{ tx }] }), onLedger(tx, TESTNET.horizonUrl)]);
  const at = placeIn(fromHex(alarmKey), TESTNET.passphrase, signedBy(fromBase64(made!.envelope_xdr), wallet)[0]!);
  check("The payment made by the Smart Account Kit with our patch calls for help", succeeded === true && !!at && placeText(at) === placeText(place), at ? `from ${placeText(at)}` : "no alarm in it");
}

/** Two payments that Passkey Kit made and signed, as the kit is: examples/passkey-kit. */
async function passkeyKit({ wallet, pin, alarm, alarmKey, place }: NonNullable<Recorded["passkeyKit"]>): Promise<void> {
  const { at } = await twoPayments(wallet, pin, alarm, fromHex(alarmKey));
  check("A wallet made with Passkey Kit, as the kit is, made two equal payments, and only one calls for help", at === placeText(place), at ? `from ${at}` : "no alarm in it");
}

/** The run whose screens are the pictures in the README. */
async function pictures({ vault: address, withPin, withAlarm, freeze, alarmKey }: NonNullable<Recorded["pictures"]>): Promise<void> {
  const [{ at }, frozen] = await Promise.all([twoPayments(address, withPin, withAlarm, fromHex(alarmKey)), onLedger(freeze, TESTNET.horizonUrl)]);
  check("The two payments in the README's pictures ask for the same, only the second calls for help, and then the vault was frozen", !!at && frozen === true, at ? `from ${at}` : "no alarm in it");
}

/** The most common programs of smart wallets on the main network, unchanged, with the alarm in one of two payments: scripts/any-wallet.ts. */
async function anyWallet({ alarmKey, place, wallets }: NonNullable<Recorded["anyWallet"]>): Promise<void> {
  const right = await Promise.all(wallets.map(async ({ wallet, program, pin, alarm }) => {
    const [code, { at }] = await inTurn(() => Promise.all([rpc.contractCode(wallet), twoPayments(wallet, pin, alarm, fromHex(alarmKey))]));
    return code === program && at === placeText(place);
  }));
  check(`The alarm works in the unchanged programs of ${new Set(wallets.map((w) => w.maker)).size} other makers' wallets: of two equal payments, only one calls for help`,
    right.every(Boolean), `${right.filter(Boolean).length} of ${wallets.length} programs`);
}

/** The transactions that put our contracts and the two named vaults on testnet. */
const made = (): Step[] => [
  ...Object.entries(recorded.contracts).flatMap(([name, c]) => (typeof c !== "string" && c.tx ? [{ step: name, tx: c.tx }] : [])),
  ...Object.entries(recorded.vaultsMadeIn ?? {}).map(([name, tx]) => ({ step: `the ${name} vault`, tx })),
];

/** The latch has the published code, and each wallet it was tried on really runs the program it is said to run. */
async function latch({ wallets: alone, besideAPolicy: beside = [] }: NonNullable<Recorded["latch"]>): Promise<void> {
  const wallets = [...alone, ...beside];
  await transactions(`The latch on ${alone.length} programs from mainnet, and beside a policy on ${beside.length} of them`, wallets.flatMap((w) => withTx(w.steps)));
  const { latch: address, latchWasmHash } = TESTNET.contracts;
  check("The latch runs the published code", await rpc.contractCode(address) === latchWasmHash, `${address.slice(0, 6)}… ${latchWasmHash.slice(0, 8)}…`);
  const [codes, policies, carried] = await Promise.all([
    Promise.all(wallets.map((w) => rpc.contractCode(w.wallet))),
    Promise.all(beside.map((w) => rpc.contractCode(w.policy))),
    Promise.all(wallets.map((w) => readLatch(rpc, address, w.wallet))),
  ]);
  check("Its wallets run the programs with the hashes they have on mainnet", codes.every((code, i) => code === wallets[i]!.program), codes.map((c) => c?.slice(0, 8)).join(", "));
  check("So do the policies", policies.every((code, i) => code === beside[i]!.policyCode), policies.map((c) => c?.slice(0, 8)).join(", "));
  check("Each of them still carries it", carried.every((state) => state?.settings.daily === 150_000_000n), "$15 a day");
}

/** What was signed with a real fingerprint, and the payments whose alarm a real phone showed. */
function onAPhone(): Step[] {
  const { phone, phoneAlarm } = recorded;
  const alarms = (phoneAlarm?.alerts ?? []).flatMap(({ vault: v, tx, freeze }) => [{ step: `the alarm of ${v.slice(0, 6)}…`, tx }, { step: `the freeze of ${v.slice(0, 6)}…`, tx: freeze }]);
  return [...(phone?.steps ?? []), ...(phoneAlarm?.steps ?? []), ...alarms];
}

/** Every vault and wallet named in the record or on the page. */
function vaults(): Array<() => Promise<void>> {
  const { phone, separate, allowance, forced } = recorded;
  const open = (config: VaultConfig): [string, boolean] => ["is open again after its recovery", config.freezeKind === "none"];
  const backups = (config: VaultConfig): [string, boolean] => ["backup keys are post-quantum", postQuantum(config)];
  return [
    () => vault("Demo vault", recorded.vaults.demo, (config) => [open(config), backups(config)]),
    () => vault("Production vault", recorded.vaults.production, (config) => [
      ["payments above the cap wait a day", config.policy.transferDelayLedgers === LEDGERS_PER_DAY, `${config.policy.transferDelayLedgers} ledgers`],
      ["recovery waits two days", config.policy.recoveryDelayLedgers === 2 * LEDGERS_PER_DAY, `${config.policy.recoveryDelayLedgers} ledgers`],
      backups(config),
    ]),
    ...(phone ? [() => vault("Phone vault", phone.vault, (config) => [open(config)])] : []),
    ...(separate ? [() => vault("Vault recovered by separate people", separate.vault, (config) => [open(config), backups(config)])] : []),
    ...(allowance ? [() => vault("Vault with the allowance key", allowance.vault, (config) => [["is still frozen by its own phone", config.freezeKind === "panic"]])] : []),
    ...Object.entries(forced?.vaults ?? {}).map(([who, address]) => () => vault(who === "alarm" ? "Vault of the forced owner" : "Vault of the owner with the PIN", address, (config) => [
      ["has an alarm key of its own, post-quantum like the rest", config.freezeKeys.length === 2 && postQuantum(config)],
    ])),
    ...EXAMPLES.map(({ name, address, verdict }) => async () => {
      const it = await checkWallet(address);
      check(`The page's example is still ${name[0]!.toLowerCase()}${name.slice(1)}`, "verdict" in it && it.verdict.kind === verdict && it.holdings.length > 0, "verdict" in it ? it.verdict.kind : it.detail);
    }),
  ];
}

/** How long the network keeps these, in days. Each is paid for by the day, and a contract separately from the code it runs. */
async function days(on: Rpc, keys: Uint8Array[]): Promise<number> {
  const left = await Promise.all(keys.map(async (key) => {
    const it = await liveUntil(on, key);
    return it ? (it.until - it.latest) / LEDGERS_PER_DAY : 0;
  }));
  return Math.min(...left);
}

/** The page needs these contracts and programs. */
async function paid(): Promise<void> {
  const { p256Verifier, webauthnVerifier, latch: latchAddress, vaultWasmHash } = TESTNET.contracts;
  const contracts = [p256Verifier, webauthnVerifier, latchAddress];
  const codes = [vaultWasmHash, DEMO_PROGRAM, ...await Promise.all(contracts.map(async (c) => (await rpc.contractCode(c)) ?? ""))];
  const left = await days(rpc, [...contracts.map(instanceLedgerKey), ...codes.map((c) => codeLedgerKey(fromHex(c)))]);
  check("Everything the page needs is stored on the network", left > 0, `paid for at least ${Math.floor(left)} more days`);
}

async function main(): Promise<void> {
  console.log("Reading Stellar testnet. No keys are used and nothing is sent.\n");
  const story = (title: string, steps: Step[] | undefined) => (steps ? [() => transactions(title, withTx(steps))] : []);
  await all([
    ...story("The recorded story", recorded.steps),
    ...story("The stories on a physical phone", onAPhone()),
    ...story("The recovery between separate people", recorded.separate?.steps),
    ...story("The allowance key and the freeze from the phone alone", recorded.allowance?.steps),
    ...story("The payment under threat, with and without the alarm PIN", recorded.forced?.steps),
    ...(recorded.latch ? [() => latch(recorded.latch!)] : []),
    ...(recorded.anyWallet ? [() => anyWallet(recorded.anyWallet!)] : []),
    ...(recorded.patchedKit ? [() => patchedKit(recorded.patchedKit!)] : []),
    ...(recorded.passkeyKit ? [() => passkeyKit(recorded.passkeyKit!)] : []),
    ...(recorded.pictures ? [() => pictures(recorded.pictures!)] : []),
    ...story("What put our contracts and the two named vaults there", made()),
    ...story("The dated early uploads", recorded.history),
    ...vaults(), robberies, demands, robbedOnMainnet, mainnet, paid,
  ]);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
