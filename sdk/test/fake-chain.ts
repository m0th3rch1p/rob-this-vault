/** A stand-in for testnet that keeps just enough state for the engine's transitions. */
import { toHex } from "../src/bytes";
import { ChainProblem, type ChainPort, type Outfit } from "../src/chain";
import type { PendingRecovery, Queue, Rule, VaultConfig, VaultKey } from "../src/contract";
import { createEngine, DEMO, type EngineDeps } from "../src/engine";
import { signersOf } from "../src/freeze";
import type { Outcome } from "../src/engine-types";
import type { Signed, SignedPayment } from "../src/signed";
import { TESTNET, type VaultNetwork } from "../src/network";
import { p256PublicKey } from "../src/p256";
import { RecordStore, memoryStorage } from "../src/store";
import { problem, type SignedCall } from "../src/submit";
import { encodeInvocation, sc, toNative, type Native, type ScVal } from "../src/xdr";
import { PasskeyCancelled, type PasskeyProvider } from "../src/webauthn";

export const NET: VaultNetwork = { ...TESTNET, contracts: { ...TESTNET.contracts, vaultWasmHash: "ab".repeat(32) } };

const key = (v: Native): VaultKey => {
  const o = v as { kind: number; public_key: Uint8Array };
  return { kind: o.kind === 1 ? "webauthn" : "p256", publicKey: o.public_key };
};

export class FakeChain implements ChainPort {
  readonly net = NET;
  log: string[] = [];
  /** Operation name to the number of times it should fail. */
  failures = new Map<string, number>();
  config: VaultConfig | null = null;
  queuedForThief = false;
  balances = new Map<string, bigint>();
  calls: SignedCall[] = [];
  answer: (call: SignedCall) => Outcome = () => ({ status: "accepted", sponsoredBy: "fake", proof: { kind: "simulation", ledger: 1 } });
  /** Changes what get_config reads back. */
  tamper: (config: VaultConfig) => VaultConfig = (c) => c;

  private step(name: string): void {
    this.log.push(name);
    const left = this.failures.get(name) ?? 0;
    if (left > 0) {
      this.failures.set(name, left - 1);
      throw new ChainProblem(problem("rpc", `${name} failed`));
    }
  }

