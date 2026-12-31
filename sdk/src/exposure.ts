/**
 * How much could someone take from a wallet if they can sign with one of its keys? Reads public data only.
 * It answers what the ledger can prove and says so where it cannot: where keys are kept is not on the ledger,
 * and neither is what a contract this app does not know will allow.
 */
import { decodeStrKey, fromBase64, toBase64 } from "./bytes";
import { TestnetChain } from "./chain";
import type { Outcome } from "./engine-types";
import { balanceLedgerKey, decodeBalanceEntry } from "./instance";
import { MAINNET_READ, STROOPS_PER_CENT, TESTNET, TESTNET_NATIVE_CONTRACT } from "./network";
import { centsOf } from "./queue-items";
import { Rpc, Unreachable, getJson, type FetchLike } from "./rpc";
import { problem } from "./submit";
import { WALLET_PROGRAMS } from "./oz-account";
import { accountPower, attachPlan, readAccountRules, readLatch } from "./smart-account";
import { feeKeyFromSeed } from "./tx";

/** The part of Horizon's account answer that is used. */
export interface HorizonAccount {
  subentry_count: number;
  num_sponsoring?: number;
  num_sponsored?: number;
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  signers: Array<{ key: string; weight: number; type: string }>;
  balances: Array<{ balance: string; selling_liabilities?: string; asset_type: string; asset_code?: string; asset_issuer?: string; is_authorized?: boolean }>;
}

/** `units` has seven decimals. `issuer` is null for XLM. */
export interface Holding { code: string; issuer: string | null; units: bigint }

export type WalletVerdict =
  /** One key can send everything, at once. */
  | { kind: "one-key"; keys: number }
  /** No single key can send: at least `needed` of `keys` must sign. */
  | { kind: "several-keys"; needed: number; keys: number }
  /** No set of its keys can send. */
  | { kind: "locked" }
  /** A vault of this app, whose rules are known. `code`: the coin that its limit is in, when that is not the dollar. Then the cents are hundredths of it. */
  | { kind: "vault"; atOnceCents: number; delaySeconds: number; frozen: boolean; code?: string }
  /** A smart account of another make with the latch on it. */
  | { kind: "latched"; atOnceCents: number; delaySeconds: number; frozen: boolean; code?: string }
  /** A smart account with a rule that cannot be read from outside. */
  | { kind: "own-rules" }
  /** Some other contract. */
  | { kind: "contract" };

export interface WalletCheck {
  address: string;
  network: "mainnet" | "testnet";
  explorerUrl: string;
  verdict: WalletVerdict;
  /** What could be sent: dollars first, then XLM, then the rest. */
  holdings: Holding[];
  /** An OpenZeppelin smart account: a contract whose rules say which keys may do what. */
  smart: boolean;
  /** How many signatures put the latch on it. null: no key can do that alone, or we have not tried the latch on this program. */
  latchSignatures: number | null;
  /** Pool shares are held too; they are not counted. */
  poolShares: boolean;
}

const BASE_RESERVE = 5_000_000n;

/** A secret key or a recovery phrase. It must not be sent, stored or shown again. */
export const looksSecret = (text: string): boolean => {
  const words = text.trim().split(/\s+/);
  return /(^|[^A-Z0-9])S[A-Z2-7]{55}($|[^A-Z0-9])/i.test(text) || (words.length >= 12 && words.every((w) => /^[a-z]{3,8}$/i.test(w)));
};

const unitsOf = (amount = "0"): bigint => {
  const [whole = "0", part = ""] = amount.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(part.padEnd(7, "0").slice(0, 7));
};

const ordered = (holdings: Holding[], dollar: { code: string; issuer: string }): Holding[] => {
  const rank = (h: Holding) => (h.code === dollar.code && h.issuer === dollar.issuer ? 0 : h.issuer === null ? 1 : 2);
  return holdings.filter((h) => h.units > 0n).sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
};

