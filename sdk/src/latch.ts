/**
 * The latch: an add-on for a smart wallet that exists already. See contracts/latch.
 *
 * The wallet attaches it with a signature for each of its rules, usually one, and keeps its address, its key and its app.
 * From then on its key can send a limited amount a day at once. Everything else is announced, waits in public, and is
 * thrown away by a freeze.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, toHex, utf8 } from "./bytes";
import { softwareSigner, type VaultSigner } from "./auth";
import type { TestnetChain } from "./chain";
import { tokenCalls } from "./contract";
import type { Outcome } from "./engine-types";
import { walletKeyScVal, walletCall, type SmartWallet, type WalletKey } from "./oz-account";
import { P256_N } from "./p256";
import { decodePanicCode } from "./panic";
import { attachPlan, hasExecute, readAccountRules, wayOut, type AttachPlan } from "./smart-account";
import { problem, type SignedCall } from "./submit";
import type { FeeKey } from "./tx";
import { encodeScVal, sc, toNative, type InvokeContract, type Native, type ScVal } from "./xdr";

export interface LatchSettings {
  /** The token with a daily limit. Everything else always waits. */
  token: string;
  daily: bigint;
  delayLedgers: number;
  /** Public keys that can only freeze: the paper code first, then the alarm PIN. */
  codes: Uint8Array[];
  /** Two or three people, by Stellar address. */
  helpers: string[];
}

export interface LatchState {
  settings: LatchSettings;
  /** The wallet's rules it is on. */
  rules: number[];
  /** null: open. Otherwise the code that froze it, or the helpers. */
  frozenBy: number | "helpers" | null;
  waiting: Array<{ id: number; readyAtLedger: number; expiresAtLedger: number; contract: string; fn: string }>;
  rescue: { left: number; readyAtLedger: number } | null;
  stamp: Uint8Array;
}

export type HelperVote = { open: LatchSettings } | { rescue: InvokeContract[] };

const settingsScVal = (s: LatchSettings): ScVal => sc.struct({
  token: sc.address(s.token), daily: sc.i128(s.daily), delay: sc.u32(s.delayLedgers), codes: sc.vec(s.codes.map(sc.bytes)), helpers: sc.vec(s.helpers.map(sc.address)),
});
/** The settings as the bytes of an XDR `ScVal`, for a wallet that adds policies with a client of its own. */
export const latchParams = (settings: LatchSettings): Uint8Array => encodeScVal(settingsScVal(settings));
const callScVal = (c: InvokeContract): ScVal => sc.struct({ contract: sc.address(c.contract), function: sc.symbol(c.fn), args: sc.vec(c.args) });

/** The key a paper code stands for. The same writing as a vault's panic code, but a key of its own. */
export function latchCodeSigner(seed: Uint8Array): VaultSigner {
  let scalar = sha256(concat(utf8("orbit-latch-code-v1"), seed));
  while (BigInt(`0x${toHex(scalar)}`) === 0n || BigInt(`0x${toHex(scalar)}`) >= P256_N) scalar = sha256(scalar);
  return softwareSigner(scalar);
}

type Fields = { [name: string]: Native };

/** The value `get` returns, or null for a wallet without a latch. */
export function decodeLatch(value: Native): LatchState | null {
  const v = value as Fields | null;
  if (!v) return null;
  const s = v.settings as Fields;
  const [freeze, code] = v.freeze as [string, number?];
  const left = (v.rescue as Native[]).length;
  return {
    settings: { token: s.token as string, daily: BigInt(s.daily as bigint), delayLedgers: s.delay as number, codes: s.codes as Uint8Array[], helpers: s.helpers as string[] },
    rules: v.rules as number[],
    frozenBy: freeze === "No" ? null : freeze === "ByCode" ? code! : "helpers",
    waiting: (v.waiting as Fields[]).map((w) => ({
      id: w.id as number, readyAtLedger: w.ready_at as number, expiresAtLedger: w.expires_at as number, contract: (w.call as Fields).contract as string, fn: (w.call as Fields).function as string,
    })),
    rescue: left ? { left, readyAtLedger: v.rescue_at as number } : null,
    stamp: v.stamp as Uint8Array,
  };
}

