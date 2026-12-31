/**
 * One contract call, from signature to proof. The rule for the three answers:
 *  - accepted: a transaction succeeded;
 *  - refused: the network named a contract error (in simulation, or on the ledger);
 *  - problem: anything else. A problem is never shown as a refusal.
 */
import { fromBase64, toHex } from "./bytes";
import { SignerDeclined, buildAndSignSorobanAuth, type VaultSigner } from "./auth";
import type { Verifiers } from "./contract";
import type { Outcome, Proof } from "./engine-types";
import { ERROR_NAMES, contractErrorCode } from "./errors";
import { addReadOnly, instanceLedgerKey } from "./footprint";
import type { ToSign } from "./hidden-alarm";
import type { VaultNetwork } from "./network";
import { PasskeyCancelled } from "./webauthn";
import { type Rpc, RpcFault, Unreachable, type Simulation } from "./rpc";
import { signedBy } from "./signed";
import type { FeeSponsor, SubmitResult } from "./sponsor";
import { hostInvoke, signedEnvelope, unsignedEnvelope, type FeeKey } from "./tx";
import { diagnosticContractError, encodeAuthEntry, encodeInvocation, sc, type AuthEntry, type InvokeContract } from "./xdr";

/** About 8 minutes: long enough to submit and resolve. */
export const AUTH_LIFETIME_LEDGERS = 100;
const MAX_U32 = 0xffffffff;
/** The server that is asked can be a moment behind the one that knew the signature was used. */
const SPENT_LOOKS = 6;

export interface LedgerDeps {
  rpc: Rpc;
  net: VaultNetwork;
  /** Tried in order; the next one only when the one before certainly submitted nothing. */
  sponsors: FeeSponsor[];
  /** The fee account: simulation source, and the sender of refused transactions. */
  feeKey(): Promise<FeeKey>;
  now(): number;
  random(n: number): Uint8Array;
  sleep(ms: number): Promise<void>;
  poll: { attempts: number; delayMs: number };
}

export interface SignedCall {
  vault: string;
  call: InvokeContract;
  /** Empty for calls anyone may make. */
  signers: VaultSigner[];
  ruleId: number;
  /** The vault's auth epoch; unused where there are no signers. */
  epoch: Uint8Array;
  verifiers: Verifiers;
  /**
   * Calls that would be accepted from the same signers. A refused transaction is sized from one,
   * so that the refusal is on the public ledger. Only used with software keys, which never prompt.
   */
  twins?: InvokeContract[];
  /** Signs in another way than a vault of this app does. See oz-account.ts. */
  authorize?(call: InvokeContract, nonce: bigint, expirationLedger: number): Promise<AuthEntry[]>;
  /** Set when the signatures were made earlier, elsewhere, for exactly this nonce and expiry. */
  authorization?: { nonce: bigint; expirationLedger: number };
  /** Picks the authorization's nonce, where it says more than "once". Random otherwise. See hidden-alarm.ts. */
  nonce?(signed: ToSign): bigint;
}

export type Problem = Extract<Outcome, { status: "problem" }>;

export const problem = (reason: Problem["reason"], detail: string, retryable = true): Problem =>
  ({ status: "problem", reason, detail, retryable });

/** Turns a thrown error into a plain-language problem. */
export function problemFrom(e: unknown): Problem {
  if (e instanceof PasskeyCancelled) return problem("cancelled", "The passkey request was cancelled or ran out of time. Nothing was sent.");
  if (e instanceof SignerDeclined) return problem("not-ready", e.message);
  if (e instanceof RpcFault) return problem("rpc", `The Stellar test network answered with an error. Try again. (${e.message.slice(0, 160)})`);
  if (e instanceof Unreachable) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return offline
      ? problem("offline", "You are offline. Reconnect and try again.")
      : problem("rpc", "Could not reach the Stellar test network. Check your connection and try again.");
  }
  return problem("unknown", e instanceof Error ? e.message : "Something went wrong.");
}

export const explorerTx = (net: VaultNetwork, hash: string): string => `${net.explorer}/tx/${hash}`;

const ledgerProof = (net: VaultNetwork, hash: string, succeeded: boolean): Proof =>
  ({ kind: "ledger", hash, url: explorerTx(net, hash), succeeded });

const refused = (code: number, proof: Proof): Outcome =>
  ({ status: "refused", code, name: ERROR_NAMES[code] ?? `Error${code}`, proof });

