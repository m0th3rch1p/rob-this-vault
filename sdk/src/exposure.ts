/**
 * How much could someone take from a wallet if they can sign with one of its keys? Reads public data only.
 * It answers what the ledger can prove and says so where it cannot: where keys are kept is not on the ledger,
 * and neither are the rules of a contract wallet this app does not know.
 */
import { decodeStrKey, fromBase64, toBase64 } from "./bytes";
import { TestnetChain } from "./chain";
import type { Outcome } from "./engine-types";
import { balanceLedgerKey, decodeBalanceEntry } from "./instance";
import { MAINNET_READ, TESTNET, TESTNET_NATIVE_CONTRACT } from "./network";
import { centsOf } from "./queue-items";
import { Rpc, Unreachable, getJson, type FetchLike } from "./rpc";
import { problem } from "./submit";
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
  /** A vault of this app, whose rules are known. */
  | { kind: "vault"; atOnceCents: number; delaySeconds: number; frozen: boolean }
  /** Some other contract. */
  | { kind: "contract" };

export interface WalletCheck {
  address: string;
  network: "mainnet" | "testnet";
  explorerUrl: string;
  verdict: WalletVerdict;
  /** What could be sent: dollars first, then XLM, then the rest. */
  holdings: Holding[];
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
  { name: "mainnet", horizonUrl: MAINNET_READ.horizonUrl, rpcUrls: MAINNET_READ.rpcUrls, explorer: MAINNET_READ.explorer, dollar: MAINNET_READ.dollar, native: MAINNET_READ.nativeContract },
  { name: "testnet", horizonUrl: TESTNET.horizonUrl, rpcUrls: [TESTNET.rpcUrl], explorer: TESTNET.explorer, dollar: TESTNET.dollar, native: TESTNET_NATIVE_CONTRACT },
] as const;
type Network = (typeof NETWORKS)[number];

async function account(net: Network, address: string, fetchFn: FetchLike): Promise<WalletCheck | null> {
  const { status, body } = await getJson(fetchFn, `${net.horizonUrl}/accounts/${address}`);
  if (status === 404) return null;
  if (status !== 200 || !Array.isArray((body as HorizonAccount | null)?.signers)) throw new Unreachable(`network answered ${status}`);
  return { address, network: net.name, explorerUrl: `${net.explorer}/account/${address}`, ...judge(body as HorizonAccount, net.dollar) };
}

async function contract(net: Network, address: string, fetchFn: FetchLike): Promise<WalletCheck | null> {
  let failure: unknown;
  for (const url of net.rpcUrls) {
    try {
      const rpc = new Rpc(url, fetchFn);
      const code = await rpc.contractCode(address);
      if (code === null) return null;
      const read = async (token: string): Promise<bigint> => {
        const answer = await rpc.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [toBase64(balanceLedgerKey(token, address))] });
        const xdr = answer.entries?.[0]?.xdr;
        return xdr ? decodeBalanceEntry(fromBase64(xdr)) : 0n;
      };
      const [dollars, native] = await Promise.all([read(net.dollar.contract), read(net.native)]);
      let verdict: WalletVerdict = { kind: "contract" };
      if (net.name === "testnet" && code === TESTNET.contracts.vaultWasmHash) {
        // Reads only: this key is never funded.
        const chain = new TestnetChain({ net: TESTNET, fetch: fetchFn, feeKey: () => feeKeyFromSeed(new Uint8Array(32).fill(1)), channelsKeys: { get: async () => null, set: async () => {} } });
        const { policy, freezeKind } = await chain.readConfig(address);
        const frozen = freezeKind !== "none";
        verdict = { kind: "vault", frozen, delaySeconds: policy.transferDelayLedgers * TESTNET.ledgerSeconds, atOnceCents: frozen ? 0 : Math.min(centsOf(policy.instantDailyCap), centsOf(dollars)) };
      }
      return {
        address, network: net.name, explorerUrl: `${net.explorer}/contract/${address}`, verdict, poolShares: false,
        holdings: ordered([{ code: net.dollar.code, issuer: net.dollar.issuer, units: dollars }, { code: "XLM", issuer: null, units: native }], net.dollar),
      };
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

/** Looks on the real network first, then on testnet. */
export async function checkWallet(input: string, deps: { fetch?: FetchLike } = {}): Promise<WalletCheck | Extract<Outcome, { status: "problem" }>> {
  const address = input.trim().toUpperCase();
  let kind: string | null = null;
  try {
    kind = looksSecret(input) ? null : decodeStrKey(address).kind;
  } catch { /* said below */ }
  if (kind !== "account" && kind !== "contract") return problem("not-ready", "That is not a Stellar address. It starts with G or C and has 56 characters.", false);
  const fetchFn: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  try {
    for (const net of NETWORKS) {
      const found = await (kind === "account" ? account : contract)(net, address, fetchFn);
      if (found) return found;
    }
  } catch {
    return problem("rpc", "The Stellar network did not answer. Try again in a minute.");
  }
  return problem("not-ready", "This address has never been used, on mainnet or on testnet.", false);
}
