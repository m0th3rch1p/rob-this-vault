/**
 * What this repository claims, checked against the public ledger. No key is used and nothing is sent.
 *
 * The claims come from the records that our scripts wrote when it happened, the answers from Stellar's public servers.
 * Nothing in here needs Node: `./demo.sh verify` runs it in a terminal (check-ledger.ts), and the page "Check it
 * yourself" in the reader's own browser (web/src/proof.tsx).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import {
  LEDGERS_PER_DAY, Rpc, TESTNET, TestnetChain, checkWallet, codeLedgerKey, feeKeyFromSeed, fromBase64, fromHex, instanceLedgerKey, isBackupKey, liveUntil,
  toBase64, toHex, utf8, type VaultConfig,
} from "../sdk/src/index";
import { concat } from "../sdk/src/bytes";
import { alarmSight, carriesAlarm, placeIn } from "../sdk/src/hidden-alarm";
import { signedBy, withoutPin } from "../sdk/src/signed";
import { balanceLedgerKey, decodeBalanceEntry, decodeVaultInstance } from "../sdk/src/instance";
import { DEMO_PROGRAM } from "../sdk/src/latch-demo";
import { MAINNET_READ } from "../sdk/src/network";
import { ALARM_WORDS, OPEN_VAULT, tryToRob, type RobAnswer } from "../sdk/src/open-vault";
import { placeText, type Place } from "../sdk/src/place";
import { readLatch } from "../sdk/src/smart-account";
import { withSpare } from "../sdk/src/spare";
import { EXAMPLES } from "../web/src/examples";
import { clues, guess, lookUp, shown, sorted, sleep, type Demands } from "./guess";
import type { Robbery } from "./robberies";

/** `fee`: what the network charged for it, in stroops. */
interface Step { step: string; expected?: "success" | "refused"; tx?: string; refused?: number; fee?: number }
interface Latched { program: string; wallet: string; steps: Step[] }
/** Two payments of one wallet, with the PIN and with the alarm PIN, and what the alarm says. */
interface Pair { wallet: string; pin: string; alarm: string; alarmKey: string; place: Place }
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
  patchedKit?: Omit<Pair, "pin" | "alarm"> & { tx: string };
  passkeyKit?: Pair;
  ordinary?: Pair;
  varial?: Omit<Pair, "place"> & { version: string };
  unchanged?: { place: Place; ordinary: Omit<Pair, "place">; savings: { wallet: string; usual: string; alarm: string; freeze: string; alarmKey: string }; app?: { version: string; wallet: string } & Record<"onPhone" | "besideComputer", Pick<Pair, "pin" | "alarm" | "alarmKey">> };
  walletsKit?: { version: string; place: Place; wallets: Array<Omit<Pair, "place"> & { name: string; version: string }> };
  anyWallet?: Pick<Pair, "alarmKey" | "place"> & { wallets: Array<Pick<Pair, "wallet" | "pin" | "alarm"> & { maker: string; program: string }> };
  latch?: { wallets: Latched[]; besideAPolicy?: Array<Latched & { policy: string; policyCode: string }> };
  history?: Step[];
}
interface Mainnet { program: string; wallet: string; robber: string; alarmKey: string; place: Place; steps: Array<{ step: string; tx: string }>; payments: Record<"pin" | "alarm", string>; numbers: Record<"pin" | "alarm", string> }
interface Robbed {
  network: "mainnet" | "testnet"; token: string; robber: string; /** What is in the two vaults since the run, in the smallest unit of the token. */ left: Record<"vault" | "open", string>; programs: Record<string, string>; contracts: Record<string, string>;
  place: Place; vault: { steps: Step[] }; latch: { steps: Step[] };
}

/** Real payments on our page with Stellar's own wallet as its makers wrote it, from one account of ours to another. */
interface PaidWith { version: string; from: string; to: string; sum: string; coin?: "XLM" | "USDC"; pin: string; alarm: string; alarmKey: string; place?: Place }
/** `withoutPin`: one more payment by the browser's account, which was not made on our page. */
interface Paid { phone: PaidWith; browser: PaidWith & { withoutPin: string }; dollars?: PaidWith }

