/**
 * The watch link: what a trusted person can see of a vault without any key, and the one thing they can do with the
 * panic code. A link made for a helper also carries the alarm key. It shows alarms that nobody else can see and where
 * they came from, and it can freeze; it can never move money.
 */
import { backupKey, backupSigner } from "./backup";
import { decodeStrKey, toHex } from "./bytes";
import { ChainProblem, TestnetChain, randomBytes, type ChainPort } from "./chain";
import type { VaultConfig } from "./contract";
import type { Outcome, WatchAlert, WatchUpdate, WatchView } from "./engine-types";
import { freezeBy, panicFreeze, signFreeze } from "./freeze";
import { freezeAt } from "./freeze-at";
import { alarmSight, carriesAlarm, placeIn } from "./hidden-alarm";
import type { SignedPayment } from "./signed";
import { TESTNET, type VaultNetwork } from "./network";
import { placeText } from "./place";
import { centsOf, queueItems } from "./queue-items";
import type { FetchLike } from "./rpc";
import { explorerTx, problem, problemFrom } from "./submit";
import { feeKeyFromSeed, type FeeKey } from "./tx";
import { alarmKeyOf } from "./who-froze";
import { decodeInvocation, encodeAuthEntry, toNative } from "./xdr";

const DEFAULT_INTERVAL_MS = 10_000;
const MAX_BACKOFF_MS = 60_000;
const NOT_A_VAULT = "There is no vault of this app at that address.";
/** How far back a hidden alarm is looked for at first: about a day. After that the vault is frozen, or the money has left. */
const LOOK_BACK = 17_000;
const SHOWN = 12;
/** A payment this new can be missing from the queue: that may have been read a moment earlier, or from a node that is behind. */
const JUST_IN = 12;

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
  if (view.hidden) {
    alerts.push({
      kind: "hidden-alarm", id: "hidden-alarm", usdCents: view.hidden.usdCents, executableAtLedger: view.hidden.freezesAtLedger,
      label: "The alarm PIN was used, and only you can see it: the owner may be with a robber",
    });
  } else if (view.forced) alerts.push({ kind: "forced", id: "forced", usdCents: null, executableAtLedger: null, label: "The alarm PIN was used: the owner may be with a robber" });
  else if (view.freeze !== "none") {
    alerts.push({
      kind: "frozen", id: `frozen:${view.freeze}`, usdCents: null, executableAtLedger: null,
      label: view.freeze === "panic" ? "The vault is frozen: the panic code was used" : "The vault is frozen while a recovery waits",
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

export function watchWith(
  deps: WatchDeps, address: string, onUpdate: (u: WatchUpdate) => void, intervalMs = DEFAULT_INTERVAL_MS, alarmSeed: Uint8Array | null = null,
): () => void {
  const { net, chain } = deps;
  let stopped = false;
  let cancel: (() => void) | null = null;
  let failures = 0;
  let checked = false;
  /** Alerts already reported and still true. */
  let seen = new Set<string>();

  /** The freeze by the alarm PIN, once it is known. It stays so until the vault is open again. */
  let forced: SignedPayment | null = null;
  async function lookForForced(config: VaultConfig): Promise<void> {
    if (config.freezeKind !== "panic") forced = null;
    const alarm = alarmKeyOf(config);
    // Asked again next time when the network has no answer: the freeze itself is shown either way.
    if (config.freezeKind === "panic" && !forced && alarm) forced = await chain.frozenBy(address, alarm).catch(() => null) || null;
  }

  const helperKey = alarmSeed && toHex(backupKey(alarmSeed));
  const sight = alarmSeed && alarmSight(alarmSeed);
  /** What the owner signed since the vault was last opened, and how far the ledger has been read for it. */
  let signed: Array<SignedPayment & { alarm: boolean }> = [];
  let lookedTo: number | null = null;
  async function lookForHidden(latest: number): Promise<void> {
    const from = lookedTo === null ? Math.max(1, latest - LOOK_BACK) : lookedTo + 1;
    if (from > latest) return;
    // Asked again next time when the network has no answer: the vault itself is shown either way.
    const found = await chain.signedSince(address, from, latest).catch(() => null);
    if (!found) return;
    lookedTo = found.lookedTo;
    signed = [...(found.opened ? [] : signed), ...found.payments.map((p) => ({ ...p, alarm: carriesAlarm(sight!, net.passphrase, p.entry) }))];
  }
  /** Where the phone was, newest first. As long as it stays in one place, only the last time counts. */
  function placesIn(alarms: SignedPayment[]): WatchView["places"] {
    const places = alarms.map(({ entry, ledger }) => ({ place: alarmSeed && placeIn(alarmSeed, net.passphrase, entry), ledger })).reverse()
      .flatMap(({ place, ledger }) => (place ? [{ ...place, ledger }] : []));
    return places.filter((place, i) => i === 0 || placeText(place) !== placeText(places[i - 1]!));
  }
  /** What the forced payment asks for: `queue_transfer(token, to, amount)` or `transfer(from, to, amount)`. */
  const centsIn = ({ entry }: SignedPayment): number | null => {
    const amount = decodeInvocation(entry.invocation)?.call.args.map(toNative)[2];
    return typeof amount === "bigint" ? centsOf(amount) : null;
  };

  async function read(): Promise<WatchView> {
    const [config, queue, pending, balance, latest] = await Promise.all([
      chain.readConfig(address), chain.readQueue(address), chain.readPending(address), chain.dollars(address), chain.latestLedger(),
    ]);
    const alarm = alarmKeyOf(config);
    const helper = helperKey !== null && alarm !== null && toHex(alarm) === helperKey;
    if (helper) await lookForHidden(latest);
    await lookForForced(config);
    const alarms = signed.filter((p) => p.alarm);
    const justIn = alarms.filter((p) => latest - p.ledger < JUST_IN && decodeInvocation(p.entry.invocation)?.call.fn === "queue_transfer");
    const leaves = [...queue.transfers.map((t) => t.executableAtLedger), ...justIn.map((p) => p.ledger + config.policy.transferDelayLedgers)];
    const hidden = helper && config.freezeKind === "none" && alarms.length
      ? { usdCents: centsIn(alarms.at(-1)!), freezesAtLedger: freezeAt(alarms[0]!.ledger, leaves) } : null;
    return {
      address, explorerUrl: `${net.explorer}/contract/${address}`, balanceCents: centsOf(balance),
      capCents: centsOf(config.policy.instantDailyCap), freeze: config.freezeKind, queue: queueItems(queue, { dollar: net.dollar.contract, policyToken: config.policy.token }),
      recovery: pending ? { executableAtLedger: pending.executableAtLedger } : null, forced: hidden !== null || forced !== null, hidden, helper,
      places: placesIn([...alarms, ...(forced ? [forced] : [])]),
      signed: signed.slice(-SHOWN).map((p) => ({ txHash: p.txHash, explorerUrl: explorerTx(net, p.txHash), number: String(p.entry.credentials!.nonce), usdCents: centsIn(p), alarm: p.alarm })),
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
  const chain: TestnetChain = new TestnetChain({
    net: TESTNET,
    fetch: fetchFn,
    feeKey: async () => ({ address: TESTNET.dollar.issuer, seed: new Uint8Array(32) }),
    payerKey: () => (payer ??= feeKeyFromSeed(randomBytes(32)).then(async (key) => {
      await chain.ensureAccount(key);
      return key;
    })),
  });
  return chain;
}

/** Whether there is a vault of this app at that address. */
export const isOurs = (address: string): Promise<boolean> => isVault(keylessChain(browserFetch()), TESTNET, address);

const browserFetch = (fetch?: typeof globalThis.fetch): FetchLike => fetch ?? ((input, init) => globalThis.fetch(input, init));

export function watchVault(
  address: string, onUpdate: (u: WatchUpdate) => void, options: { fetch?: typeof fetch; intervalMs?: number; /** From a helper's link. */ alarmSeed?: Uint8Array | null } = {},
): () => void {
  return watchWith({
    net: TESTNET,
    chain: keylessChain(browserFetch(options.fetch)),
    now: () => Date.now(),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  }, address, onUpdate, options.intervalMs, options.alarmSeed);
}

/** `code`: the one on the card, or the alarm key from a helper's link. */
export async function freezeWith(deps: Pick<WatchDeps, "net" | "chain">, address: string, code: string | Uint8Array): Promise<Outcome> {
  const { net, chain } = deps;
  const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
  try {
    if (!await isVault(chain, net, address)) return problem("not-ready", NOT_A_VAULT, false);
    if (typeof code === "string") return await panicFreeze(chain, address, code, verifiers);
    return await freezeBy(chain, address, backupSigner(code), verifiers) ?? problem("wrong-code", "This link does not belong to the vault any more. Ask the owner for a new one.", false);
  } catch (e) {
    return e instanceof ChainProblem ? e.problem : problemFrom(e);
  }
}

/** Freeze a vault with the code from the card, from any device. */
export function freezeWithCode(address: string, code: string, options: { fetch?: typeof fetch } = {}): Promise<Outcome> {
  return freezeWith({ net: TESTNET, chain: keylessChain(browserFetch(options.fetch)) }, address, code);
}

/** What it takes to guard a vault for somebody. Neither part is a key that can sign, and neither can move money. */
export interface GuardPass {
  /** Shows the vault's hidden alarms. */
  sight: Uint8Array;
  /** One freeze, signed: the XDR of an authorization. */
  freeze: Uint8Array;
}

/** Made with the alarm key, which stays on this device. null: it is not, or not any more, the alarm key of this vault. */
export async function guardPass(address: string, alarmSeed: Uint8Array, options: { fetch?: typeof fetch } = {}): Promise<GuardPass | null> {
  const freeze = await signFreeze(keylessChain(browserFetch(options.fetch)), TESTNET, address, alarmSeed);
  return freeze && { sight: alarmSight(alarmSeed), freeze: encodeAuthEntry(freeze) };
}

/** The same with the alarm key from a helper's link. */
export function freezeAsHelper(address: string, alarmSeed: Uint8Array, options: { fetch?: typeof fetch } = {}): Promise<Outcome> {
  return freezeWith({ net: TESTNET, chain: keylessChain(browserFetch(options.fetch)) }, address, alarmSeed);
}