/** Calls of the wallet's own contract. They are the same in every wallet program that can carry a latch. */
export const walletCalls = (wallet: SmartWallet) => {
  const call = (fn: string, ...args: ScVal[]): InvokeContract => ({ contract: wallet.address, fn, args });
  const signer = (key: WalletKey) => walletKeyScVal(wallet, key);
  return {
    execute: (c: InvokeContract) => call("execute", sc.address(c.contract), sc.symbol(c.fn), sc.vec(c.args)),
    addPolicy: (rule: number, policy: string, settings: ScVal) => call("add_policy", sc.u32(rule), sc.address(policy), settings),
    /** `place`: of the policy in the rule. The oldest wallets want its address instead. */
    removePolicy: (rule: number, policy: string, place = 0) => call("remove_policy", sc.u32(rule), wallet.library === 5 ? sc.address(policy) : sc.u32(place)),
    addSigner: (rule: number, key: WalletKey) => call("add_signer", sc.u32(rule), signer(key)),
    removeSigner: (rule: number, key: WalletKey, id = 0) => call("remove_signer", sc.u32(rule), wallet.library === 5 ? signer(key) : sc.u32(id)),
    upgrade: (wasmHash: Uint8Array, by: string) => call("upgrade", sc.bytes(wasmHash), sc.address(by)),
    /** A rule for calls to the wallet itself that no key signs: its only policy decides. */
    addRuleWithoutKeys: (name: string, policy: string, settings: ScVal) => call(
      "add_context_rule", sc.vec([sc.symbol("CallContract"), sc.address(wallet.address)]), { t: "string", v: name }, sc.void(), sc.vec([]), { t: "map", v: [[sc.address(policy), settings]] },
    ),
  };
};

/** What the owner signs to attach the latch, in this order. */
export function attachCalls(wallet: SmartWallet, plan: AttachPlan, latch: string, settings: LatchSettings): InvokeContract[] {
  const calls = walletCalls(wallet);
  const value = settingsScVal(settings);
  return [...(plan.wayOut ? [calls.addRuleWithoutKeys("rescue", latch, value)] : []), ...plan.rules.map((rule) => calls.addPolicy(rule, latch, value))];
}

