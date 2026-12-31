/**
 * Who pays the network fee. The person never needs XLM:
 *  1. OpenZeppelin Relayer Channels, when it is reachable;
 *  2. otherwise a throwaway fee account, funded by friendbot (testnet only).
 * Neither has any authority over a vault: authority is in the signed auth entries, and each
 * entry's nonce can be used once, so trying a second sponsor can never pay twice.
 */
import { fromBase64, toBase64, toHex } from "./bytes";
import { contractErrorCode } from "./errors";
import type { VaultNetwork } from "./network";
import { type Rpc, Unreachable, fetchJson, getJson, type FetchLike, type Simulation } from "./rpc";
import { feeBumpEnvelope, signedEnvelope, unsignedEnvelope, type FeeKey, type Operation, type TxInput } from "./tx";
import { decodeAuthEntry } from "./xdr";

export type SubmitResult =
  | { status: "sent"; hash: string }
  /** Certainly never reached the network. */
  | { status: "rejected"; reason: string; code: number | null }
  /** This sponsor cannot be used; another one may. Nothing was submitted. */
  | { status: "unavailable"; reason: string }
  /** It may or may not have been submitted. */
  | { status: "unknown"; hash: string | null };

export interface SubmitInput {
  /** HostFunction XDR. */
  host: Uint8Array;
  /** Signed SorobanAuthorizationEntry XDR. */
  auth: Uint8Array[];
  /** Called with the transaction hash before the transaction is sent. */
  onHash?: (hash: string) => void | Promise<void>;
}

export interface FeeSponsor {
  /** Shown to the person as who paid. */
  readonly name: string;
  submit(input: SubmitInput): Promise<SubmitResult>;
}

const INCLUSION_FEE = 10_000;
export const TX_VALID_SECONDS = 180;

const EXPENSIVE = "Network storage is expensive right now. Nothing was charged. Try again later.";
/** The only network where money is worthless, so the only one where a fee bump may be used. */
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
/** The fee field of a transaction is 32 bits: a larger figure would silently wrap. */
const FIELD = 0xffffffff;

/**
 * Sign a contract transaction whose resources cost `price` stroops to include. Past the field (or
 * the network's cap) only the test network may bump it, and only up to its own ceiling.
 */
async function signContract(
  rpc: Rpc, net: VaultNetwork, key: FeeKey,
  base: Omit<TxInput, "fee" | "sorobanData">, sorobanData: Uint8Array, price: number,
): Promise<{ envelope: Uint8Array; hash: Uint8Array } | { error: "FEE_TOO_HIGH" }> {
  const plain = price <= Math.min(net.maxFeeStroops, FIELD);
  const bumpFee = price + INCLUSION_FEE;
  if (!plain && !(net.passphrase === TEST_PASSPHRASE && bumpFee <= (net.feeBumpMaxStroops ?? 0))) return { error: "FEE_TOO_HIGH" };
  // An account that cannot pay gets the same plain answer, not the network's refusal code.
  const account = await rpc.account(key.address);
  if (!account || account.balance < BigInt(plain ? price : bumpFee)) return { error: "FEE_TOO_HIGH" };
  if (plain) return signedEnvelope(net.passphrase, { ...base, fee: price, sorobanData }, key);
  // The resource fee is the last eight bytes. Unused rent is refunded.
  const data = new Uint8Array(sorobanData);
  new DataView(data.buffer).setBigInt64(data.length - 8, BigInt(price - INCLUSION_FEE));
  return feeBumpEnvelope(net.passphrase, { ...base, fee: INCLUSION_FEE, sorobanData: data }, BigInt(bumpFee), key);
}

export function rejectionReason(message: string): string {
  if (message === "FEE_TOO_HIGH") return EXPENSIVE;
  if (message === "RESTORED") return "The vault's records were being restored. Try again.";
  const code = contractErrorCode(message);
  return code === null ? "The network did not accept the transaction." : `The contract refused it (code ${code}).`;
}