/** The records, and the file of each. Only the first has to be there. */
export interface Records { paid?: Paid; deployment: Recorded; robberies?: { robberies: Robbery[]; unfinished: unknown[] }; demands?: Demands; alarm?: Mainnet; robbery?: Robbed }
export const RECORDS = {
  deployment: "testnet-deployment.json", robberies: "testnet-robberies.json", demands: "testnet-demands.json", alarm: "mainnet-alarm.json", robbery: "mainnet-robbery.json", paid: "mainnet-payments.json",
} as const satisfies Record<keyof Records, string>;

/** Says whether a claim holds. `url`: where anybody can look at the same thing. */
export type Check = (claim: string, holds: boolean, detail?: string, url?: string) => void;
/** Claims that are looked up together. `about`: the title they stand under. */
export interface Part { about: string; run: (check: Check) => Promise<void> }

/** Nothing here is sent, so a question whose answer got lost on the way is asked again. */
const ask: typeof fetch = async (url, init) => {
  for (let tries = 0; ; tries++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (tries === 3 || init?.signal?.aborted) throw e;
      await sleep(700 * 2 ** tries);
    }
  }
};
const rpc = new Rpc(TESTNET.rpcUrl, ask);
/** Only reads are made with it: the key is thrown away and never funded. */
const chain = new TestnetChain({ net: TESTNET, fetch: ask, feeKey: () => feeKeyFromSeed(new Uint8Array(32).fill(1)) });
const txAt = (hash: string, net: { explorer: string } = TESTNET) => `${net.explorer}/tx/${hash}`;
const contractAt = (address: string, net: { explorer: string } = TESTNET) => `${net.explorer}/${address.startsWith("G") ? "account" : "contract"}/${address}`;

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

/** null: it never reached the ledger. */
async function transactionAt(hash: string, horizon: string): Promise<{ successful: boolean; fee_charged: string } | null> {
  for (let tries = 0; tries < 5; tries++) {
    try {
      const response = await fetch(`${horizon}/transactions/${hash}`, { signal: AbortSignal.timeout(15_000) });
      if (response.status === 404) return null;
      if (response.ok) return (await response.json()) as { successful: boolean; fee_charged: string };
    } catch { /* asked again */ }
    await sleep(1_000 * 2 ** tries);
  }
  throw new Error("Horizon does not answer. Try again in a few minutes.");
}

/** Whether the transaction reached the ledger, and whether it succeeded there. */
const onLedger = async (hash: string, horizon: string): Promise<boolean | null> => (await transactionAt(hash, horizon))?.successful ?? null;

const withTx = (steps: Step[]) => steps.flatMap((s) => (s.tx ? [{ step: s.step, tx: s.tx, fee: s.fee, succeeds: s.expected !== "refused" }] : []));

async function transactions(check: Check, claim: string, steps: Step[], horizon = TESTNET.horizonUrl): Promise<void> {
  const wrong: string[] = [];
  const sent = withTx(steps);
  await Promise.all(sent.map(async ({ step, tx, fee, succeeds }) => {
    const it = await inTurn(() => transactionAt(tx, horizon));
    if (it?.successful !== succeeds) wrong.push(`${step} (${tx.slice(0, 8)}) ${!it ? "is not on the ledger" : it.successful ? "succeeded" : "failed"}`);
    else if (fee !== undefined && Number(it.fee_charged) !== fee) wrong.push(`${step} (${tx.slice(0, 8)}) cost ${it.fee_charged}, not ${fee}`);
  }));
  const rejected = sent.filter((s) => !s.succeeds).length;
  const outcome = rejected ? `: ${sent.length - rejected} succeeded, ${rejected} ${rejected === 1 ? "was" : "were"} rejected` : "";
  // An empty record proves nothing.
  check(claim, sent.length > 0 && !wrong.length, wrong.length ? wrong.join("; ") : `${sent.length} transactions, all on the ledger as recorded${outcome}`);
}

/** What an ordinary account asks for: the fee, the memo and the payment. The rest belongs to each transaction: the numbers, the time limit, the signature. */
function asked(envelope: Uint8Array): Uint8Array {
  const limited = envelope[63] === 1; // a time limit takes 16 bytes
  return concat(envelope.slice(48, 52), envelope.slice(limited ? 80 : 64, -76));
}

interface Pairing { /** They ask for the same, and the key finds an alarm in the second one only. */ calls: boolean; /** Where that one calls from, if it says so. */ at: string | null; says: string; numbers: string[] }