/** The verdict on an ordinary account, from its signers, its payment threshold and its balances. */
export function judge(account: HorizonAccount, dollar: { code: string; issuer: string }): Pick<WalletCheck, "verdict" | "holdings" | "poolShares"> {
  // A payment needs the medium threshold. A threshold of zero still takes one valid signature.
  const wanted = Math.max(1, account.thresholds.med_threshold);
  // A transaction signed in advance is not a key somebody can use again.
  const weights = account.signers.filter((s) => s.weight > 0 && s.type !== "preauth_tx").map((s) => s.weight).sort((a, b) => b - a);
  let needed = 0;
  let sum = 0;
  for (const weight of weights) {
    if (sum >= wanted) break;
    sum += weight;
    needed += 1;
  }
  const entries = 2 + account.subentry_count + (account.num_sponsoring ?? 0) - (account.num_sponsored ?? 0);
  const holdings: Holding[] = [];
  for (const b of account.balances) {
    const free = unitsOf(b.balance) - unitsOf(b.selling_liabilities);
    if (b.asset_type === "native") holdings.push({ code: "XLM", issuer: null, units: free - BigInt(entries) * BASE_RESERVE });
    else if (b.asset_code && b.asset_issuer && b.is_authorized !== false) holdings.push({ code: b.asset_code, issuer: b.asset_issuer, units: free });
  }
  return {
    verdict: sum < wanted ? { kind: "locked" } : needed === 1 ? { kind: "one-key", keys: weights.length } : { kind: "several-keys", needed, keys: weights.length },
    holdings: ordered(holdings, dollar),
    poolShares: account.balances.some((b) => b.asset_type === "liquidity_pool_shares"),
  };
}

const NETWORKS = [
  { name: "mainnet", passphrase: MAINNET_READ.passphrase, contracts: MAINNET_READ.contracts, horizonUrl: MAINNET_READ.horizonUrl, rpcUrls: MAINNET_READ.rpcUrls, explorer: MAINNET_READ.explorer, dollar: MAINNET_READ.dollar, native: MAINNET_READ.nativeContract, others: MAINNET_READ.others },
  { name: "testnet", passphrase: TESTNET.passphrase, contracts: TESTNET.contracts, horizonUrl: TESTNET.horizonUrl, rpcUrls: [TESTNET.rpcUrl, TESTNET.spareRpcUrl], explorer: TESTNET.explorer, dollar: TESTNET.dollar, native: TESTNET_NATIVE_CONTRACT, others: [] },
] as const;
type Network = (typeof NETWORKS)[number];

async function account(net: Network, address: string, fetchFn: FetchLike): Promise<WalletCheck | null> {
  const { status, body } = await getJson(fetchFn, `${net.horizonUrl}/accounts/${address}`);
  if (status === 404) return null;
  if (status !== 200 || !Array.isArray((body as HorizonAccount | null)?.signers)) throw new Unreachable(`network answered ${status}`);
  return { address, network: net.name, explorerUrl: `${net.explorer}/account/${address}`, smart: false, latchSignatures: null, ...judge(body as HorizonAccount, net.dollar) };
}

