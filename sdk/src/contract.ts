/**
 * The vault's interface: how every argument is encoded and every view is decoded.
 * Struct fields are symbol keys in lexical order, enum variants are `[Symbol, ...fields]`,
 * integer enums are plain u32. That is what `#[contracttype]` produces.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { encodeScVal, sc, toNative, type InvokeContract, type Native, type ScVal } from "./xdr";

export const KEY_KIND = { p256: 0, webauthn: 1 } as const;
export type KeyKind = keyof typeof KEY_KIND;
export interface VaultKey { kind: KeyKind; publicKey: Uint8Array }

export interface Verifiers { p256: string; webauthn: string }
export interface OracleConfig { oracle: string; asset: { other: string }; decimals: number }
export interface Policy {
  token: string;
  instantDailyCap: bigint;
  transferDelayLedgers: number;
  recoveryDelayLedgers: number;
}
export interface Protection { recoveryKey: VaultKey | null; guardians: VaultKey[]; freezeKeys: VaultKey[] }
export interface SessionGrant {
  key: VaultKey;
  token: string;
  maxPerTx: bigint;
  dailyCap: bigint;
  expiresAtLedger: number;
  destinations: string[];
}
export type Change =
  | { type: "SetRecoveryKey"; keys: VaultKey[] }
  | { type: "SetGuardians"; keys: VaultKey[] }
  | { type: "AddFreezeKey"; key: VaultKey }
  | { type: "RemoveFreezeKey"; publicKey: Uint8Array }
  | { type: "RaiseDailyCap"; cap: bigint }
  | { type: "AddSession"; grant: SessionGrant }
  | { type: "SetOracle"; oracle: OracleConfig };
export type Initiator = { type: "RecoveryKey" } | { type: "Guardians"; i: number; j: number };
export const FREEZE_KINDS = ["none", "recovery", "panic"] as const;
export type FreezeKind = (typeof FREEZE_KINDS)[number];

const variant = (name: string, ...fields: ScVal[]): ScVal => sc.vec([sc.symbol(name), ...fields]);
const u32 = sc.u32;
const i128 = sc.i128;

export function keyScVal(key: VaultKey): ScVal {
  return sc.struct({ kind: u32(KEY_KIND[key.kind]), public_key: sc.bytes(key.publicKey) });
}
const keys = (list: VaultKey[]): ScVal => sc.vec(list.map(keyScVal));

export function verifiersScVal(v: Verifiers): ScVal {
  return sc.struct({ p256: sc.address(v.p256), webauthn: sc.address(v.webauthn) });
}
export function oracleScVal(o: OracleConfig): ScVal {
  return sc.struct({ asset: variant("Other", sc.symbol(o.asset.other)), decimals: u32(o.decimals), oracle: sc.address(o.oracle) });
}
export function policyScVal(p: Policy): ScVal {
  return sc.struct({
    token: sc.address(p.token),
    instant_daily_cap: i128(p.instantDailyCap),
    transfer_delay_ledgers: u32(p.transferDelayLedgers),
    recovery_delay_ledgers: u32(p.recoveryDelayLedgers),
  });
}
export function protectionScVal(p: Protection): ScVal {
  return sc.struct({
    recovery_key: keys(p.recoveryKey ? [p.recoveryKey] : []),
    guardians: keys(p.guardians),
    freeze_keys: keys(p.freezeKeys),
  });
}
export function sessionGrantScVal(g: SessionGrant): ScVal {
  return sc.struct({
    key: keyScVal(g.key),
    token: sc.address(g.token),
    max_per_tx: i128(g.maxPerTx),
    daily_cap: i128(g.dailyCap),
    expires_at_ledger: u32(g.expiresAtLedger),
    destinations: sc.vec(g.destinations.map(sc.address)),
  });
}
export function changeScVal(c: Change): ScVal {
  switch (c.type) {
    case "SetRecoveryKey":
    case "SetGuardians": return variant(c.type, keys(c.keys));
    case "AddFreezeKey": return variant(c.type, keyScVal(c.key));
    case "RemoveFreezeKey": return variant(c.type, sc.bytes(c.publicKey));
    case "RaiseDailyCap": return variant(c.type, i128(c.cap));
    case "AddSession": return variant(c.type, sessionGrantScVal(c.grant));
    case "SetOracle": return variant(c.type, oracleScVal(c.oracle));
  }
}
export function initiatorScVal(i: Initiator): ScVal {
  return i.type === "RecoveryKey" ? variant("RecoveryKey") : variant("Guardians", u32(i.i), u32(i.j));
}

export function constructorArgs(input: {
  owner: VaultKey; verifiers: Verifiers; oracle: OracleConfig; policy: Policy; protection: Protection;
}): ScVal[] {
  return [keyScVal(input.owner), verifiersScVal(input.verifiers), oracleScVal(input.oracle), policyScVal(input.policy), protectionScVal(input.protection)];
}

/** Every call the vault and its token accept, as data ready to authorize. */
export function vaultCalls(vault: string) {
  const call = (fn: string, ...args: ScVal[]): InvokeContract => ({ contract: vault, fn, args });
  return {
    queueTransfer: (token: string, to: string, amount: bigint) => call("queue_transfer", sc.address(token), sc.address(to), i128(amount)),
    executeTransfer: (id: number) => call("execute_transfer", u32(id)),
    queueChange: (change: Change) => call("queue_change", changeScVal(change)),
    executeChange: (id: number) => call("execute_change", u32(id)),
    cancelQueued: (id: number) => call("cancel_queued", u32(id)),
    lowerDailyCap: (cap: bigint) => call("lower_daily_cap", i128(cap)),
    revokeSession: (ruleId: number) => call("revoke_session", u32(ruleId)),
    enrollProtection: (p: Protection) => call("enroll_protection", protectionScVal(p)),
    setFrozen: (frozen: boolean) => call("set_frozen", sc.bool(frozen)),
    removeFreezeKey: (key: VaultKey) => call("remove_freeze_key", keyScVal(key)),
    initiateRecovery: (initiator: Initiator, newOwner: VaultKey, proof: Uint8Array) =>
      call("initiate_recovery", initiatorScVal(initiator), keyScVal(newOwner), sc.bytes(proof)),
    vetoRecovery: () => call("veto_recovery"),
    vetoRecoveryCosigned: (cosigner: Uint8Array) => call("veto_recovery_cosigned", sc.bytes(cosigner)),
    finalizeRecovery: () => call("finalize_recovery"),
  };
}

