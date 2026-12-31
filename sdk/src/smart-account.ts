/**
 * Who can send from an OpenZeppelin smart account (`stellar-accounts`), read through its public functions and those of
 * the standard policies. Reads only. A policy this file does not know is reported as unknown, never as a protection.
 */
import { fromBase64 } from "./bytes";
import { decodeLatch, type LatchState } from "./latch";
import { MAINNET_READ } from "./network";
import type { Rpc } from "./rpc";
import { hostInvoke, unsignedEnvelope } from "./tx";
import { decodeScVal, sc, toNative, type Native, type ScVal } from "./xdr";

export interface AccountRule {
  id: number;
  /** What its signers may do: anything, call one contract, or something that cannot move money. */
  scope: "anything" | "other" | { contract: string };
  /** Keys, or other Stellar addresses that sign in their own way. */
  signers: Array<{ id: string; address: string | null }>;
  /** How many of the signers it takes. null: something this file cannot read decides. */
  needed: number | null;
  /** The most that may be sent within `ledgers`, in units of the contract it is for. */
  limit: { units: bigint; ledgers: number } | null;
  /** It carries the latch (contracts/latch): whatever it does not send within the limit has to wait. */
  latched: boolean;
  /** How many policies it has besides the latch. */
  policies: number;
}

export type AccountPower =
  /** One key or address has full control. `address` where it is another Stellar address. */
  | { kind: "one"; address: string | null }
  | { kind: "several"; needed: number; keys: number }
  /** One key can send all of these tokens, and nothing else. */
  | { kind: "tokens"; tokens: string[] }
  /** Every rule that could send carries the latch. */
  | { kind: "latched" }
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
async function policies(rpc: Rpc, account: string, id: number, asked: string[], signers: number, latch: string | null): Promise<Pick<AccountRule, "needed" | "limit" | "latched" | "policies">> {
  const latched = latch !== null && asked.includes(latch);
  const addresses = asked.filter((a) => a !== latch);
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
  // With nothing beside it, the latch asks for every signer, as the account did before it came.
  if (latched && !addresses.length) needed = signers;
  return { needed: signers === 0 ? null : needed, limit, latched, policies: addresses.length };
}

/** null where the contract is not such an account. Rules that have ended are left out. `latch`: its address on this network. */
export async function readAccountRules(rpc: Rpc, account: string, latch: string | null = null): Promise<AccountRule[] | null> {
  const total = (await read(rpc, account, "get_context_rules_count", []))?.value;
  if (typeof total !== "number") return null;
  const found: Array<{ id: number; rule: Fields; ledger: number }> = [];
  // Ids are given out in order and not used again, so a removed rule leaves a gap.
  for (let next = 0; found.length < total;) {
    if (next >= MAX_RULES) return null;
    const ids = Array.from({ length: Math.min(8, total - found.length) }, () => next++);
    const got = await Promise.all(ids.map((id) => read(rpc, account, "get_context_rule", [sc.u32(id)])));
    for (const [i, g] of got.entries()) if (g) found.push({ id: ids[i]!, rule: g.value as Fields, ledger: g.ledger });
  }
  const active = found.filter(({ rule, ledger }) => typeof rule.valid_until !== "number" || rule.valid_until >= ledger);
  return Promise.all(active.map(async ({ id, rule }): Promise<AccountRule> => {
    const [type, target] = rule.context_type as [string, Native];
    const signers = (rule.signers as Array<[string, Native, Native]>).map((s) => ({
      id: JSON.stringify(s, (_, v) => (v instanceof Uint8Array ? [...v] : v)), address: s[0] === "Delegated" ? String(s[1]) : null,
    }));
    const asked = rule.policies as string[];
    return {
      id, scope: type === "Default" ? "anything" : type === "CallContract" ? { contract: String(target) } : "other", signers,
      ...(asked.length ? await policies(rpc, account, id, asked, signers.length, latch) : { needed: signers.length, limit: null, latched: false, policies: 0 }),
    };
  }));
}

/** What has to be signed to put the latch on a wallet that exists already. */
export interface AttachPlan {
  /** The rule the wallet's key signs under. */
  main: number;
  /** The rules that still need the latch, the main one last: from then on everything waits. */
  rules: number[];
  /**
   * Nobody signs a rescue, and another policy on the main rule may ask for a signature. The rescue then needs a rule of
   * its own, with the latch and without any key. It comes first.
   */
  wayOut: boolean;
}

/** null where no single key has full control: such a wallet needs a plan of its own. */
export function attachPlan(rules: AccountRule[], account: string): AttachPlan | null {
  const main = rules.find((r) => r.needed === 1 && r.limit === null && (r.scope === "anything" || covers(r, account)));
  if (!main) return null;
  const open = rules.filter((r) => !r.latched && r.scope !== "other" && r !== main).map((r) => r.id);
  return { main: main.id, rules: main.latched ? open : [...open, main.id], wayOut: main.policies > 0 && wayOut(rules) === null };
}

/** The rule a rescue goes through, or null while there is none. */
export const wayOut = (rules: AccountRule[]): number | null => rules.find((r) => r.latched && !r.policies)?.id ?? null;

/** `left`: what its key can still send at once today. */
export async function readLatch(rpc: Rpc, latch: string, account: string): Promise<LatchState & { left: bigint } | null> {
  const [state, left] = await Promise.all(["get", "left"].map((fn) => read(rpc, latch, fn, [sc.address(account)])));
  const found = state ? decodeLatch(state.value) : null;
  return found && left ? { ...found, left: BigInt(left.value as bigint) } : null;
}

const covers = (rule: AccountRule, contract: string): boolean => typeof rule.scope === "object" && rule.scope.contract === contract;

/**
 * Whether the wallet can make a call through its own `execute`. Announcing goes through it, so without it the latch would
 * hold on to everything over the daily amount for good, and could not be taken off again.
 */
export async function hasExecute(rpc: Rpc, account: string): Promise<boolean> {
  return await read(rpc, account, "execute", [sc.address(account), sc.symbol("get_context_rules_count"), sc.vec([])]) !== undefined;
}

/** The least it takes to empty the account. A rule over the account itself counts as full control: it can change the rules. */
export function accountPower(rules: AccountRule[], account: string, tokens: string[]): AccountPower {
  const every = rules.filter((r) => r.limit === null && (r.scope === "anything" || covers(r, account)));
  const full = every.filter((r) => !r.latched);
  const alone = full.filter((r) => r.needed === 1);
  // A key of its own is worse than an address, which may need several signatures in turn.
  const key = alone.find((r) => r.signers.some((s) => s.address === null));
  if (key) return { kind: "one", address: null };
  if (alone[0]) return { kind: "one", address: alone[0].signers[0]!.address };
  const open = tokens.filter((token) => rules.some((r) => covers(r, token) && r.needed === 1 && r.limit === null && !r.latched));
  if (open.length) return { kind: "tokens", tokens: open };
  // One rule without the latch is a way around it, so it counts only where it is on all of them.
  if (every.length && rules.every((r) => r.latched || r.scope === "other")) return { kind: "latched" };
  if (!full.length || full.some((r) => r.needed === null) || rules.some((r) => r.needed === null && tokens.some((t) => covers(r, t)))) return { kind: "unknown" };
  const least = full.reduce((a, b) => (b.needed! < a.needed! ? b : a));
  return { kind: "several", needed: least.needed!, keys: least.signers.length };
}
