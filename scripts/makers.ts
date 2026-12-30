/**
 * Who can send everything from a smart wallet, read from its storage. For the programs of four makers, whose source is
 * public:
 *
 *   OpenZeppelin   github.com/OpenZeppelin/stellar-contracts, packages/accounts
 *   Passkey Kit    github.com/stellar/passkey-kit, contracts/smart-wallet
 *   Crossmint      github.com/Crossmint/stellar-smart-account
 *   Meridian Pay   github.com/stellar-experimental/meridian-pay-sdp-backend, contracts/smart-wallet
 */
import { toHex } from "../sdk/src/bytes";
import { accountPower, type AccountRule } from "../sdk/src/smart-account";
import type { Native } from "../sdk/src/xdr";
import type { Contract, Entry } from "./state";

type Fields = { [name: string]: Native };
/** Who can send everything at once: keys that need nobody else, or why there is none. `ask`: an address that has to be asked, because what is stored does not say it. */
export type Power = { alone: string[] } | { ask: string } | "several" | "limited" | "not read";

export interface Wallet extends Contract {
  address: string;
  /** What its program can be asked to do. */
  functions: string[];
  entries: Entry[];
  /** What policies keep about it, by their address and the number of the rule. */
  policies: Map<string, Native>;
}

export const fields = (v: Native | undefined): Fields | null => (v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array) ? v : null);
export const list = (v: Native | undefined): Native[] => (Array.isArray(v) ? v : []);
const idOf = (v: Native | undefined): string => (v instanceof Uint8Array ? toHex(v) : String(v));
const kindOf = (entry: Entry): string => String(list(entry.key)[0]);
/** The values under one name, by what stands after it. */
const under = (wallet: Wallet, name: string) => new Map(wallet.entries.filter((e) => kindOf(e) === name).map((e) => [idOf(list(e.key)[1]), e.value]));

/**
 * stellar-accounts: rules, each with signers and policies. Older releases keep the parts of a rule in entries of their own.
 * A few wallets keep them in yet another way, or with policies that are not known here. They can still be asked for their rules.
 */
function openZeppelin(wallet: Wallet, ledger: number): Power {
  const itself = { ask: wallet.address };
  const [rules, signers, policies] = ["ContextRuleData", "SignerData", "PolicyData"].map((name) => under(wallet, name)) as [Map<string, Native>, Map<string, Native>, Map<string, Native>];
  const [heads, oldSigners, oldPolicies] = ["Meta", "Signers", "Policies"].map((name) => under(wallet, name)) as [Map<string, Native>, Map<string, Native>, Map<string, Native>];
  const found: AccountRule[] = [];
  for (const [id, value] of [...rules, ...heads]) {
    const rule = fields(value);
    if (!rule) return itself;
    if (typeof rule.valid_until === "number" && rule.valid_until < ledger) continue;
    const who = rules.has(id) ? list(rule.signer_ids).map((n) => fields(signers.get(idOf(n)))?.signer) : list(oldSigners.get(id));
    const asked = rules.has(id) ? list(rule.policy_ids).map((n) => fields(policies.get(idOf(n)))?.policy) : list(oldPolicies.get(id));
    const [type, target] = list(rule.context_type);
    // With a policy, any one of the signers is enough unless the policy asks for more.
    let needed: number | null = asked.length ? Math.min(1, who.length) : who.length;
    let limit: AccountRule["limit"] = null;
    for (const policy of asked) {
      const kept = wallet.policies.get(`${String(policy)} ${id}`);
      const most = fields(kept);
      if (typeof most?.spending_limit === "bigint" && typeof most.period_ledgers === "number") limit = { units: most.spending_limit, ledgers: most.period_ledgers };
      else if (typeof kept === "number") needed &&= Math.max(needed, kept);
      else needed = null;
    }
    found.push({
      id: Number(id), scope: type === "Default" ? "anything" : type === "CallContract" ? { contract: String(target) } : "other",
      signers: who.map((s) => ({ id: list(s).slice(1).map(idOf).join(" "), address: list(s)[0] === "Delegated" ? String(list(s)[1]) : null })),
      needed: who.length ? needed : null, limit, latched: false, policies: asked.length,
    });
  }
  if (!found.length) return itself;
  const power = accountPower(found, wallet.address, []);
  if (power.kind !== "one") return power.kind === "several" ? "several" : found.some((r) => r.needed === null) ? itself : "limited";
  // The signer is an ordinary account. The signers of that account decide.
  if (power.address !== null) return { ask: power.address };
  return { alone: found.filter((r) => r.needed === 1 && r.limit === null && r.scope !== "other").flatMap((r) => r.signers).filter((s) => s.address === null).map((s) => s.id) };
}