export const tokenCalls = (token: string) => ({
  transfer: (from: string, to: string, amount: bigint): InvokeContract =>
    ({ contract: token, fn: "transfer", args: [sc.address(from), sc.address(to), i128(amount)] }),
  approve: (from: string, spender: string, amount: bigint, expirationLedger: number): InvokeContract =>
    ({ contract: token, fn: "approve", args: [sc.address(from), sc.address(spender), i128(amount), u32(expirationLedger)] }),
  burn: (from: string, amount: bigint): InvokeContract =>
    ({ contract: token, fn: "burn", args: [sc.address(from), i128(amount)] }),
});

/** Same bytes as the contract's `recovery_challenge`: the proposed owner signs this. */
export function recoveryChallenge(vault: string, newOwner: VaultKey): Uint8Array {
  return sha256(encodeScVal(sc.vec([sc.symbol("recover"), sc.address(vault), keyScVal(newOwner)])));
}

// ---- decoding ---------------------------------------------------------------

type Obj = { [k: string]: Native };
const obj = (v: Native): Obj => {
  if (v === null || typeof v !== "object" || Array.isArray(v) || v instanceof Uint8Array) throw new Error("unexpected value from the vault");
  return v;
};
const list = (v: Native): Native[] => {
  if (!Array.isArray(v)) throw new Error("unexpected value from the vault");
  return v;
};
const num = (v: Native): number => {
  if (typeof v !== "number" && typeof v !== "bigint") throw new Error("unexpected value from the vault");
  return Number(v);
};
const big = (v: Native): bigint => {
  if (typeof v !== "number" && typeof v !== "bigint") throw new Error("unexpected value from the vault");
  return BigInt(v);
};
const str = (v: Native): string => {
  if (typeof v !== "string") throw new Error("unexpected value from the vault");
  return v;
};
const bytes = (v: Native): Uint8Array => {
  if (!(v instanceof Uint8Array)) throw new Error("unexpected value from the vault");
  return v;
};

