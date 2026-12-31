/** The network as the engine sees it. Tests replace this whole interface. */
import { fromBase64, fromHex } from "./bytes";
import {
  decodeAmount, decodeBool, decodeBytes, decodeConfig, decodePending, decodeQueue, decodeRules, tokenCalls,
  type PendingRecovery, type Queue, type Rule, type VaultConfig,
} from "./contract";
import type { Outcome } from "./engine-types";
import { contractErrorCode } from "./errors";
import { signedSince, type Signed, type SignedPayment } from "./signed";
import { DOLLAR_DECIMALS, type VaultNetwork } from "./network";
import { Rpc, Unreachable, getJson, type FetchLike } from "./rpc";
import { ChannelsSponsor, LocalFeeSponsor, forgetfulKeyStore, sendWithFeeKey, type ChannelsKeyStore, type FeeSponsor } from "./sponsor";
import { withSpare } from "./spare";
import { problem, problemFrom, settle, submitCall, waitFor, type LedgerDeps, type Problem, type SignedCall } from "./submit";
import { contractIdFor, hostCreateContract, hostInvoke, unsignedEnvelope, type FeeKey, type Operation, type PlainOperation } from "./tx";
import { frozenBy } from "./who-froze";
import { decodeScVal, sc, toNative, type InvokeContract, type ScVal } from "./xdr";

/** A step that could not be done, already worded for the person. */
export class ChainProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem.detail);
  }
}

/** An account to prepare. `dollars` in stroops. */
export interface Outfit { key: FeeKey; dollars: bigint }

export interface ChainPort {
  latestLedger(): Promise<number>;
  /** Friendbot, unless the account already exists. */
  ensureAccount(key: Pick<FeeKey, "address">): Promise<void>;
  /**
   * One transaction, paid by `bank`, after which every account wanted exists, can hold dollars and has at least
   * `dollars` of them. `bank` must exist. What is already there is left out, so it is safe to repeat.
   */
  outfit(bank: FeeKey, wanted: Outfit[]): Promise<void>;
  contractExists(contract: string): Promise<boolean>;
  /** Hex hash of the code a contract runs, or null where there is none. */
  codeHash(contract: string): Promise<string | null>;
  /** Returns the transaction hash. */
  deploy(key: FeeKey, salt: Uint8Array, args: ScVal[]): Promise<string>;
  readConfig(vault: string): Promise<VaultConfig>;
  readQueue(vault: string): Promise<Queue>;
  readPending(vault: string): Promise<PendingRecovery | null>;
  readRules(vault: string): Promise<Rule[]>;
  readEpoch(vault: string): Promise<Uint8Array>;
  readRevoked(vault: string, publicKey: Uint8Array): Promise<boolean>;
  readInstantRemaining(vault: string): Promise<bigint>;
  /** What this key signed to make the freeze the vault is in. false: it was another key. null: the network no longer says. */
  frozenBy(vault: string, publicKey: Uint8Array): Promise<SignedPayment | false | null>;
  /** What the vault's owner signed in these ledgers, as the public ledger shows it. */
  signedSince(vault: string, from: number, to: number): Promise<Signed>;
  /** Dollars held, in stroops. 0 where there is no line yet. */
  dollars(address: string): Promise<bigint>;
  /** Returns the transaction hash. */
  sendDollars(key: FeeKey, to: string, amount: bigint): Promise<string>;
  call(input: SignedCall): Promise<Outcome>;
}

export interface TestnetChainOptions {
  net: VaultNetwork;
  fetch: FetchLike;
  feeKey(): Promise<FeeKey>;
  /** Pays when the relayer cannot, where that is not the account simulations name. */
  payerKey?(): Promise<FeeKey>;
  /** Where the sponsor's key is kept. Without it, until the program ends. */
  channelsKeys?: ChannelsKeyStore;
  /** Who pays, instead of the free service and then the fee key. With an empty list nothing can be sent. */
  sponsors?: FeeSponsor[];
  now?: () => number;
  random?: (n: number) => Uint8Array;
  sleep?: (ms: number) => Promise<void>;
  poll?: { attempts: number; delayMs: number };
}

export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/** Pauses before the faucet is asked again. */
const FAUCET_PAUSES_MS = [2_000, 5_000, 10_000, 0];
/** Enough for an account's reserves and years of fees. Friendbot gives a thousand times more. */
const POCKET_XLM = 10n * 10_000_000n;

/**
 * What `amount` costs in XLM stroops right now, or null where the testnet exchange cannot sell it. When the price server
 * does not answer, up to ten XLM a dollar: this is test money, and the exchange takes only what it really costs.
 */