/** Two payments by one wallet, with the PIN and with the alarm PIN. */
async function twoPayments(wallet: string, pin: string, alarm: string, key: Uint8Array, net: { horizonUrl: string; passphrase: string } = TESTNET): Promise<Pairing> {
  const pair = await lookUp({ rounds: [{ tx: pin }, { tx: alarm }] }, net.horizonUrl);
  const signed = pair.flatMap((tx) => signedBy(fromBase64(tx.envelope_xdr), wallet).slice(0, 1));
  const [one, other] = wallet.startsWith("G") ? pair.map((tx) => asked(fromBase64(tx.envelope_xdr))) : signed.map((entry) => entry.invocation);
  const [inFirst, inSecond] = signed.map((entry) => carriesAlarm(alarmSight(key), net.passphrase, entry));
  const wrong = signed.length < 2 ? "one of them carries no number of this wallet"
    : !pair.every((tx) => tx.successful) ? "one of them was rejected"
    : toHex(one!) !== toHex(other!) ? "they do not ask for the same"
    : inFirst ? "the first one calls for help"
    : !inSecond ? "there is no alarm in the second one" : null;
  const place = wrong ? null : placeIn(key, net.passphrase, signed[1]!);
  const at = place && placeText(place);
  return { calls: !wrong, at, says: wrong ?? (at ? `it calls from ${at}` : "it calls for help"), numbers: signed.map((entry) => String(entry.credentials!.nonce)) };
}

// The call for help.

/** The run whose screens are the pictures in the README. */
async function pictures(check: Check, { vault: address, withPin, withAlarm, freeze, alarmKey }: NonNullable<Recorded["pictures"]>): Promise<void> {
  const [{ at, says }, frozen] = await Promise.all([twoPayments(address, withPin, withAlarm, fromHex(alarmKey)), onLedger(freeze, TESTNET.horizonUrl)]);
  check("The two payments in the README's pictures ask for the same. Only the second calls for help, and then the vault was frozen", !!at && frozen === true, says, txAt(withAlarm));
}

/** The robber with a stopwatch and a copy of the ledger, who guesses again here; and whoever has the key, who does not have to guess. */
async function demands(check: Check, book: Demands): Promise<void> {
  const { rounds } = book;
  const ledger = await lookUp(book);
  const accepted = ledger.filter((tx) => tx.successful).length;
  check(`${rounds.length} demands for $85 are on the ledger as ordinary payments`, accepted === rounds.length, `${accepted} of ${rounds.length}`);
  const right = sorted(book, ledger);
  check("Those made with the alarm PIN call for help and say where the phone is. No other does", right === rounds.length, `${right} of ${rounds.length}, with the vaults' keys`);
  const told = rounds.filter((r, i) => Object.entries(shown(ledger[i]!, r.vault)).every(([name, is]) => r[name as keyof typeof r] === is)).length;
  check("The game on our page shows them as they are on the ledger", told === rounds.length, `${told} of ${rounds.length}`);
  const blind = await guess(rounds, rounds.map((r, i) => clues(r, ledger[i]!)));
  check("A program without the keys cannot tell which is which", blind.right <= blind.high, `it tries the seconds and every part of each transaction, and is right ${blind.right} times; with the answers swapped at random it is right ${blind.low} to ${blind.high} times`);
}

/** What was signed with a real fingerprint, and the payments whose alarm a real phone showed. */
function onAPhone({ phone, phoneAlarm }: Recorded): Step[] | undefined {
  if (!phone) return undefined;
  const alarms = (phoneAlarm?.alerts ?? []).flatMap(({ vault: v, tx, freeze }) => [{ step: `the alarm of ${v.slice(0, 6)}…`, tx }, { step: `the freeze of ${v.slice(0, 6)}…`, tx: freeze }]);
  return [...phone.steps, ...(phoneAlarm?.steps ?? []), ...alarms];
}

// Stellar's main network.