/**
 * Passkey Kit: each signer has an end and limits of its own. Without limits it may sign anything, alone. The first release,
 * which had no constructor yet, wrote both down in another way, and "no limits" as an empty list.
 */
function passkeyKit(wallet: Wallet, ledger: number): Power {
  const first = !wallet.functions.includes("__constructor");
  const keys = wallet.entries.filter((e) => ["Ed25519", "Secp256r1"].includes(kindOf(e))).map((e) => {
    const [end, limits] = list(e.value).slice(-2) as [Native, Native];
    return { id: idOf(list(e.key)[1]), old: !Array.isArray(end), end: Array.isArray(end) ? end[0]! : end, limits: list(limits)[0] };
  });
  // A wallet that was moved to a newer program with the old entries in it: its program cannot read them either.
  if (!keys.length || keys.some((k) => k.old !== first)) return "not read";
  const free = (limits: Native | undefined) => (first ? Object.keys(fields(limits) ?? { some: true }).length === 0 : limits === null);
  const alone = keys.filter((k) => free(k.limits) && (k.end === null || Number(k.end) >= ledger));
  return alone.length ? { alone: alone.map((k) => k.id) } : "limited";
}

/** Crossmint: an admin may do anything. Another signer may too, except change the wallet, unless it has policies or an end. */
function crossmint(wallet: Wallet, _ledger: number, closed: string): Power {
  const now = BigInt(Math.floor(Date.parse(closed) / 1000));
  const signers = wallet.entries.filter((e) => ["Ed25519", "Secp256r1", "Webauthn", "MlDsa65", "MlDsa87", "Multisig"].includes(kindOf(e)));
  const alone = signers.filter((e) => {
    // Newer releases put the version around it.
    const value = list(e.value);
    const [role, policies, ends] = list(/^V\d+$/.test(String(value[0])) ? list(value[1])[2] : value[2]);
    return kindOf(e) !== "Multisig" && (role === "Admin" || (role === "Standard" && policies === null && (ends === 0n || BigInt(ends as bigint) >= now)));
  });
  return !signers.length ? "not read" : alone.length ? { alone: alone.map((e) => idOf(list(e.key)[1])) } : signers.some((e) => kindOf(e) === "Multisig") ? "several" : "limited";
}

/** Meridian Pay, the wallet of Stellar's conference in 2025: one key, and an address that may replace it. */
function meridianPay(wallet: Wallet): Power {
  const key = wallet.storage().find(([name]) => list(name)[0] === "Signer")?.[1];
  return key instanceof Uint8Array ? { alone: [toHex(key)] } : "not read";
}

/** The names of the entries that are read here. */
export const NAMES = ["ContextRuleData", "SignerData", "PolicyData", "Meta", "Signers", "Policies", "AccountContext", "Ed25519", "Secp256r1", "Webauthn", "MlDsa65", "MlDsa87", "Multisig"];

/** Known by what their programs can be asked to do. */
export const MAKERS: Array<{ name: string; is: (functions: string[]) => boolean; power: (wallet: Wallet, ledger: number, closed: string) => Power }> = [
  { name: "OpenZeppelin", is: (f) => f.includes("get_context_rule"), power: openZeppelin },
  { name: "Passkey Kit", is: (f) => ["add_signer", "update_signer", "remove_signer", "update_contract_code"].every((name) => f.includes(name)), power: passkeyKit },
  { name: "Crossmint", is: (f) => ["install_plugin", "is_deployed"].every((name) => f.includes(name)), power: crossmint },
  { name: "Meridian Pay", is: (f) => f.filter((name) => name !== "_").length === 3 && f.includes("rotate_signer"), power: meridianPay },
  { name: "others", is: () => true, power: () => "not read" },
];

export const makerOf = (wallet: Wallet) => MAKERS.find((m) => m.is(wallet.functions))!;