export async function priceOf(amount: bigint, net: VaultNetwork, fetch: FetchLike): Promise<bigint | null> {
  const units = `${amount / 10n ** BigInt(DOLLAR_DECIMALS)}.${String(amount % 10n ** BigInt(DOLLAR_DECIMALS)).padStart(DOLLAR_DECIMALS, "0")}`;
  const url = `${net.horizonUrl}/paths/strict-receive?source_assets=native&destination_asset_type=credit_alphanum4`
    + `&destination_asset_code=${net.dollar.code}&destination_asset_issuer=${net.dollar.issuer}&destination_amount=${units}`;
  const { status, body } = await getJson(fetch, url).catch((e: unknown) => {
    if (e instanceof Unreachable) return { status: 0, body: null };
    throw e;
  });
  if (status !== 200) return amount * 10n;
  const records = (body as { _embedded?: { records?: Array<{ source_amount: string; path: unknown[] }> } } | null)?._embedded?.records;
  // Only the direct market is used, so that the purchase needs no intermediate assets.
  const direct = records?.find((r) => r.path.length === 0);
  if (!direct) return null;
  const [whole = "0", part = ""] = direct.source_amount.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(part.padEnd(7, "0").slice(0, 7));
}

export class TestnetChain implements ChainPort {
  readonly deps: LedgerDeps;
  private readonly opening = new Map<string, Promise<void>>();

  constructor(private readonly options: TestnetChainOptions) {
    const rpc = new Rpc(options.net.rpcUrl, withSpare(options.fetch, options.net));
    const now = options.now ?? Date.now;
    const sponsors: FeeSponsor[] = options.sponsors ?? [
      ...(options.net.channels ? [new ChannelsSponsor(options.net.channels, options.fetch, options.channelsKeys ?? forgetfulKeyStore(), 45_000)] : []),
      new LocalFeeSponsor(rpc, options.net, () => (options.payerKey ?? options.feeKey)(), now),
    ];
    this.deps = {
      rpc, net: options.net, sponsors, now,
      feeKey: () => options.feeKey(),
      random: options.random ?? randomBytes,
      sleep: options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
      poll: options.poll ?? { attempts: 30, delayMs: 1_500 },
    };
  }

  private get rpc(): Rpc {
    return this.deps.rpc;
  }

  /** Asks a contract without sending anything. */
  async view(contract: string, fn: string, args: ScVal[] = []): Promise<ScVal> {
    const source = (await this.options.feeKey()).address;
    const sim = await this.rpc.simulate(unsignedEnvelope({
      source, sequence: 0n, fee: 100, validUntil: 0,
      operation: { type: "invoke", host: hostInvoke({ contract, fn, args }), auth: [] },
    }));
    const xdr = sim.results?.[0]?.xdr;
    if (sim.error || xdr === undefined) {
      const code = sim.error ? contractErrorCode(sim.error) : null;
      throw new ChainProblem(problem("rpc", `The network could not read ${fn}${code === null ? "" : ` (code ${code})`}.`));
    }
    return decodeScVal(fromBase64(xdr));
  }

  latestLedger(): Promise<number> {
    return this.rpc.latestLedger();
  }

  /** Asked for twice at once, an account is still requested once. */
  ensureAccount(key: Pick<FeeKey, "address">): Promise<void> {
    let opening = this.opening.get(key.address);
    if (!opening) {
      opening = this.openAccount(key.address).finally(() => this.opening.delete(key.address));
      this.opening.set(key.address, opening);
    }
    return opening;
  }

  private async openAccount(address: string): Promise<void> {
    if (await this.rpc.account(address)) return;
    for (const pause of FAUCET_PAUSES_MS) {
      let status = 0;
      try {
        ({ status } = await getJson(this.options.fetch, `${this.options.net.friendbotUrl}?addr=${address}`, 45_000));
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
      }
      // Too many people ask at times. Any other answer may mean that the account is there, or will be in a moment.
      if (status !== 429 && status < 500) {
        for (let i = 0; i < 5; i++) {
          if (await this.rpc.account(address)) return;
          await this.deps.sleep(1_500);
        }
      }
      await this.deps.sleep(pause);
      if (await this.rpc.account(address)) return;
    }
    throw new ChainProblem(problem("faucet", "The test network faucet did not create an account. Try again in a minute."));
  }

  private async send(key: FeeKey, operation: Operation, what: string): Promise<string> {
    const out = await sendWithFeeKey(this.rpc, this.options.net, key, operation, this.deps.now);
    if (out.status === "rejected" || out.status === "unavailable") throw new ChainProblem(problem("rpc", `${what} did not go through. ${out.reason}`));
    if (!out.hash) throw new ChainProblem(problem("timeout", `${what} is not confirmed yet.`));
    const result = await waitFor(this.deps, out.hash);
    if (result.status === "SUCCESS") return out.hash;
    throw new ChainProblem(result.status === "FAILED"
      ? problem("rpc", `${what} failed on the network. Try again.`)
      : problem("timeout", `${what} is not confirmed yet. Try again in a moment.`));
  }

  contractExists(contract: string): Promise<boolean> {
    return this.rpc.contractExists(contract);
  }

  codeHash(contract: string): Promise<string | null> {
    return this.rpc.contractCode(contract);
  }