/** Source accounts, sequence numbers and resources for one operation, signed by the fee key. */
export async function buildSigned(
  rpc: Rpc,
  net: VaultNetwork,
  key: FeeKey,
  operation: Operation,
  now: () => number,
): Promise<{ envelope: Uint8Array; hash: string } | { error: string }> {
  const account = await rpc.account(key.address);
  if (!account) return { error: "The fee account is not set up yet." };
  const base = {
    source: key.address,
    sequence: account.sequence + 1n,
    validUntil: Math.floor(now() / 1000) + TX_VALID_SECONDS,
  };
  let fee = INCLUSION_FEE * 10 * (operation.type === "batch" ? operation.steps.length : 1);
  let sorobanData: Uint8Array | undefined;
  let op = operation;
  if (operation.type === "invoke") {
    const sim = await rpc.simulate(unsignedEnvelope({ ...base, fee, operation }));
    if (sim.error) return { error: sim.error };
    if (operation.auth.length === 0) {
      // Deployments and payments from the fee account: the transaction signature authorizes
      // them. An entry that needs anyone else's signature is refused, never guessed at.
      const auth = (sim.results?.[0]?.auth ?? []).map(fromBase64);
      if (auth.some((a) => decodeAuthEntry(a).credentials !== null)) return { error: "UNEXPECTED_AUTH" };
      op = { ...operation, auth };
    }
    if (sim.restorePreamble) {
      // An archived entry must be brought back first. Do that, then let the caller retry.
      const restored = await restore(rpc, net, key, sim, now);
      if (restored === "FEE_TOO_HIGH") return { error: restored };
      return { error: restored ? "RESTORED" : "The vault's records need restoring and that did not work." };
    }
    if (!sim.transactionData) return { error: "The network did not return resource data." };
    sorobanData = fromBase64(sim.transactionData);
    // 15% headroom: state can move between simulation and execution.
    fee = INCLUSION_FEE + Math.ceil(Number(sim.minResourceFee ?? 0) * 1.15);
    const signed = await signContract(rpc, net, key, { ...base, operation: op }, sorobanData, fee);
    return "error" in signed ? signed : { envelope: signed.envelope, hash: toHex(signed.hash) };
  }
  const signed = await signedEnvelope(net.passphrase, { ...base, fee, operation: op, sorobanData }, key);
  return { envelope: signed.envelope, hash: toHex(signed.hash) };
}

export async function restore(rpc: Rpc, net: VaultNetwork, key: FeeKey, sim: Simulation, now: () => number): Promise<boolean | "FEE_TOO_HIGH"> {
  const account = await rpc.account(key.address);
  if (!account || !sim.restorePreamble) return false;
  const signed = await signContract(rpc, net, key, {
    source: key.address,
    sequence: account.sequence + 1n,
    operation: { type: "restore" },
    validUntil: Math.floor(now() / 1000) + TX_VALID_SECONDS,
  }, fromBase64(sim.restorePreamble.transactionData), INCLUSION_FEE + Number(sim.restorePreamble.minResourceFee));
  if ("error" in signed) return "FEE_TOO_HIGH";
  await rpc.send(signed.envelope);
  return (await waitForTransaction(rpc, toHex(signed.hash))) === "SUCCESS";
}

export async function waitForTransaction(
  rpc: Rpc,
  hash: string,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<"SUCCESS" | "FAILED" | "NOT_FOUND"> {
  const attempts = options.attempts ?? 20;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await rpc.getTransaction(hash);
      if (r.status !== "NOT_FOUND") return r.status;
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
    }
    await new Promise((done) => setTimeout(done, options.delayMs ?? 1_500));
  }
  return "NOT_FOUND";
}

/** Build, sign and send with the fee account. Shared by the sponsor, deployment and test dollars. */
export async function sendWithFeeKey(
  rpc: Rpc,
  net: VaultNetwork,
  key: FeeKey,
  operation: Operation,
  now: () => number,
  onHash?: (hash: string) => void | Promise<void>,
  retryDelayMs = 2_500,
): Promise<SubmitResult> {
  // Two transactions from the one fee account can clash on its sequence number; the second is
  // turned away untouched, so it is safe to build again.
  for (let attempt = 1; ; attempt++) {
    let built: Awaited<ReturnType<typeof buildSigned>>;
    try {
      built = await buildSigned(rpc, net, key, operation, now);
      if ("error" in built && built.error === "RESTORED") built = await buildSigned(rpc, net, key, operation, now);
    } catch (e) {
      if (e instanceof Unreachable) return { status: "rejected", reason: "Could not reach the network.", code: null };
      throw e;
    }
    if ("error" in built) {
      return { status: "rejected", reason: rejectionReason(built.error), code: contractErrorCode(built.error) };
    }
    await onHash?.(built.hash);
    try {
      const sent = await rpc.send(built.envelope);
      if (sent.status !== "ERROR" && sent.status !== "TRY_AGAIN_LATER") return { status: "sent", hash: built.hash };
    } catch (e) {
      if (e instanceof Unreachable) return { status: "unknown", hash: built.hash };
      throw e;
    }
    if (attempt >= 5) return { status: "rejected", reason: "The network is busy and did not take it. Nothing was charged. Try again later.", code: null };
    await new Promise((done) => setTimeout(done, retryDelayMs));
  }
}