/** Two payments there, from a wallet that runs the program of Stellar's Smart Account Kit. Only one of them calls for help. */
async function mainnet(check: Check, { program, wallet, robber, alarmKey, place, steps, payments, numbers }: Mainnet): Promise<void> {
  await transactions(check, "Two payments there by a wallet that is not of our making", steps, MAINNET_READ.horizonUrl);
  const runs = await new Rpc(MAINNET_READ.rpcUrls[0], ask).contractCode(wallet);
  check("That wallet runs the program of Stellar's Smart Account Kit", runs === program, runs?.slice(0, 8), contractAt(wallet, MAINNET_READ));
  const { at, says, numbers: found } = await twoPayments(wallet, payments.pin, payments.alarm, fromHex(alarmKey), MAINNET_READ);
  check("Both payments ask for the same amount to the same address, and only the one with the alarm PIN calls for help",
    at === placeText(place) && found.join() === [numbers.pin, numbers.alarm].join(), `${says}, to ${robber.slice(0, 6)}…`, txAt(payments.alarm, MAINNET_READ));
}

/** What each side of a payment of XLM got or gave, as the ledger tells it. */
async function moved(tx: string): Promise<{ from: string; to: string; amount: string; coin: "XLM" | "USDC" } | null> {
  const answer = await ask(`${MAINNET_READ.horizonUrl}/transactions/${tx}/payments`);
  const found = (await answer.json() as { _embedded?: { records: Array<{ type: string; from: string; to: string; amount: string; asset_type: string; asset_code?: string; asset_issuer?: string }> } })._embedded?.records ?? [];
  const [one] = found;
  if (found.length !== 1 || one!.type !== "payment") return null;
  const { code, issuer } = MAINNET_READ.dollar;
  const coin = one!.asset_type === "native" ? "XLM" : one!.asset_code === code && one!.asset_issuer === issuer ? "USDC" : null;
  return coin && { ...one!, coin };
}

/** Real money, paid on our page with Stellar's own wallet app as it is in the store. */
async function paidForReal(check: Check, { phone, browser, dollars }: Paid): Promise<void> {
  const one = async (claim: string, { from, to, sum, coin = "XLM", pin, alarm, alarmKey, place }: PaidWith): Promise<void> => {
    const [{ calls, at, says }, ...both] = await Promise.all([twoPayments(from, pin, alarm, fromHex(alarmKey), MAINNET_READ), moved(pin), moved(alarm)]);
    check(claim, calls && at === (place ? placeText(place) : null) && both.every((it) => !!it && it.from === from && it.to === to && it.coin === coin && Number(it.amount) === Number(sum)), says, txAt(alarm, MAINNET_READ));
  };
  await one(`Two real payments of ${phone.sum} XLM with Stellar's own wallet app on a phone, and only the one after the alarm PIN calls for help`, phone);
  await one(`And two of ${browser.sum} XLM with the same wallet in a browser`, browser);
  if (dollars) await one(`And two of ${dollars.sum} USDC, Circle's own, with the wallet in the browser`, dollars);
  const typedNone = await Promise.all([browser.withoutPin, browser.pin, browser.alarm].map(async (tx) => {
    const { envelope_xdr: envelope, source_account: source } = await (await ask(`${MAINNET_READ.horizonUrl}/transactions/${tx}`)).json() as { envelope_xdr: string; source_account: string };
    return withoutPin(fromBase64(envelope), browser.from, source);
  }));
  check("That account also paid once without our page, and the ledger shows that no PIN was typed for it", typedNone.join() === "true,false,false", "one of three", txAt(browser.withoutPin, MAINNET_READ));
}

