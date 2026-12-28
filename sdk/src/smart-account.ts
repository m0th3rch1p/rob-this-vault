/**
 * Who can send from an OpenZeppelin smart account (`stellar-accounts`), read through its public functions and those of
 * the standard policies. Reads only. A policy this file does not know is reported as unknown, never as a protection.
 */
import { fromBase64 } from "./bytes";
import { MAINNET_READ } from "./network";
import type { Rpc } from "./rpc";
import { hostInvoke, unsignedEnvelope } from "./tx";
import { decodeScVal, sc, toNative, type Native, type ScVal } from "./xdr";

export interface AccountRule {
  /** What its signers may do: anything, call one contract, or something that cannot move money. */
  scope: "anything" | "other" | { contract: string };
  /** Keys, or other Stellar addresses that sign in their own way. */
  signers: Array<{ id: string; address: string | null }>;
  /** How many of the signers it takes. null: something this file cannot read decides. */
  needed: number | null;
  /** The most that may be sent within `ledgers`, in units of the contract it is for. */
  limit: { units: bigint; ledgers: number } | null;
}

export type AccountPower =
  /** One key or address has full control. `address` where it is another Stellar address. */
  | { kind: "one"; address: string | null }
  | { kind: "several"; needed: number; keys: number }
  /** One key can send all of these tokens, and nothing else. */
  | { kind: "tokens"; tokens: string[] }
  | { kind: "unknown" };

/** Any address will do for a call that is only simulated. */
const READER = MAINNET_READ.dollar.issuer;
const MAX_RULES = 40;
type Fields = { [name: string]: Native };

/** undefined: the contract has no such function. null: it has one, and refused. */
async function read(rpc: Rpc, contract: string, fn: string, args: ScVal[]): Promise<{ value: Native; ledger: number } | null | undefined> {
  const sim = await rpc.simulate(unsignedEnvelope({
    source: READER, sequence: 1n, fee: 100, validUntil: 0, operation: { type: "invoke", host: hostInvoke({ contract, fn, args }), auth: [] },
  }));
  const xdr = sim.results?.[0]?.xdr;
  if (sim.error || xdr === undefined) return /MissingValue|non-existent contract function/.test(sim.error ?? "") ? undefined : null;
  return { value: toNative(decodeScVal(fromBase64(xdr))), ledger: sim.latestLedger };
}

/** What the standard policies ask for. */
async function policies(rpc: Rpc, account: string, id: number, addresses: string[], signers: number): Promise<Pick<AccountRule, "needed" | "limit">> {
  // With a policy, any one of the signers is enough unless the policy asks for more.
  let needed: number | null = Math.min(1, signers);
  let limit: AccountRule["limit"] = null;
  for (const policy of addresses) {
    const [threshold, weights, spending] = await Promise.all(["get_threshold", "get_signer_weights", "get_spending_limit_data"].map((fn) => read(rpc, policy, fn, [sc.u32(id), sc.address(account)])));
    const most = spending && (spending.value as Fields | null);
    if (typeof most?.spending_limit === "bigint" && typeof most.period_ledgers === "number") {
      if (!limit || most.spending_limit < limit.units) limit = { units: most.spending_limit, ledgers: most.period_ledgers };
    } else if (threshold && typeof threshold.value === "number" && weights === undefined) {
      if (needed !== null) needed = Math.max(needed, threshold.value);
    } else needed = null;
  }
  return { needed: signers === 0 ? null : needed, limit };
}

/** null where the contract is not such an account. Rules that have ended are left out. */
export async function readAccountRules(rpc: Rpc, account: string): Promise<AccountRule[] | null> {
  const total = (await read(rpc, account, "get_context_rules_count", []))?.value;
  if (typeof total !== "number") return null;
  const found: Array<{ id: number; rule: Fields; ledger: number }> = [];
  // Ids are given out in order and not used again, so a removed rule leaves a gap.
  for (let next = 0; found.length < total;) {
    if (next >= MAX_RULES) return null;
    const ids = Array.from({ length: Math.min(8, total - found.length) }, () => next++);
    const got = await Promise.all(ids.map((id) => read(rpc, account, "get_context_rule", [sc.u32(id)])));
    got.forEach((g, i) => g && found.push({ id: ids[i]!, rule: g.value as Fields, ledger: g.ledger }));
  }
  const active = found.filter(({ rule, ledger }) => typeof rule.valid_until !== "number" || rule.valid_until >= ledger);
  return Promise.all(active.map(async ({ id, rule }): Promise<AccountRule> => {
    const [type, target] = rule.context_type as [string, Native];
    const signers = (rule.signers as Array<[string, Native, Native]>).map((s) => ({
      id: JSON.stringify(s, (_, v) => (v instanceof Uint8Array ? [...v] : v)), address: s[0] === "Delegated" ? String(s[1]) : null,
    }));
    const asked = rule.policies as string[];
    return {
      scope: type === "Default" ? "anything" : type === "CallContract" ? { contract: String(target) } : "other", signers,
      ...(asked.length ? await policies(rpc, account, id, asked, signers.length) : { needed: signers.length, limit: null }),
    };
  }));
}

/** The least it takes to empty the account. A rule over the account itself counts as full control: it can change the rules. */
export function accountPower(rules: AccountRule[], account: string, tokens: string[]): AccountPower {
  const covers = (rule: AccountRule, contract: string) => typeof rule.scope === "object" && rule.scope.contract === contract;
  const full = rules.filter((r) => r.limit === null && (r.scope === "anything" || covers(r, account)));
  const alone = full.filter((r) => r.needed === 1);
  // A key of its own is worse than an address, which may need several signatures in turn.
  const key = alone.find((r) => r.signers.some((s) => s.address === null));
  if (key) return { kind: "one", address: null };
  if (alone[0]) return { kind: "one", address: alone[0].signers[0]!.address };
  const open = tokens.filter((token) => rules.some((r) => covers(r, token) && r.needed === 1 && r.limit === null));
  if (open.length) return { kind: "tokens", tokens: open };
  if (!full.length || full.some((r) => r.needed === null) || rules.some((r) => r.needed === null && tokens.some((t) => covers(r, t)))) return { kind: "unknown" };
  const least = full.reduce((a, b) => (b.needed! < a.needed! ? b : a));
  return { kind: "several", needed: least.needed!, keys: least.signers.length };
}