  async latestLedger() { return 1000; }
  async ensureAccount() { this.step("account"); }
  async outfit(_bank: unknown, _wanted: Outfit[]) { this.step("outfit"); }
  async contractExists() { return this.config !== null; }
  code: string | null = NET.contracts.vaultWasmHash;
  async codeHash() { return this.code; }
  async deploy(_key: unknown, _salt: Uint8Array, args: ScVal[]) {
    this.step("deploy");
    const [owner, verifiers, oracle, policy, protection] = args.map(toNative) as [Native, any, any, any, any];
    this.config = {
      owner: key(owner),
      recoveryKey: key(protection.recovery_key[0]),
      guardians: protection.guardians.map(key),
      freezeKeys: protection.freeze_keys.map(key),
      verifiers,
      oracle: { oracle: oracle.oracle, asset: { other: oracle.asset[1] }, decimals: oracle.decimals },
      policy: {
        token: policy.token, instantDailyCap: policy.instant_daily_cap,
        transferDelayLedgers: policy.transfer_delay_ledgers, recoveryDelayLedgers: policy.recovery_delay_ledgers,
      },
      freezeKind: "none", lockdownUntilLedger: 0, productionDelays: false,
    };
    return "deploy-hash";
  }
  async readConfig() { this.step("get_config"); return this.tamper(this.config!); }
  async readQueue(): Promise<Queue> {
    if (!this.queuedForThief) return { transfers: [], changes: [] };
    // The thief is whoever the last queued call named.
    const queued = [...this.calls].reverse().find((c) => c.call.fn === "queue_transfer")!;
    const to = toNative(queued.call.args[1]!) as string;
    return { transfers: [{ id: 4, token: NET.dollar.contract, to, amount: DEMO.drain, executableAtLedger: 1120, expiresAtLedger: 9999 }], changes: [] };
  }
  pending: PendingRecovery | null = null;
  async readPending(): Promise<PendingRecovery | null> { return this.pending; }
  ownerRuleId = 0;
  async readRules(): Promise<Rule[]> {
    return [
      { id: this.ownerRuleId, role: "Owner", args: [] }, { id: 3, role: "Guardians", args: [0, 1] }, { id: 4, role: "Guardians", args: [0, 2] },
      { id: 5, role: "Guardians", args: [1, 2] }, { id: 6, role: "Recovery", args: [] }, { id: 7, role: "Freeze", args: [] },
      ...(this.config?.freezeKeys[1] ? [{ id: 8, role: "Freeze" as const, args: [] }] : []),
      ...(this.config?.recoveryKey ? [{ id: 9, role: "Unfreeze" as const, args: [this.config.recoveryKey.publicKey] }] : []),
    ];
  }
  epoch = new Uint8Array(32).fill(1);
  async readEpoch() { return this.epoch; }
  async readRevoked(_vault: string, _key: Uint8Array) { return false; }
  remaining = DEMO.instantDailyCap as bigint;
  /** Like the contract: a frozen vault says 0, whatever was spent. */
  async readInstantRemaining() { return (this.config?.freezeKind ?? "none") === "none" ? this.remaining : 0n; }
  /** What the ledger says about who froze it: from the calls made here, or fixed by a test. */
  origin: boolean | null | "calls" = "calls";
  freezes: Array<SignedPayment & { by: string[] }> = [];
  async frozenBy(_vault: string, key: Uint8Array): Promise<SignedPayment | false | null> {
    this.log.push("frozenBy");
    if (this.origin === true) return { txHash: "freeze", ledger: 990, entry: { credentials: null, invocation: new Uint8Array(0) } };
    return this.origin === "calls" ? this.freezes.find((f) => f.by.includes(toHex(key))) ?? false : this.origin;
  }
  /** What the owner signed since the vault was last opened, with the number that each payment carries. */
  signed: SignedPayment[] = [];
  opened = 0;
  async signedSince(_vault: string, from: number, to: number): Promise<Signed> {
    this.log.push("signedSince");
    return { payments: this.signed.filter((p) => p.ledger >= from && p.ledger <= to), opened: this.opened >= from && this.opened <= to, lookedTo: to };
  }
  protected async publish(input: SignedCall, ledger: number): Promise<void> {
    const freezes = input.call.fn === "set_frozen" ? toNative(input.call.args[0]!) === true : null;
    if (freezes === false) {
      this.signed = [];
      this.freezes = [];
      this.opened = ledger;
    }
    if (!freezes && input.call.fn !== "transfer" && input.call.fn !== "queue_transfer") return;
    const invocation = encodeInvocation(input.call);
    const expirationLedger = ledger + 100;
    const nonce = input.nonce?.({ address: input.vault, expirationLedger, invocation }) ?? crypto.getRandomValues(new BigInt64Array(1))[0]!;
    const entry = { credentials: { version: 1 as const, address: input.vault, nonce, signatureExpirationLedger: expirationLedger, signature: sc.void() }, invocation };
    if (!freezes) return void this.signed.push({ txHash: `tx-${this.signed.length}`, ledger, entry });
    const earlier = await input.authorize?.(input.call, 0n, 0) ?? [];
    this.freezes.push({ txHash: `freeze-${this.freezes.length}`, ledger, entry: earlier[0] ?? entry, by: [...input.signers.map((s) => toHex(s.publicKey)), ...earlier.flatMap(signersOf)] });
  }
  async dollars(address: string) { return this.balances.get(address) ?? 0n; }
  async sendDollars(_key: unknown, to: string, amount: bigint) {
    this.step("send");
    this.balances.set(to, (this.balances.get(to) ?? 0n) + amount);
    return "fund-hash";
  }
  async call(input: SignedCall) {
    this.calls.push(input);
    const out = this.answer(input);
    // In the next ledger: the latest one is closed, and may have been read already.
    if (out.status === "accepted") await this.publish(input, await this.latestLedger() + 1);
    return out;
  }
}