export async function waitFor(deps: LedgerDeps, hash: string): Promise<{ status: "SUCCESS" | "FAILED" | "NOT_FOUND"; code: number | null; diagnostics: boolean; ledger?: number }> {
  for (let i = 0; i < deps.poll.attempts; i++) {
    try {
      const r = await deps.rpc.getTransaction(hash);
      if (r.status !== "NOT_FOUND") {
        const events = r.diagnosticEventsXdr ?? [];
        return { status: r.status, code: diagnosticContractError(events.map(fromBase64)), diagnostics: events.length > 0, ...(r.ledger ? { ledger: r.ledger } : {}) };
      }
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
    }
    await deps.sleep(deps.poll.delayMs);
  }
  return { status: "NOT_FOUND", code: null, diagnostics: false };
}

export function randomNonce(random: (n: number) => Uint8Array): bigint {
  let n = 0n;
  for (const b of random(8)) n = (n << 8n) | BigInt(b);
  return BigInt.asIntN(64, n);
}

export async function signCall(
  deps: LedgerDeps, input: SignedCall, call: InvokeContract, nonce: bigint, expirationLedger: number,
): Promise<AuthEntry[]> {
  if (input.authorize) return input.authorize(call, nonce, expirationLedger);
  if (input.signers.length === 0) return [];
  const entry: AuthEntry = {
    credentials: { version: 1, address: input.vault, nonce, signatureExpirationLedger: expirationLedger, signature: sc.void() },
    invocation: encodeInvocation(call),
  };
  return [await buildAndSignSorobanAuth({
    passphrase: deps.net.passphrase,
    entry,
    signers: input.signers,
    verifiers: input.verifiers,
    contextRuleIds: [input.ruleId],
    epoch: input.epoch,
    expirationLedger,
  })];
}

/** Simulation with the signed entries, so the vault's own checks run. */
export async function simulateCall(deps: LedgerDeps, call: InvokeContract, auth: AuthEntry[]): Promise<Simulation> {
  const source = (await deps.feeKey()).address;
  return deps.rpc.simulate(unsignedEnvelope({
    source, sequence: 0n, fee: 1_000_000, validUntil: 0,
    operation: { type: "invoke", host: hostInvoke(call), auth: auth.map(encodeAuthEntry) },
  }));
}

/**
 * Send a call the network is known to refuse, with resources taken from an accepted twin.
 * Returns null when it could not be put on the ledger as the same refusal.
 */
async function landRefusal(
  deps: LedgerDeps, input: SignedCall, bad: AuthEntry[], code: number, nonce: bigint, expiry: number,
): Promise<Outcome | null> {
  const key = await deps.feeKey();
  for (const twin of input.twins ?? []) {
    const sized = await simulateCall(deps, twin, await signCall(deps, input, twin, nonce, expiry));
    if (sized.error || !sized.transactionData) continue;
    let data = fromBase64(sized.transactionData);
    // A call into another contract needs that contract loaded even when the twin did not touch it.
    if (input.call.contract !== input.vault && twin.contract === input.vault) {
      data = addReadOnly(data, instanceLedgerKey(input.call.contract));
    }
    const account = await deps.rpc.account(key.address);
    if (!account) return null;
    const signed = await signedEnvelope(deps.net.passphrase, {
      source: key.address,
      sequence: account.sequence + 1n,
      fee: Math.min(2 * Number(sized.minResourceFee ?? 0) + 1_000_000, MAX_U32),
      validUntil: Math.floor(deps.now() / 1000) + 180,
      sorobanData: data,
      operation: { type: "invoke", host: hostInvoke(input.call), auth: bad.map(encodeAuthEntry) },
    }, key);
    const hash = toHex(signed.hash);
    try {
      if ((await deps.rpc.send(signed.envelope)).status !== "PENDING") return null;
    } catch (e) {
      // It may have arrived all the same: look for it, never send it again.
      if (!(e instanceof Unreachable)) throw e;
    }
    const result = await waitFor(deps, hash);
    // The network disagreeing with its own simulation is reported as it happened.
    if (result.status === "SUCCESS") return { status: "accepted", proof: ledgerProof(deps.net, hash, true), sponsoredBy: "Throwaway fee account" };
    if (result.status !== "FAILED") return null;
    // Failed for some other reason (resources, say): that transaction proves nothing.
    if (result.diagnostics && result.code !== code) return null;
    return refused(code, ledgerProof(deps.net, hash, false));
  }
  return null;
}