async function contract(net: Network, address: string, fetchFn: FetchLike): Promise<WalletCheck | null> {
  let failure: unknown;
  for (const url of net.rpcUrls) {
    try {
      const rpc = new Rpc(url, fetchFn);
      const code = await rpc.contractCode(address);
      if (code === null) return null;
      const assets = [net.dollar, { code: "XLM", issuer: null, contract: net.native }, ...net.others];
      const keys = assets.map((a) => toBase64(balanceLedgerKey(a.contract, address)));
      const { entries = [] } = await rpc.call<{ entries?: Array<{ key: string; xdr: string }> }>("getLedgerEntries", { keys });
      const held = keys.map((key) => entries.find((e) => e.key === key)).map((e) => (e ? decodeBalanceEntry(fromBase64(e.xdr)) : 0n));
      let holdings = ordered(assets.map(({ code, issuer }, i) => ({ code, issuer, units: held[i]! })), net.dollar);
      let verdict: WalletVerdict = { kind: "contract" };
      let smart = false;
      let latchSignatures: number | null = null;
      /** What a limit on this token lets through, and in which coin. null: not a coin that is looked at here. */
      const within = (token: string, limit: bigint) => {
        const i = assets.findIndex((a) => a.contract === token);
        return i < 0 ? null : { atOnceCents: Math.min(centsOf(limit), centsOf(held[i]!)), ...(i > 0 && { code: assets[i]!.code }) };
      };
      if (code === net.contracts.vaultWasmHash) {
        // Reads only: this key is never funded, and nobody could pay.
        const chain = new TestnetChain({ net: { ...TESTNET, passphrase: net.passphrase, rpcUrl: url, spareRpcUrl: url }, fetch: fetchFn, sponsors: [], feeKey: () => feeKeyFromSeed(new Uint8Array(32).fill(1)) });
        const { policy, freezeKind } = await chain.readConfig(address);
        const frozen = freezeKind !== "none";
        const most = within(policy.token, frozen ? 0n : policy.instantDailyCap);
        verdict = most ? { kind: "vault", frozen, delaySeconds: policy.transferDelayLedgers * TESTNET.ledgerSeconds, ...most } : { kind: "own-rules" };
      } else {
        const { latch } = net.contracts;
        const rules = await readAccountRules(rpc, address, latch);
        smart = rules !== null;
        const power = rules && accountPower(rules, address, assets.filter((_, i) => held[i]! > 0n).map((a) => a.contract));
        const keyCount = new Set(rules?.flatMap((r) => r.signers.map((s) => s.id))).size;
        if (power?.kind === "one" && power.address === null) {
          verdict = { kind: "one-key", keys: keyCount };
          const plan = code in WALLET_PROGRAMS ? attachPlan(rules!, address) : null;
          latchSignatures = plan && plan.rules.length + Number(plan.wayOut);
        } else if (power?.kind === "one" && power.address?.startsWith("G")) {
          // An ordinary account signs for it: what that account asks for is what this one asks for.
          const signer = await account(net, power.address, fetchFn);
          verdict = signer ? signer.verdict : { kind: "own-rules" };
        } else if (power?.kind === "several") verdict = { kind: "several-keys", needed: power.needed, keys: power.keys };
        else if (power?.kind === "latched") {
          const state = await readLatch(rpc, latch, address);
          const most = state && within(state.settings.token, state.left);
          // A limit on a token that is not looked at here is not put into words.
          verdict = most ? { kind: "latched", frozen: state.frozenBy !== null, delaySeconds: state.settings.delayLedgers * TESTNET.ledgerSeconds, ...most } : { kind: "own-rules" };
        } else if (power?.kind === "tokens") {
          verdict = { kind: "one-key", keys: keyCount };
          const open = assets.filter((a) => power.tokens.includes(a.contract));
          holdings = holdings.filter((h) => open.some((a) => a.code === h.code && a.issuer === h.issuer));
        } else if (power) verdict = { kind: "own-rules" };
      }
      return {
        address, network: net.name, explorerUrl: `${net.explorer}/contract/${address}`, verdict, smart, latchSignatures, poolShares: false, holdings };
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

/** Looks on the real network first, then on testnet, or `only` on one. Gives up after `limitMs`, so that a busy server does not keep anyone waiting. */
export async function checkWallet(input: string, deps: { fetch?: FetchLike; limitMs?: number; only?: Network["name"] } = {}): Promise<WalletCheck | Extract<Outcome, { status: "problem" }>> {
  const address = input.trim().toUpperCase();
  let kind: string | null = null;
  try {
    kind = looksSecret(input) ? null : decodeStrKey(address).kind;
  } catch { /* said below */ }
  if (kind !== "account" && kind !== "contract") return problem("not-ready", "That is not a Stellar address. It starts with G or C and has 56 characters.", false);
  const fetchFn: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Unreachable("too slow")), deps.limitMs ?? 30_000); });
  try {
    for (const net of NETWORKS) {
      if (deps.only && net.name !== deps.only) continue;
      const found = await Promise.race([(kind === "account" ? account : contract)(net, address, fetchFn), late]);
      if (found) return found;
    }
  } catch {
    return problem("rpc", "The Stellar network did not answer. Try again in a minute.");
  } finally {
    clearTimeout(timer);
  }
  return problem("not-ready", "This address has never been used, on mainnet or on testnet.", false);
}