/** A chain that really pays, queues, freezes and opens. */
export class Ledger extends FakeChain {
  offline = false;
  queue: Queue = { transfers: [], changes: [] };
  /** Set by the page tests, where time passes. */
  clock: () => number = () => 1000;
  override async latestLedger() { return this.clock(); }
  override async readQueue(): Promise<Queue> { return structuredClone(this.queue); }

  constructor() {
    super();
    this.answer = (call) => this.settle(call);
  }

  override async outfit(bank: unknown, wanted: Outfit[]) {
    await super.outfit(bank, wanted);
    for (const { key, dollars } of wanted) if ((this.balances.get(key.address) ?? 0n) < dollars) this.balances.set(key.address, dollars);
  }
  override async sendDollars(key: { address: string }, to: string, amount: bigint) {
    const held = this.balances.get(key.address) ?? 0n;
    if (this.offline || held < amount) throw new ChainProblem(problem("rpc", "down"));
    this.balances.set(key.address, held - amount);
    return super.sendDollars(key, to, amount);
  }

  private settle({ vault, call }: SignedCall): Outcome {
    if (this.offline) return { status: "problem", reason: "rpc", detail: "down", retryable: true };
    const frozen = this.config!.freezeKind !== "none";
    const no: Outcome = { status: "refused", code: 107, name: "Frozen", proof: { kind: "simulation", ledger: 1 } };
    const args = call.args.map(toNative);
    if (call.fn === "set_frozen") {
      // Leaving a freeze starts a new epoch: what was signed before is void.
      if (args[0] !== true && frozen) this.epoch = this.epoch.map((b) => b + 1);
      this.config = { ...this.config!, freezeKind: args[0] === true ? "panic" : "none" };
      this.queue = { transfers: [], changes: [] };
    }
    if (call.fn === "transfer") {
      if (frozen) return no;
      const [, to, amount] = args as [string, string, bigint];
      if (amount > this.remaining) return { ...no, code: 134, name: "ExceedsInstantCap" } as Outcome;
      this.remaining -= amount;
      this.balances.set(vault, this.balances.get(vault)! - amount);
      this.balances.set(to, (this.balances.get(to) ?? 0n) + amount);
    }
    if (call.fn === "queue_transfer") {
      if (frozen) return no;
      const [token, to, amount] = args as [string, string, bigint];
      const at = this.clock() + this.config!.policy.transferDelayLedgers;
      this.queue.transfers.push({ id: this.queue.transfers.length + 1, token, to, amount, executableAtLedger: at, expiresAtLedger: at + 9999 });
    }
    return { status: "accepted", sponsoredBy: "fake", proof: { kind: "simulation", ledger: 1 } };
  }
}

export function fakePasskeys(cancel = false): PasskeyProvider {
  return {
    available: async () => true,
    create: async () => {
      if (cancel) throw new PasskeyCancelled("cancelled");
      return { credentialId: Uint8Array.of(1, 2, 3), publicKey: p256PublicKey(new Uint8Array(32).fill(3)) };
    },
    signer: (passkey) => ({ kind: "webauthn", publicKey: passkey.publicKey, sign: async () => new Uint8Array(4) }),
  };
}

export function harness(options: { chain?: FakeChain; storage?: Storage; passkeys?: PasskeyProvider } = {}) {
  const chain = options.chain ?? new FakeChain();
  const storage = options.storage ?? memoryStorage();
  let seed = 0;
  const deps: EngineDeps = {
    net: NET, chain, store: new RecordStore(storage),
    passkeys: options.passkeys ?? fakePasskeys(),
    random: (n) => Uint8Array.from({ length: n }, () => {
      seed = (seed * 31 + 7) % 251;
      return seed + 1;
    }),
    now: () => 1_000,
    schedule: () => () => {},
  };
  return { chain, storage, deps, engine: createEngine(deps) };
}