export function decodeKey(v: Native): VaultKey {
  const o = obj(v);
  const kind = (Object.keys(KEY_KIND) as KeyKind[]).find((k) => KEY_KIND[k] === num(o.kind!));
  if (!kind) throw new Error("unknown key kind");
  return { kind, publicKey: bytes(o.public_key!) };
}

export interface VaultConfig {
  owner: VaultKey;
  recoveryKey: VaultKey | null;
  guardians: VaultKey[];
  freezeKeys: VaultKey[];
  verifiers: Verifiers;
  oracle: OracleConfig;
  policy: Policy;
  freezeKind: FreezeKind;
  lockdownUntilLedger: number;
  productionDelays: boolean;
}

export function decodeConfig(v: ScVal): VaultConfig {
  const o = obj(toNative(v));
  const verifiers = obj(o.verifiers!);
  const oracle = obj(o.oracle!);
  const asset = list(oracle.asset!);
  const policy = obj(o.policy!);
  const freezeKind = FREEZE_KINDS[num(o.freeze_kind!)];
  if (!freezeKind) throw new Error("unknown freeze state");
  const recovery = list(o.recovery_key!).map(decodeKey);
  return {
    owner: decodeKey(o.owner!),
    recoveryKey: recovery[0] ?? null,
    guardians: list(o.guardians!).map(decodeKey),
    freezeKeys: list(o.freeze_keys!).map(decodeKey),
    verifiers: { p256: str(verifiers.p256!), webauthn: str(verifiers.webauthn!) },
    oracle: { oracle: str(oracle.oracle!), asset: { other: str(asset[1]!) }, decimals: num(oracle.decimals!) },
    policy: {
      token: str(policy.token!),
      instantDailyCap: big(policy.instant_daily_cap!),
      transferDelayLedgers: num(policy.transfer_delay_ledgers!),
      recoveryDelayLedgers: num(policy.recovery_delay_ledgers!),
    },
    freezeKind,
    lockdownUntilLedger: num(o.lockdown_until_ledger!),
    productionDelays: o.production_delays === true,
  };
}

export interface QueuedTransfer {
  id: number; token: string; to: string; amount: bigint; executableAtLedger: number; expiresAtLedger: number;
}
export interface QueuedChange {
  id: number; change: { type: string; fields: Native[] }; executableAtLedger: number; expiresAtLedger: number;
}
export interface Queue { transfers: QueuedTransfer[]; changes: QueuedChange[] }

export function decodeQueue(v: ScVal): Queue {
  const o = obj(toNative(v));
  const entries = (m: Native) => Object.entries(obj(m)).map(([id, item]) => [Number(id), obj(item)] as const).sort((a, b) => a[0] - b[0]);
  return {
    transfers: entries(o.transfers!).map(([id, t]) => ({
      id, token: str(t.token!), to: str(t.to!), amount: big(t.amount!),
      executableAtLedger: num(t.executable_at_ledger!), expiresAtLedger: num(t.expires_at_ledger!),
    })),
    changes: entries(o.changes!).map(([id, c]) => {
      const [type, ...fields] = list(c.change!);
      return {
        id, change: { type: str(type!), fields },
        executableAtLedger: num(c.executable_at_ledger!), expiresAtLedger: num(c.expires_at_ledger!),
      };
    }),
  };
}

export type Role = "Owner" | "Unfreeze" | "Freeze" | "Recovery" | "Guardians";
export interface Rule { id: number; role: Role; args: Native[] }

export function decodeRules(v: ScVal): Rule[] {
  return Object.entries(obj(toNative(v)))
    .map(([id, value]) => {
      const [role, ...args] = list(value);
      return { id: Number(id), role: str(role!) as Role, args };
    })
    .sort((a, b) => a.id - b.id);
}

export interface PendingRecovery { newOwner: VaultKey; initiator: string; executableAtLedger: number }

export function decodePending(v: ScVal): PendingRecovery | null {
  const native = toNative(v);
  if (native === null) return null;
  const o = obj(native);
  return { newOwner: decodeKey(o.new_owner!), initiator: str(list(o.initiator!)[0]!), executableAtLedger: num(o.executable_at_ledger!) };
}

export const decodeAmount = (v: ScVal): bigint => big(toNative(v));
export function decodeBytes(v: ScVal): Uint8Array {
  if (v.t !== "bytes") throw new Error("expected bytes");
  return v.v;
}

export const decodeBool = (v: ScVal): boolean => toNative(v) === true;