  async deploy(key: FeeKey, salt: Uint8Array, args: ScVal[]): Promise<string> {
    const hash = this.options.net.contracts.vaultWasmHash;
    if (!hash) throw new ChainProblem(problem("not-ready", "The vault code is not published on testnet yet.", false));
    return (await this.create(key, salt, hash, args, "Creating the vault")).hash;
  }

  /** A new contract that runs code the network has already, by its hash. */
  async create(key: FeeKey, salt: Uint8Array, code: string, args: ScVal[], what: string): Promise<{ address: string; hash: string }> {
    const host = hostCreateContract({ deployer: key.address, salt, wasmHash: fromHex(code), args });
    return { address: contractIdFor(this.options.net.passphrase, key.address, salt), hash: await this.send(key, { type: "invoke", host, auth: [] }, what) };
  }

  /** A call an ordinary account makes, and pays for, in its own name. */
  async callAs(key: FeeKey, call: InvokeContract): Promise<Outcome> {
    try {
      const out = await sendWithFeeKey(this.rpc, this.options.net, key, { type: "invoke", host: hostInvoke(call), auth: [] }, this.deps.now);
      return await settle(this.deps, out, "The account itself");
    } catch (e) {
      return problemFrom(e);
    }
  }

  async readConfig(vault: string): Promise<VaultConfig> {
    return decodeConfig(await this.view(vault, "get_config"));
  }
  async readQueue(vault: string): Promise<Queue> {
    return decodeQueue(await this.view(vault, "get_queue"));
  }
  async readPending(vault: string): Promise<PendingRecovery | null> {
    return decodePending(await this.view(vault, "get_pending_recovery"));
  }
  async readRules(vault: string): Promise<Rule[]> {
    return decodeRules(await this.view(vault, "get_rules"));
  }
  /** The rule ids of the live allowance (session) keys. */
  async readSessionRules(vault: string): Promise<number[]> {
    return Object.keys(toNative(await this.view(vault, "get_sessions")) as object).map(Number);
  }
  async readEpoch(vault: string): Promise<Uint8Array> {
    return decodeBytes(await this.view(vault, "get_auth_epoch"));
  }
  async readRevoked(vault: string, publicKey: Uint8Array): Promise<boolean> {
    return decodeBool(await this.view(vault, "is_revoked", [sc.bytes(publicKey)]));
  }
  async readInstantRemaining(vault: string): Promise<bigint> {
    return decodeAmount(await this.view(vault, "instant_remaining"));
  }

  frozenBy(vault: string, publicKey: Uint8Array): Promise<SignedPayment | false | null> {
    return frozenBy(this.rpc, vault, publicKey);
  }

  signedSince(vault: string, from: number, to: number): Promise<Signed> {
    return signedSince(this.rpc, vault, from, to);
  }

  async dollars(address: string): Promise<bigint> {
    if (address.startsWith("G")) return (await this.rpc.trustline(address, this.options.net.dollar))?.balance ?? 0n;
    return decodeAmount(await this.view(this.options.net.dollar.contract, "balance", [sc.address(address)]));
  }

  async outfit(bank: FeeKey, wanted: Outfit[]): Promise<void> {
    const asset = this.options.net.dollar;
    const missing = await Promise.all(wanted.map(async ({ key, dollars }) => {
      const [account, line] = await Promise.all([key.address === bank.address || this.rpc.account(key.address), this.rpc.trustline(key.address, asset)]);
      return { key, account: !!account, line: !!line, short: dollars - (line?.balance ?? 0n) };
    }));
    const prices = await Promise.all(missing.map(({ short }) => (short > 0n ? priceOf(short, this.options.net, this.options.fetch) : 0n)));
    if (prices.includes(null)) {
      throw new ChainProblem(problem("faucet", "The test network exchange is not selling test dollars right now. Try again later."));
    }
    const steps = missing.flatMap(({ key, account, line, short }, i): Array<{ op: PlainOperation; by?: FeeKey }> => [
      ...(account ? [] : [{ op: { type: "create" as const, address: key.address, xlm: POCKET_XLM } }]),
      ...(line ? [] : [{ op: { type: "trust" as const, asset }, by: key }]),
      // A fifth on top, so that a moving price does not fail the purchase.
      ...(short > 0n ? [{ op: { type: "buyWithXlm" as const, asset, amount: short, maxXlm: prices[i]! + prices[i]! / 5n + 10_000_000n, to: key.address } }] : []),
    ]);
    if (steps.length) await this.send(bank, { type: "batch", steps }, "Buying test dollars");
  }

  sendDollars(key: FeeKey, to: string, amount: bigint): Promise<string> {
    const call = tokenCalls(this.options.net.dollar.contract).transfer(key.address, to, amount);
    return this.send(key, { type: "invoke", host: hostInvoke(call), auth: [] }, "Adding test dollars");
  }

  call(input: SignedCall): Promise<Outcome> {
    return submitCall(this.deps, input);
  }
}