/** Everything a wallet, its owner's helpers and a stranger with the code can do with one latch contract. */
export function latchOn(chain: TestnetChain, latch: string, wallet: SmartWallet) {
  const { net } = chain.deps;
  const calls = walletCalls(wallet);
  const at = (fn: string, ...args: ScVal[]): InvokeContract => ({ contract: latch, fn, args });
  const me = sc.address(wallet.address);
  const sign = (call: InvokeContract, keys: WalletKey[], twins?: InvokeContract[], rule?: number, nonce?: SignedCall["nonce"]): Promise<Outcome> =>
    chain.call(walletCall(net.passphrase, wallet, call, keys, twins, rule, nonce));
  const rules = () => readAccountRules(chain.deps.rpc, wallet.address, latch);
  /** The latch cannot be entered from outside while it is being asked, so the wallet calls it itself. */
  const own = (key: WalletKey, fn: string, args: ScVal[], nonce?: SignedCall["nonce"]) => sign(calls.execute(at(fn, me, ...args)), [key], undefined, undefined, nonce);
  const state = async () => decodeLatch(toNative(await chain.view(latch, "get", [me])));
  /** A helper's vote, for the helper to sign: with an ordinary account, or with a smart wallet. */
  const ballot = (helper: string, vote: HelperVote): InvokeContract => at("vote", sc.address(helper), me,
    "open" in vote ? sc.vec([sc.symbol("Open"), settingsScVal(vote.open)]) : sc.vec([sc.symbol("Rescue"), sc.vec(vote.rescue.map(callScVal))]));

  return {
    calls,
    state,
    /** What the key can send at once now. */
    left: async (): Promise<bigint> => BigInt(toNative(await chain.view(latch, "left", [me])) as bigint),
    /** Puts the latch on every rule that can send. One signature for a wallet with one rule and no other policy. */
    attach: async (key: WalletKey, settings: LatchSettings): Promise<Outcome> => {
      const [now, executes] = await Promise.all([rules(), hasExecute(chain.deps.rpc, wallet.address)]);
      if (!now || !executes) return problem("not-ready", "This wallet cannot carry the latch: it has no way to announce a payment.", false);
      const plan = attachPlan(now, wallet.address);
      let last: Outcome = problem("not-ready", "No single key has full control of this wallet, or the latch is on all of it already.", false);
      for (const call of plan ? attachCalls(wallet, plan, latch, settings) : []) {
        last = await sign(call, [key], undefined, plan!.main);
        if (last.status !== "accepted") break;
      }
      return last;
    },
    /** Any call signed with the wallet's key. `twins`: calls that would pass, to size a refusal from. */
    sign: (key: WalletKey, call: InvokeContract, twins?: InvokeContract[]) => sign(call, [key], twins),
    /** `nonce`: the payment's number, for one that calls for help. `alarmNumbers` picks it. */
    pay: (key: WalletKey, token: string, to: string, amount: bigint, twins?: InvokeContract[], nonce?: SignedCall["nonce"]) =>
      sign(tokenCalls(token).transfer(wallet.address, to, amount), [key], twins, undefined, nonce),
    announce: async (key: WalletKey, call: InvokeContract, nonce?: SignedCall["nonce"]): Promise<Outcome> => {
      const now = await state();
      return now ? own(key, "announce", [sc.bytes(now.stamp), callScVal(call)], nonce) : problem("not-ready", "This wallet has no latch.", false);
    },
    cancel: (key: WalletKey, id: number) => own(key, "cancel", [sc.u32(id)]),
    change: (key: WalletKey, settings: LatchSettings) => own(key, "change", [settingsScVal(settings)]),
    stopRescue: (key: WalletKey) => own(key, "stop_rescue", []),
    /** From any device, with the code alone. */
    freeze: async (code: string | VaultSigner): Promise<Outcome> => {
      let key: VaultSigner;
      try {
        key = typeof code === "string" ? latchCodeSigner(decodePanicCode(code)) : code;
      } catch (e) {
        return problem("wrong-code", (e as Error).message);
      }
      const now = await state();
      if (!now?.settings.codes.some((c) => toHex(c) === toHex(key.publicKey))) return problem("wrong-code", "That code does not freeze this wallet.");
      const challenge = toNative(await chain.view(latch, "challenge", [me])) as Uint8Array;
      const call = at("freeze", me, sc.bytes(key.publicKey), sc.bytes(await key.sign(challenge)));
      return chain.call({ vault: wallet.address, call, signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: wallet.verifiers });
    },
    ballot,
    /** A helper votes from an ordinary Stellar account. */
    vote: (helper: FeeKey, vote: HelperVote): Promise<Outcome> => chain.callAs(helper, ballot(helper.address, vote)),
    /** One call of a rescue whose wait is over. Nobody signs it: the latch lets exactly this call through. */
    finish: async (call: InvokeContract) => sign(call, [], undefined, wayOut(await rules() ?? []) ?? 0),
  };
}
export type LatchOn = ReturnType<typeof latchOn>;

/** The latch for a wallet that is made with it, so that there is no moment without a limit. */
export const latchPolicy = (latch: string, settings: LatchSettings): [string, ScVal] => [latch, settingsScVal(settings)];

/** Creates a wallet that runs one of the programs from mainnet, with one key and one rule. */
export async function createWallet(
  chain: TestnetChain, payer: FeeKey, salt: Uint8Array, program: string, wallet: Omit<SmartWallet, "address">, key: WalletKey, policies: Array<[string, ScVal]> = [],
): Promise<{ wallet: SmartWallet; hash: string }> {
  const { address, hash } = await chain.create(payer, salt, program, [sc.vec([walletKeyScVal(wallet, key)]), { t: "map", v: policies.map(([policy, settings]) => [sc.address(policy), settings]) }], "Creating the wallet");
  return { wallet: { ...wallet, address }, hash };
}
