/** A stand-in for testnet that keeps just enough state for the engine's transitions. */
import { ChainProblem, type ChainPort } from "../src/chain";
import type { PendingRecovery, Queue, Rule, VaultConfig, VaultKey } from "../src/contract";
import { createEngine, DEMO, type EngineDeps } from "../src/engine";
import type { Outcome } from "../src/engine-types";
import { TESTNET, type VaultNetwork } from "../src/network";
import { p256PublicKey } from "../src/p256";
import { RecordStore, memoryStorage } from "../src/store";
import { problem, type SignedCall } from "../src/submit";
import { toNative, type Native, type ScVal } from "../src/xdr";
import { PasskeyCancelled, type PasskeyProvider } from "../src/webauthn";

export const NET: VaultNetwork = { ...TESTNET, contracts: { ...TESTNET.contracts, vaultWasmHash: "ab".repeat(32) } };

const key = (v: Native): VaultKey => {
  const o = v as { kind: number; public_key: Uint8Array };
  return { kind: o.kind === 1 ? "webauthn" : "p256", publicKey: o.public_key };
};

export class FakeChain implements ChainPort {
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
  async ensureTrustline() { this.step("trustline"); }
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
    ];
  }
  epoch = new Uint8Array(32).fill(1);
  async readEpoch() { return this.epoch; }
  async readRevoked(_vault: string, _key: Uint8Array) { return false; }
  async readInstantRemaining() { return DEMO.instantDailyCap; }
  async dollars(address: string) { return this.balances.get(address) ?? 0n; }
  async buyDollars() { this.step("buy"); }
  async sendDollars(_key: unknown, to: string, amount: bigint) {
    this.step("send");
    this.balances.set(to, (this.balances.get(to) ?? 0n) + amount);
    return "fund-hash";
  }
  async call(input: SignedCall) {
    this.calls.push(input);
    return this.answer(input);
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
    random: (n) => Uint8Array.from({ length: n }, () => (seed = (seed * 31 + 7) % 251) + 1),
    now: () => 1_000,
    schedule: () => () => {},
  };
  return { chain, storage, deps, engine: createEngine(deps) };
}