export class LocalFeeSponsor implements FeeSponsor {
  readonly name = "Throwaway fee account";
  constructor(
    private readonly rpc: Rpc,
    private readonly net: VaultNetwork,
    private readonly key: () => Promise<FeeKey>,
    private readonly now: () => number = Date.now,
    private readonly retryDelayMs = 2_500,
  ) {}

  async submit(input: SubmitInput): Promise<SubmitResult> {
    let key: FeeKey;
    try {
      key = await this.key();
    } catch {
      return { status: "rejected", reason: "Could not set up the fee account. Check your connection.", code: null };
    }
    return sendWithFeeKey(this.rpc, this.net, key, { type: "invoke", host: input.host, auth: input.auth }, this.now, input.onHash, this.retryDelayMs);
  }
}

export interface ChannelsKeyStore {
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
}
/** Asks for a new key each time the program starts. */
export const forgetfulKeyStore = (key: string | null = null): ChannelsKeyStore => ({ get: async () => key, set: async (next) => { key = next; } });

/** OpenZeppelin's hosted Channels. No key is shipped: each browser asks the testnet generator for its own. */
export class ChannelsSponsor implements FeeSponsor {
  readonly name = "OpenZeppelin Channels";
  constructor(
    private readonly config: { url: string; keyUrl: string | null },
    private readonly fetchFn: FetchLike,
    private readonly keys: ChannelsKeyStore,
    private readonly timeoutMs = 60_000,
  ) {}

  private async apiKey(): Promise<string | null> {
    const stored = await this.keys.get();
    if (stored) return stored;
    if (!this.config.keyUrl) return null;
    const { body } = await getJson(this.fetchFn, this.config.keyUrl, 10_000);
    const key = (body as { apiKey?: unknown } | null)?.apiKey;
    if (typeof key !== "string" || !key) return null;
    await this.keys.set(key);
    return key;
  }

  async submit(input: SubmitInput): Promise<SubmitResult> {
    // Invocations only: deployments go through the fee account.
    let apiKey: string | null;
    try {
      apiKey = await this.apiKey();
    } catch {
      return { status: "unavailable", reason: "fee service unreachable" };
    }
    if (!apiKey) return { status: "unavailable", reason: "no fee service key" };
    let response: { status: number; body: unknown };
    try {
      response = await fetchJson(this.fetchFn, this.config.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ params: { func: toBase64(input.host), auth: input.auth.map(toBase64) } }),
      }, this.timeoutMs);
    } catch {
      return { status: "unknown", hash: null };
    }
    const body = response.body as { success?: boolean; data?: { hash?: string; status?: string; code?: string }; error?: string } | null;
    const hash = body?.data?.hash;
    if (body?.success === true && typeof hash === "string" && hash) {
      await input.onHash?.(hash);
      return { status: "sent", hash };
    }
    // A call that changes nothing is answered without a transaction.
    if (body?.success === true && body.data?.status === "readonly") return { status: "unavailable", reason: "nothing to submit" };
    // A client error means the service refused the request before submitting anything.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      const code = body?.data?.code;
      if (code === "ONCHAIN_FAILED") {
        return { status: "rejected", reason: rejectionReason(body?.error ?? ""), code: contractErrorCode(body?.error ?? "") };
      }
      if (code === "WAIT_TIMEOUT") return { status: "unknown", hash: typeof hash === "string" ? hash : null };
      return { status: "unavailable", reason: code ?? `fee service answered ${response.status}` };
    }
    return { status: "unknown", hash: typeof hash === "string" ? hash : null };
  }
}
