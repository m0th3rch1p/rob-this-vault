/**
 * The watch link: what a trusted person can see of a vault without any key, and the one thing
 * they can do with the panic code.
 */
import { decodeStrKey } from "./bytes";
import { ChainProblem, TestnetChain, randomBytes, type ChainPort } from "./chain";
import type { VaultConfig } from "./contract";
import type { Outcome, WatchAlert, WatchUpdate, WatchView } from "./engine-types";
import { panicFreeze } from "./freeze";
import { TESTNET, type VaultNetwork } from "./network";
import { centsOf, queueItems } from "./queue-items";
import type { FetchLike } from "./rpc";
import { problem, problemFrom } from "./submit";
import { feeKeyFromSeed, type FeeKey } from "./tx";
import { alarmKeyOf } from "./who-froze";

const DEFAULT_INTERVAL_MS = 10_000;
const MAX_BACKOFF_MS = 60_000;
const NOT_A_VAULT = "There is no vault of this app at that address.";

async function isVault(chain: ChainPort, net: VaultNetwork, address: string): Promise<boolean> {
  try {
    if (decodeStrKey(address).kind !== "contract") return false;
  } catch {
    return false;
  }
  const code = await chain.codeHash(address);
  return code !== null && code === net.contracts.vaultWasmHash;
}

function alertsFor(view: WatchView): WatchAlert[] {
  const alerts: WatchAlert[] = view.queue.map((q) => ({
    kind: q.kind === "transfer" ? "transfer-queued" : "change-queued",
    id: `${q.kind}:${q.id}`, label: q.label, usdCents: q.kind === "transfer" ? q.usdCents : null, executableAtLedger: q.executableAtLedger,
  }));
  if (view.freeze !== "none") {
    alerts.push({
      kind: view.forced ? "forced" : "frozen", id: view.forced ? "forced" : `frozen:${view.freeze}`, usdCents: null, executableAtLedger: null,
      label: view.forced ? "The alarm PIN was used: the owner may be with a robber" : view.freeze === "panic" ? "The vault is frozen: the panic code was used" : "The vault is frozen while a recovery waits",
    });
  }
  if (view.recovery) {
    alerts.push({
      kind: "recovery-started", id: `recovery:${view.recovery.executableAtLedger}`,
      label: "A recovery to a new key has started", usdCents: null, executableAtLedger: view.recovery.executableAtLedger,
    });
  }
  return alerts;
}

export interface WatchDeps {
  net: VaultNetwork;
  chain: ChainPort;
  now(): number;
  schedule(run: () => void, ms: number): () => void;
}

export function watchWith(deps: WatchDeps, address: string, onUpdate: (u: WatchUpdate) => void, intervalMs = DEFAULT_INTERVAL_MS): () => void {
  const { net, chain } = deps;
  let stopped = false;
  let cancel: (() => void) | null = null;
  let failures = 0;
  let checked = false;
  /** Alerts already reported and still true. */
  let seen = new Set<string>();

  /** Once a freeze is known to come from the alarm PIN it stays so until the vault is open again. */
  let forced = false;
  async function wasForced(config: VaultConfig): Promise<boolean> {
    if (config.freezeKind !== "panic") return (forced = false);
    const alarm = alarmKeyOf(config);
    // Asked again next time when the network has no answer: the freeze itself is shown either way.
    if (!forced && alarm) forced = await chain.frozenBy(address, alarm).catch(() => null) === true;
    return forced;
  }

  async function read(): Promise<WatchView> {
    const [config, queue, pending, balance, latest] = await Promise.all([
      chain.readConfig(address), chain.readQueue(address), chain.readPending(address), chain.dollars(address), chain.latestLedger(),
    ]);
    return {
      address, explorerUrl: `${net.explorer}/contract/${address}`, balanceCents: centsOf(balance),
      capCents: centsOf(config.policy.instantDailyCap), freeze: config.freezeKind, queue: queueItems(queue, { dollar: net.dollar.contract, policyToken: config.policy.token }),
      recovery: pending ? { executableAtLedger: pending.executableAtLedger } : null, forced: await wasForced(config),
      latestLedger: latest, secondsPerLedger: net.ledgerSeconds, checkedAt: deps.now(),
    };
  }

  async function poll(): Promise<void> {
    try {
      if (!checked) {
        const ok = await isVault(chain, net, address);
        if (stopped) return;
        // Nothing will change that, so there is no next poll.
        if (!ok) return onUpdate({ status: "problem", reason: "not-a-vault", detail: NOT_A_VAULT });
        checked = true;
      }
      const view = await read();
      if (stopped) return;
      const current = alertsFor(view);
      const alerts = current.filter((a) => !seen.has(a.id));
      seen = new Set(current.map((a) => a.id));
      failures = 0;
      onUpdate({ status: "ok", view, alerts });
    } catch (e) {
      if (stopped) return;
      failures += 1;
      const failed = e instanceof ChainProblem ? e.problem : problemFrom(e);
      onUpdate({ status: "problem", reason: failed.reason === "offline" ? "offline" : "rpc", detail: failed.detail });
    }
    if (!stopped) cancel = deps.schedule(() => void poll(), Math.min(intervalMs * 2 ** failures, MAX_BACKOFF_MS));
  }

  void poll();
  return () => {
    stopped = true;
    cancel?.();
  };
}

/** No owner key: simulations name a public account, and a fee account is made only if the relayer cannot pay. */
export function keylessChain(fetchFn: FetchLike): TestnetChain {
  let payer: Promise<FeeKey> | null = null;
  let channelsKey: string | null = null;
  const chain: TestnetChain = new TestnetChain({
    net: TESTNET,
    fetch: fetchFn,
    feeKey: async () => ({ address: TESTNET.dollar.issuer, seed: new Uint8Array(32) }),
    payerKey: () => (payer ??= feeKeyFromSeed(randomBytes(32)).then(async (key) => {
      await chain.ensureAccount(key);
      return key;
    })),
    channelsKeys: { get: async () => channelsKey, set: async (k) => { channelsKey = k; } },
  });
  return chain;
}

const browserFetch = (fetch?: typeof globalThis.fetch): FetchLike => fetch ?? ((input, init) => globalThis.fetch(input, init));

export function watchVault(
  address: string, onUpdate: (u: WatchUpdate) => void, options: { fetch?: typeof fetch; intervalMs?: number } = {},
): () => void {
  return watchWith({
    net: TESTNET,
    chain: keylessChain(browserFetch(options.fetch)),
    now: () => Date.now(),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  }, address, onUpdate, options.intervalMs);
}

export async function freezeWith(deps: Pick<WatchDeps, "net" | "chain">, address: string, code: string): Promise<Outcome> {
  const { net, chain } = deps;
  try {
    if (!await isVault(chain, net, address)) return problem("not-ready", NOT_A_VAULT, false);
    return await panicFreeze(chain, address, code, { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier });
  } catch (e) {
    return e instanceof ChainProblem ? e.problem : problemFrom(e);
  }
}

/** Freeze a vault with the code from the card, from any device. */
export function freezeWithCode(address: string, code: string, options: { fetch?: typeof fetch } = {}): Promise<Outcome> {
  return freezeWith({ net: TESTNET, chain: keylessChain(browserFetch(options.fetch)) }, address, code);
}