const REFUSED = { send: 107, all: 107, thaw: 3002, helpers: 107 } as const;
/** Our vault there, robbed; a second one that is frozen and open to everybody, robbed again here and now; and a wallet of another make, robbed with our latch on it. */
async function robbedOnMainnet(check: Check, { network, token, robber, left: atTheEnd, programs, contracts, place, vault: ours, latch: theirs }: Robbed): Promise<void> {
  // The rehearsal of that run is on testnet.
  const net = network === "mainnet" ? { ...MAINNET_READ, rpcUrl: MAINNET_READ.rpcUrls[0], spareRpcUrl: MAINNET_READ.rpcUrls[1] } : TESTNET;
  await transactions(check, "The two robberies on Stellar's main network", [...ours.steps, ...theirs.steps], net.horizonUrl);
  const there = new Rpc(net.rpcUrl, withSpare(ask, net));
  const names = Object.keys(contracts);
  const run = await Promise.all(names.map((name) => there.contractCode(contracts[name]!)));
  check("Our contracts there run the same programs as on testnet, and the wallet runs that of Stellar's Smart Account Kit",
    run.every((code, i) => code === programs[names[i] === "open" ? "vault" : names[i]!]) && programs.vault === TESTNET.contracts.vaultWasmHash && programs.latch === TESTNET.contracts.latchWasmHash, names.join(", "));

  const [pin, alarm] = ours.steps.filter((s) => s.step.startsWith("0.04 with"));
  const { at, says } = await twoPayments(contracts.vault!, pin!.tx!, alarm!.tx!, sha256(utf8(ALARM_WORDS)), net);
  check("The two demands for 0.04 KALE there ask for the same, and only the one with the alarm PIN calls for help", at === placeText(place), says, txAt(alarm!.tx!, net));

  const kept = await days(there, [...[contracts.open!, contracts.keys!, contracts.passkeys!].map(instanceLedgerKey), codeLedgerKey(fromHex(programs.vault!)), codeLedgerKey(fromHex(programs.keys!)), balanceLedgerKey(token, contracts.open!)]);
  check("The second vault there, and what is in it, is stored on the network", kept > 0, `paid for at least ${Math.floor(kept)} more days`, contractAt(contracts.open!, net));

  for (const [name, why] of [["open", REFUSED], ["vault", { send: 3002, all: 3002, thaw: 3002, helpers: 3002 }]] as const) {
    const answers: RobAnswer[] = [];
    const { left } = await tryToRob(ask, (answer) => answers.push(answer), { ...OPEN_VAULT, address: contracts[name]!, robber }, net);
    check(name === "open" ? "The phone of the second vault there is stolen, and its key still owns the vault. We signed four ways to the money with it, just now, and the network refused each" : "The first vault there has moved to a new phone. The key of the stolen one is worth nothing now",
      answers.length === 4 && answers.every(({ id, refused }) => refused?.code === why[id]) && left >= BigInt(atTheEnd[name]), `${answers.map(({ id, refused }) => `${id} #${refused?.code}`).join(", ")}; ${Number(left) / 1e7} KALE in it`, contractAt(contracts[name]!, net));
  }
}

// Wallets of other makers.

/** The most common programs of smart wallets on the main network, unchanged, with the alarm in one of two payments: scripts/any-wallet.ts. */
async function anyWallet(check: Check, { alarmKey, place, wallets }: NonNullable<Recorded["anyWallet"]>): Promise<void> {
  const right = await Promise.all(wallets.map(async ({ wallet, program, pin, alarm }) => {
    const [code, { at }] = await inTurn(() => Promise.all([rpc.contractCode(wallet), twoPayments(wallet, pin, alarm, fromHex(alarmKey))]));
    return code === program && at === placeText(place);
  }));
  check(`The alarm works in the unchanged programs of ${new Set(wallets.map((w) => w.maker)).size} other makers' wallets: of two equal payments, only one calls for help`,
    right.every(Boolean), `${right.filter(Boolean).length} of ${wallets.length} programs`);
}

/** Two payments that Passkey Kit made and signed, as the kit is: examples/passkey-kit. */
async function passkeyKit(check: Check, { wallet, pin, alarm, alarmKey, place }: NonNullable<Recorded["passkeyKit"]>): Promise<void> {
  const { at, says } = await twoPayments(wallet, pin, alarm, fromHex(alarmKey));
  check("A wallet made with Passkey Kit, as the kit is, made two equal payments, and only one calls for help", at === placeText(place), says, txAt(alarm));
}

/** Two payments by an ordinary account, made with Stellar's own SDK: examples/ordinary-account. */
async function ordinary(check: Check, { wallet, pin, alarm, alarmKey, place }: NonNullable<Recorded["ordinary"]>): Promise<void> {
  const { at, says } = await twoPayments(wallet, pin, alarm, fromHex(alarmKey));
  check("An ordinary account, without any contract, made two equal payments, and only one calls for help", at === placeText(place), says, txAt(alarm));
}

/** Two payments by the browser wallet of the Stellar Development Foundation, with our patch: examples/varial. It gives no place. */
async function varial(check: Check, { wallet, pin, alarm, alarmKey }: NonNullable<Recorded["varial"]>): Promise<void> {
  const { calls, says } = await twoPayments(wallet, pin, alarm, fromHex(alarmKey));
  check("Stellar's own browser wallet, with our patch, made two equal payments, and only the one after the alarm password calls for help", calls, says, txAt(alarm));
}

/** The same wallet without any patch: it signs what a page asks. Once for its own account, and once for savings that wait: examples/varial/unchanged.ts. */
async function unchanged(check: Check, { place, ordinary: own, savings, app }: NonNullable<Recorded["unchanged"]>): Promise<void> {
  const [first, second, frozen, left, code] = await Promise.all([
    twoPayments(own.wallet, own.pin, own.alarm, fromHex(own.alarmKey)),
    twoPayments(savings.wallet, savings.usual, savings.alarm, fromHex(savings.alarmKey)),
    readLatch(rpc, TESTNET.contracts.latch, savings.wallet),
    chain.dollars(savings.wallet),
    onLedger(savings.freeze, TESTNET.horizonUrl),
  ]);
  check("Stellar's own browser wallet, as its makers wrote it, signed two equal payments for a page, and only one calls for help", first.at === placeText(place), first.says, txAt(own.alarm));
  check("It opened savings that wait: one of two equal payments calls for help, a sister froze them, and all the money is still there",
    second.at === placeText(place) && code === true && !!frozen?.frozenBy && left >= 100_0000000n, `${second.says}; ${Number(left) / 1e7} dollars in it`, contractAt(savings.wallet));
  if (!app) return;
  const [here, beside] = await Promise.all([app.onPhone, app.besideComputer].map((two) => twoPayments(app.wallet, two.pin, two.alarm, fromHex(two.alarmKey))));
  check("Its app on a phone, as it is in the store, signed two equal payments for a page on the same phone, and only one calls for help", here!.calls, here!.says, txAt(app.onPhone.alarm));
  check("And two for a page on a computer beside it", beside!.at === placeText(place), beside!.says, txAt(app.besideComputer.alarm));
}

/** Two payments by each of these wallets, as their makers wrote them, in an app with Stellar Wallets Kit: examples/wallets-kit. */
async function walletsKit(check: Check, { place, wallets }: NonNullable<Recorded["walletsKit"]>): Promise<void> {
  const two = await Promise.all(wallets.map(({ wallet, pin, alarm, alarmKey }) => twoPayments(wallet, pin, alarm, fromHex(alarmKey))));
  for (const [i, { name, alarm }] of wallets.entries()) check(`${name}, unchanged, signed two equal payments for an app with Stellar Wallets Kit, and only one calls for help`, two[i]!.at === placeText(place), two[i]!.says, txAt(alarm));
}

/** One payment that Stellar's Smart Account Kit made with our patch: examples/smart-account-kit. */
async function patchedKit(check: Check, { wallet, tx, alarmKey, place }: NonNullable<Recorded["patchedKit"]>): Promise<void> {
  const [[made], succeeded] = await Promise.all([lookUp({ rounds: [{ tx }] }), onLedger(tx, TESTNET.horizonUrl)]);
  const at = placeIn(fromHex(alarmKey), TESTNET.passphrase, signedBy(fromBase64(made!.envelope_xdr), wallet)[0]!);
  check("The payment made by the Smart Account Kit with our patch calls for help", succeeded === true && !!at && placeText(at) === placeText(place), at ? `it calls from ${placeText(at)}` : "there is no alarm in it", txAt(tx));
}

/** The latch has the published code, and each wallet it was tried on really runs the program it is said to run. */
async function latch(check: Check, { wallets: alone, besideAPolicy: beside = [] }: NonNullable<Recorded["latch"]>): Promise<void> {
  const wallets = [...alone, ...beside];
  await transactions(check, `The latch on ${alone.length} programs from the main network, and beside a policy on ${beside.length} of them`, wallets.flatMap((w) => w.steps));
  const { latch: address, latchWasmHash } = TESTNET.contracts;
  check("The latch runs the published code", await rpc.contractCode(address) === latchWasmHash, `${address.slice(0, 6)}… ${latchWasmHash.slice(0, 8)}…`, contractAt(address));
  const [codes, policies, carried] = await Promise.all([
    Promise.all(wallets.map((w) => rpc.contractCode(w.wallet))),
    Promise.all(beside.map((w) => rpc.contractCode(w.policy))),
    Promise.all(wallets.map((w) => readLatch(rpc, address, w.wallet))),
  ]);
  check("Those wallets run the same programs as on the main network", codes.every((code, i) => code === wallets[i]!.program), codes.map((c) => c?.slice(0, 8)).join(", "));
  check("And so do the policies beside it", policies.every((code, i) => code === beside[i]!.policyCode), policies.map((c) => c?.slice(0, 8)).join(", "));
  check("Each of them still carries the latch", carried.every((state) => state?.settings.daily === 150_000_000n), "$15 a day");
}

// The vault.

async function vault(check: Check, name: string, address: string, more: (config: VaultConfig) => Array<[string, boolean, string?]>): Promise<void> {
  const entry = await rpc.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [toBase64(instanceLedgerKey(address))] });
  const xdr = entry.entries?.[0]?.xdr;
  if (!xdr) return check(`${name} exists`, false, address);
  const { wasmHash } = decodeVaultInstance(fromBase64(xdr));
  check(`${name} runs the published code`, wasmHash === TESTNET.contracts.vaultWasmHash, `${address.slice(0, 6)}… ${wasmHash.slice(0, 8)}…`, contractAt(address));
  for (const [what, holds, detail] of more(await chain.readConfig(address))) check(`${name} ${what}`, holds, detail);
}