/** What became of a transaction sent from an ordinary account. */
export async function settle(deps: LedgerDeps, sent: SubmitResult, payer: string): Promise<Outcome> {
  if (sent.status === "rejected" && sent.code !== null && sent.code in ERROR_NAMES) return refused(sent.code, { kind: "simulation", ledger: await deps.rpc.latestLedger() });
  if (sent.status === "rejected" || sent.status === "unavailable") return problem("rpc", sent.reason);
  if (!sent.hash) return problem("timeout", "The network has not confirmed it yet. Refresh in a moment before trying again.");
  const result = await waitFor(deps, sent.hash);
  if (result.status === "SUCCESS") return { status: "accepted", proof: ledgerProof(deps.net, sent.hash, true), sponsoredBy: payer, ...(result.ledger ? { ledger: result.ledger } : {}) };
  if (result.status === "NOT_FOUND") return problem("timeout", "The network has not confirmed it yet. Refresh in a moment before trying again.");
  if (result.code !== null && result.code in ERROR_NAMES) return refused(result.code, ledgerProof(deps.net, sent.hash, false));
  return problem("unknown", "The transaction failed for a reason that was not a refusal. Try again.");
}

/** Whether a signature has been used, by its number. null: the network does not say, so nobody knows. */
async function nonceSpent(deps: LedgerDeps, vault: string, nonce: bigint): Promise<boolean | null> {
  let heard = false;
  for (let i = 0; i < deps.poll.attempts; i++) {
    try {
      if ((await deps.rpc.nonceUsed(vault, nonce)).used) return true;
      heard = true;
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      heard = false;
    }
    await deps.sleep(deps.poll.delayMs);
  }
  return heard ? false : null;
}

/** The transaction that used this signature, which is on the ledger already. null: the contract tells of nothing, or the network does not answer. */
async function spentIn(deps: LedgerDeps, vault: string, nonce: bigint, since: number): Promise<string | null> {
  for (let i = 0; i < SPENT_LOOKS; i++) {
    try {
      const { events } = await deps.rpc.events({ contract: vault, startLedger: since });
      for (const hash of new Set(events.map((event) => event.txHash))) {
        const { envelopeXdr } = await deps.rpc.getTransaction(hash);
        if (envelopeXdr && signedBy(fromBase64(envelopeXdr), vault).some(({ credentials }) => credentials?.nonce === nonce)) return hash;
      }
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
    }
    await deps.sleep(deps.poll.delayMs);
  }
  return null;
}

export async function submitCall(deps: LedgerDeps, input: SignedCall): Promise<Outcome> {
  try {
    return await run(deps, input);
  } catch (e) {
    return problemFrom(e);
  }
}

async function run(deps: LedgerDeps, input: SignedCall): Promise<Outcome> {
  const latest = await deps.rpc.latestLedger();
  const expiry = input.authorization?.expirationLedger ?? latest + AUTH_LIFETIME_LEDGERS;
  const nonce = input.authorization?.nonce
    ?? input.nonce?.({ address: input.vault, expirationLedger: expiry, invocation: encodeInvocation(input.call) }) ?? randomNonce(deps.random);
  const auth = await signCall(deps, input, input.call, nonce, expiry);

  const sim = await simulateCall(deps, input.call, auth);
  if (sim.error) {
    const code = contractErrorCode(sim.error);
    if (code === null || !(code in ERROR_NAMES)) {
      return problem("unknown", `The network could not run the call: ${sim.error.slice(0, 160)}`);
    }
    const software = input.signers.length > 0 && input.signers.every((s) => s.kind === "p256");
    if (software && input.twins?.length) {
      // Best effort: the refusal is already established, the ledger entry is its public record.
      const landed = await landRefusal(deps, input, auth, code, nonce, expiry).catch(() => null);
      if (landed) return landed;
    }
    return refused(code, { kind: "simulation", ledger: sim.latestLedger });
  }

  const submit = { host: hostInvoke(input.call), auth: auth.map(encodeAuthEntry) };
  let last: SubmitResult = { status: "unavailable", reason: "no fee sponsor" };
  for (const sponsor of deps.sponsors) {
    last = await sponsor.submit(submit);
    if (last.status === "unavailable") continue;
    if (last.status === "rejected") {
      if (last.code !== null && last.code in ERROR_NAMES) return refused(last.code, { kind: "simulation", ledger: sim.latestLedger });
      // Nothing left, and another sponsor may manage: the signature can still be used only once.
      continue;
    }
    if (last.hash === null) {
      // It may be on its way. Only move on once the signature is known to be unused.
      if (auth.length === 0) return problem("timeout", "The fee service did not answer. Refresh in a moment to see whether it went through.");
      const spent = await nonceSpent(deps, input.vault, nonce);
      if (spent === false) continue;
      const hash = spent && await spentIn(deps, input.vault, nonce, latest);
      if (!hash) return problem("timeout", spent ? "It went through, but the fee service did not return a transaction id. Refresh to see the result." : "The connection was lost on the way. It may still go through.", false);
      last = { status: "sent", hash };
    }
    return settle(deps, last, sponsor.name);
  }
  if (last.status === "rejected") return problem("rpc", last.reason);
  return problem("rpc", "No one could pay the network fee just now. Try again.");
}
