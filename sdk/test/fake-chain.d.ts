/** A stand-in for testnet that keeps just enough state for the engine's transitions. */
import { type ChainPort, type Outfit } from "../src/chain";
import type { PendingRecovery, Queue, Rule, VaultConfig } from "../src/contract";
import { type EngineDeps } from "../src/engine";
import type { Outcome } from "../src/engine-types";
import { type VaultNetwork } from "../src/network";
import { type SignedCall } from "../src/submit";
import { type ScVal } from "../src/xdr";
import { type PasskeyProvider } from "../src/webauthn";
export declare const NET: VaultNetwork;
export declare class FakeChain implements ChainPort {
    log: string[];
    /** Operation name to the number of times it should fail. */
    failures: Map<string, number>;
    config: VaultConfig | null;
    queuedForThief: boolean;
    balances: Map<string, bigint>;
    calls: SignedCall[];
    answer: (call: SignedCall) => Outcome;
    /** Changes what get_config reads back. */
    tamper: (config: VaultConfig) => VaultConfig;
    private step;
    latestLedger(): Promise<number>;
    ensureAccount(): Promise<void>;
    outfit(_bank: unknown, _wanted: Outfit[]): Promise<void>;
    contractExists(): Promise<boolean>;
    code: string | null;
    codeHash(): Promise<string | null>;
    deploy(_key: unknown, _salt: Uint8Array, args: ScVal[]): Promise<string>;
    readConfig(): Promise<VaultConfig>;
    readQueue(): Promise<Queue>;
    pending: PendingRecovery | null;
    readPending(): Promise<PendingRecovery | null>;
    ownerRuleId: number;
    readRules(): Promise<Rule[]>;
    epoch: Uint8Array<ArrayBuffer>;
    readEpoch(): Promise<Uint8Array<ArrayBuffer>>;
    readRevoked(_vault: string, _key: Uint8Array): Promise<boolean>;
    remaining: bigint;
    /** Like the contract: a frozen vault says 0, whatever was spent. */
    readInstantRemaining(): Promise<bigint>;
    /** What the ledger says about who froze it: from the calls made here, or fixed by a test. */
    origin: boolean | null | "calls";
    frozenBy(_vault: string, key: Uint8Array): Promise<boolean | null>;
    dollars(address: string): Promise<bigint>;
    sendDollars(_key: unknown, to: string, amount: bigint): Promise<string>;
    call(input: SignedCall): Promise<Outcome>;
}
/** A chain that really pays, queues, freezes and opens. */
export declare class Ledger extends FakeChain {
    offline: boolean;
    queue: Queue;
    /** Set by the page tests, where time passes. */
    clock: () => number;
    latestLedger(): Promise<number>;
    readQueue(): Promise<Queue>;
    constructor();
    outfit(bank: unknown, wanted: Outfit[]): Promise<void>;
    sendDollars(key: {
        address: string;
    }, to: string, amount: bigint): Promise<string>;
    private settle;
}
export declare function fakePasskeys(cancel?: boolean): PasskeyProvider;
export declare function harness(options?: {
    chain?: FakeChain;
    storage?: Storage;
    passkeys?: PasskeyProvider;
}): {
    chain: FakeChain;
    storage: Storage;
    deps: EngineDeps;
    engine: import("../src").RobberyEngine;
};