const postQuantum = (config: VaultConfig): boolean => {
  const backups = [config.recoveryKey, ...config.guardians, ...config.freezeKeys].flatMap((k) => (k ? [k.publicKey] : []));
  return backups.length >= 5 && backups.every(isBackupKey);
};
const open = (config: VaultConfig): [string, boolean] => ["is open again after its recovery", config.freezeKind === "none"];
const backups = (config: VaultConfig): [string, boolean] => ["has post-quantum backup keys", postQuantum(config)];

/** Every robbed vault is read from the ledger; the transactions of a few, picked at random each time, are looked up too. */
async function robberies(check: Check, { robberies: robbed, unfinished }: NonNullable<Records["robberies"]>): Promise<void> {
  let asRecorded = 0;
  let sameCode = 0;
  for (let i = 0; i < robbed.length; i += 50) {
    const part = robbed.slice(i, i + 50).map((r) => ({
      ...r, instance: toBase64(instanceLedgerKey(r.vault)), balance: toBase64(balanceLedgerKey(TESTNET.dollar.contract, r.vault)),
    }));
    const answer = await rpc.call<{ entries?: Array<{ key: string; xdr: string }> }>("getLedgerEntries", { keys: part.flatMap((p) => [p.instance, p.balance]) });
    const entries = new Map((answer.entries ?? []).map((e) => [e.key, fromBase64(e.xdr)]));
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
  check(`${robbed.length} robbed vaults still hold what the thief could not take`, asRecorded === robbed.length, `${asRecorded} of ${robbed.length}; the most a thief got was $${most}; ${unfinished.length || "no"} more runs did not finish`);
  const some = [...robbed].sort(() => Math.random() - 0.5).slice(0, 5);
  await transactions(check, `${some.length} of these robberies, picked at random just now`, some.flatMap((r) => [
    ...Object.entries(r.accepted).map(([step, tx]) => ({ step, tx })),
    ...Object.entries(r.rejected).map(([step, tx]) => ({ step, tx, expected: "refused" as const })),
  ]));
}

/** The transactions that put our contracts and the two named vaults on testnet. */
const made = (recorded: Recorded): Step[] => [
  ...Object.entries(recorded.contracts).flatMap(([name, c]) => (typeof c !== "string" && c.tx ? [{ step: name, tx: c.tx }] : [])),
  ...Object.entries(recorded.vaultsMadeIn ?? {}).map(([name, tx]) => ({ step: `the ${name} vault`, tx })),
];

// The page.

/** How long the network keeps these, in days. Each is paid for by the day, and a contract separately from the code it runs. */
async function days(on: Rpc, keys: Uint8Array[]): Promise<number> {
  const left = await Promise.all(keys.map(async (key) => {
    const it = await liveUntil(on, key);
    return it ? (it.until - it.latest) / LEDGERS_PER_DAY : 0;
  }));
  return Math.min(...left);
}

/** The page needs these contracts and programs. */
async function paid(check: Check): Promise<void> {
  const { p256Verifier, webauthnVerifier, latch: latchAddress, vaultWasmHash } = TESTNET.contracts;
  const contracts = [p256Verifier, webauthnVerifier, latchAddress];
  const codes = [vaultWasmHash, DEMO_PROGRAM, ...await Promise.all(contracts.map(async (c) => (await rpc.contractCode(c)) ?? ""))];
  const left = await days(rpc, [...contracts.map(instanceLedgerKey), ...codes.map((c) => codeLedgerKey(fromHex(c)))]);
  check("Everything the page needs is stored on the network", left > 0, `paid for at least ${Math.floor(left)} more days`);
}

/** Every claim that these records allow to be checked. The parts do not depend on each other, so they can run at the same time. */
export function checksOf({ deployment: recorded, ...rest }: Records): Part[] {
  const { phone, separate, allowance, forced } = recorded;
  const parts = (about: string, ...runs: Array<false | undefined | Part["run"]>): Part[] => runs.flatMap((run) => (run ? [{ about, run }] : []));
  /** The part for a record, if there is one. */
  const of = <T>(record: T | undefined, run: (check: Check, record: T) => Promise<void>) => record !== undefined && ((check: Check) => run(check, record));
  const story = (claim: string, steps: Step[] | undefined) => of(steps, (check, it) => transactions(check, claim, it));
  return [
    ...parts("The call for help",
      story("A payment under threat, once with the PIN and once with the alarm PIN", forced?.steps),
      of(recorded.pictures, pictures),
      of(rest.demands, demands),
      story("What we did on a real phone", onAPhone(recorded)),
      ...Object.entries(forced?.vaults ?? {}).map(([who, address]): Part["run"] => (check) => vault(check, `The vault that paid with the ${who === "alarm" ? "alarm PIN" : "PIN"}`, address, (config) => [
        ["has an alarm key of its own, post-quantum like the rest", config.freezeKeys.length === 2 && postQuantum(config)],
      ]))),
    ...parts("On Stellar's main network", of(rest.robbery, robbedOnMainnet), of(rest.alarm, mainnet), of(rest.paid, paidForReal)),
    ...parts("In wallets of other makers", of(recorded.anyWallet, anyWallet), of(recorded.passkeyKit, passkeyKit), of(recorded.ordinary, ordinary), of(recorded.varial, varial), of(recorded.unchanged, unchanged), of(recorded.walletsKit, walletsKit), of(recorded.patchedKit, patchedKit), of(recorded.latch, latch)),
    ...parts("The vault",
      story("A whole robbery, and the recovery of the vault", recorded.steps),
      story("A recovery between separate people", separate?.steps),
      story("The key for small payments, and a freeze from the phone alone", allowance?.steps),
      (check) => vault(check, "The demo vault", recorded.vaults.demo, (config) => [open(config), backups(config)]),
      (check) => vault(check, "The production vault", recorded.vaults.production, (config) => [
        ["lets a payment above the limit wait a day", config.policy.transferDelayLedgers === LEDGERS_PER_DAY, `${config.policy.transferDelayLedgers} ledgers`],
        ["lets a recovery wait two days", config.policy.recoveryDelayLedgers === 2 * LEDGERS_PER_DAY, `${config.policy.recoveryDelayLedgers} ledgers`],
        backups(config),
      ]),
      of(phone, (check, it) => vault(check, "The vault of the real phone", it.vault, (config) => [open(config)])),
      of(separate, (check, it) => vault(check, "The vault recovered by separate people", it.vault, (config) => [open(config), backups(config)])),
      of(allowance, (check, it) => vault(check, "The vault with a key for small payments", it.vault, (config) => [["is still frozen by its own phone", config.freezeKind === "panic"]])),
      of(rest.robberies, robberies),
      story("How our contracts and the first two vaults got there", made(recorded)),
      story("Our early uploads", recorded.history)),
    ...parts("What the page needs",
      ...EXAMPLES.map(({ name, address, verdict }): Part["run"] => async (check) => {
        const it = await checkWallet(address, { only: "testnet" });
        const holds = "verdict" in it && it.verdict.kind === verdict && it.holdings.length > 0;
        check(`One of our examples is still ${name[0]!.toLowerCase()}${name.slice(1)}`, holds, holds ? "" : "verdict" in it ? it.verdict.kind : it.detail, contractAt(address));
      }),
      paid),
  ];
}