export const money = (cents: number): string => `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
/** Rounded down, so that it never shows more than is there. */
export const amount = ({ units, code }: Holding) => {
  const whole = (units / 10_000_000n).toLocaleString("en-US");
  const cents = String((units % 10_000_000n) / 100_000n).padStart(2, "0");
  return units < 100_000n ? `less than 0.01 ${code}` : `${whole}${cents === "00" ? "" : `.${cents}`} ${code}`;
};
const wait = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return seconds >= 7200 ? `${Math.round(seconds / 3600)} hours` : minutes === 1 ? "about a minute" : `${minutes} minutes`;
};
const signatures = (n: number) => (n === 1 ? "one signature" : `${n === 2 ? "two" : n} signatures`);
const atOnce = ({ atOnceCents: cents, code }: { atOnceCents: number; code?: string }, held: number) =>
  (cents > 0 ? `At most ${code ? amount({ code, issuer: null, units: BigInt(cents) * STROOPS_PER_CENT }) : money(cents)} at once.` : held ? "Nothing more today." : "Nothing. It is empty.");

/** What the answer means, in words: for the page and for the command. `bad`: one key can send everything. `fix`: what the latch would take. */
export function explain({ verdict: v, holdings, smart, latchSignatures }: WalletCheck): { title: string; text: string; bad: boolean; fix?: string } {
  if (v.kind === "vault") {
    return v.frozen
      ? { title: "Nothing. It is frozen.", text: "This is a vault from this app, and somebody has frozen it.", bad: false }
      : { title: atOnce(v, holdings.length), text: `This is a vault from this app. Anything bigger waits ${wait(v.delaySeconds)}, and a panic code stops it.`, bad: false };
  }
  if (v.kind === "latched") {
    return v.frozen
      ? { title: "Nothing. It is frozen.", text: "This wallet has a latch, and someone used it to stop everything.", bad: false }
      : { title: atOnce(v, holdings.length), text: `This wallet has a latch. Anything else waits ${wait(v.delaySeconds)}, and a paper code stops it.`, bad: false };
  }
  if (v.kind === "own-rules") return { title: "Part of it cannot be seen.", text: "This is a smart account with a rule that only its makers can explain. The ledger shows that the rule is there, not what it lets a thief do. Ask them.", bad: false };
  if (v.kind === "contract") return { title: "We cannot tell.", text: "This is a contract with its own rules. Ask who made it what one key may do.", bad: false };
  if (v.kind === "locked") return { title: "Nothing.", text: "The keys on this account are not enough to send money, even together.", bad: false };
  if (v.kind === "several-keys") return { title: "Nothing, with one key.", text: `Sending takes ${v.needed} of its ${v.keys} keys. That helps only if they are not all on the same phone, which nobody can see from here.`, bad: false };
  const fix = !smart ? undefined : latchSignatures === null
    ? "There is a fix for smart wallets, but we have not tried it on a program like this one."
    : `There is a fix for a wallet like this one, with ${signatures(latchSignatures)}.`;
  return holdings.length
    ? { title: "Everything. At once.", text: `${smart ? "This is a smart account, but its rules do not change that. " : ""}${v.keys > 1 ? `It has ${v.keys} keys, and one of them can send all this alone, with no limit and no wait.` : "One key can send all this, with no limit and no wait."}`, bad: true, fix }
    : { title: "Everything you put in.", text: `It is empty now. ${smart ? "It is a smart account, but its rules let one" : "One"} key ${smart ? "" : "can "}send whatever arrives, with no limit and no wait.`, bad: true, fix };
}
