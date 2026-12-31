/**
 * The helper's side for every wallet that hides the alarm as docs/HIDDEN-ALARM.md says and is no vault of ours: what it
 * has sent, and which of its payments call for help. All of it stands on the public ledger, on the main network or on
 * testnet, wherever the wallet is. An ordinary account's transactions are in Horizon. A smart wallet has none of its
 * own: its payments show in the events of the tokens that it sends, whatever tokens those are.
 */
import { decodeStrKey, fromBase64, toBase64 } from "./bytes";
import { alarmSight, carriesAlarm, placeIn } from "./hidden-alarm";
import { signedBy } from "./signed";
import { MAINNET_READ, TESTNET, type VaultNetwork } from "./network";
import type { Place } from "./place";
import { Rpc, RpcFault, Unreachable, getJson, type FetchLike } from "./rpc";
import { withSpare } from "./spare";
import { XdrWriter, sc, writeScVal, type AuthEntry, type ScVal } from "./xdr";

export type Where = "mainnet" | "testnet";
type Ledger = Pick<VaultNetwork, "passphrase" | "horizonUrl" | "rpcUrl" | "spareRpcUrl" | "explorer">;
export const LEDGERS: Record<Where, Ledger> = {
  mainnet: { ...MAINNET_READ, rpcUrl: MAINNET_READ.rpcUrls[0], spareRpcUrl: MAINNET_READ.rpcUrls[1] },
  testnet: TESTNET,
};

/** An older call is history: help has come, or it is over. */
export const CALL_IS_OPEN_MS = 24 * 3600_000;
/** A smart wallet's payments are looked for this far back at first, about a day. An ordinary account's: the last 50. */
const LOOK_BACK = 17_280;
const PAGE = 50;
/** So many looks in one go. A wallet that has sent more than that meanwhile goes on next time. */
const IN_ONE_GO = 40;
/** An event's transaction can be missing on another server for a moment. After so many ledgers it will not come any more. */
const LATE = 12;

export interface Paid { hash: string; /** Unix ms. */ at: number; entries: AuthEntry[] }
/** `position`: where the next look goes on. `more`: this one has not reached the end. */
export interface Looked { paid: Paid[]; position: string; more: boolean }

export const isAccount = (address: string): boolean => address.startsWith("G");

/** The network where this wallet is; the main one, if it is on both. null: on neither. */
export async function whereIs(fetchFn: FetchLike, address: string): Promise<Where | null> {
  decodeStrKey(address);
  for (const where of ["mainnet", "testnet"] as const) {
    const net = LEDGERS[where];
    if (!isAccount(address)) {
      if (await new Rpc(net.rpcUrl, withSpare(fetchFn, net)).contractExists(address)) return where;
      continue;
    }
    const { status } = await getJson(fetchFn, `${net.horizonUrl}/accounts/${address}`);
    if (status === 200) return where;
    if (status !== 404) throw new Unreachable(`network answered ${status}`);
  }
  return null;
}

/** What the wallet has sent since `position`, oldest first. `most`: how many payments to read in one look. */
export const lookAt = (fetchFn: FetchLike, where: Where, address: string, position: string | null, most = PAGE): Promise<Looked> =>
  (isAccount(address) ? fromHorizon : fromEvents)(fetchFn, LEDGERS[where], address, position, most);

/** The position to begin with for what comes from now on. */
export async function fromNowOn(fetchFn: FetchLike, where: Where, address: string): Promise<string> {
  const net = LEDGERS[where];
  if (isAccount(address)) return (await fromHorizon(fetchFn, net, address, null, 1)).position;
  return before(await new Rpc(net.rpcUrl, withSpare(fetchFn, net)).latestLedger());
}

async function fromHorizon(fetchFn: FetchLike, net: Ledger, address: string, position: string | null, most: number): Promise<Looked> {
  // A payment that failed calls for help all the same.
  const query = `include_failed=true&${position === null ? "order=desc" : `order=asc&cursor=${position}`}`;
  const { status, body } = await getJson(fetchFn, `${net.horizonUrl}/accounts/${address}/transactions?limit=${most}&${query}`);
  if (status !== 200) throw new Unreachable(`network answered ${status}`);
  const { records } = (body as { _embedded: { records: Array<{ hash: string; created_at: string; paging_token: string; envelope_xdr: string }> } })._embedded;
  if (position === null) records.reverse();
  return {
    paid: records.map((tx) => ({ hash: tx.hash, at: Date.parse(tx.created_at), entries: signedBy(fromBase64(tx.envelope_xdr), address) })),
    position: records.at(-1)?.paging_token ?? position ?? "0",
    more: position !== null && records.length === most,
  };
}

const topic = (value: ScVal): string => toBase64(writeScVal(new XdrWriter(), value).bytes());
/** Just before the first event of a ledger, as the server counts them. */
const before = (ledger: number): string => `${String((BigInt(ledger) << 32n) - 1n).padStart(19, "0")}-4294967295`;
const ledgerOf = (position: string): number => Number(BigInt(position.split("-")[0]!) >> 32n);

async function fromEvents(fetchFn: FetchLike, net: Ledger, address: string, position: string | null, most: number): Promise<Looked> {
  const rpc = new Rpc(net.rpcUrl, withSpare(fetchFn, net));
  const cursor = position ?? before(await rpc.latestLedger() - LOOK_BACK);
  const start = [topic(sc.symbol("transfer")), topic(sc.address(address))];
  let answer: { events?: Array<{ id: string; ledger: number; ledgerClosedAt: string; txHash: string }>; cursor: string; latestLedger: number };
  try {
    // The network's own tokens name the asset too, in a fourth topic.
    answer = await rpc.call("getEvents", { filters: [{ type: "contract", topics: [[...start, "*"], [...start, "*", "*"]] }], pagination: { cursor, limit: 100 } });
  } catch (e) {
    const range = e instanceof RpcFault ? /ledger range: (\d+) - (\d+)/.exec(e.message) : null;
    if (!range) throw e;
    // This server is a moment behind the one that was asked before, or it has forgotten what is that old.
    return ledgerOf(cursor) > Number(range[2]) ? { paid: [], position: cursor, more: false } : { paid: [], position: before(Number(range[1]) + LATE), more: true };
  }
  const paid: Paid[] = [];
  let done = cursor;
  for (const { id, ledger, ledgerClosedAt, txHash } of answer.events ?? []) {
    if (paid.at(-1)?.hash !== txHash) {
      if (paid.length === most) return { paid, position: done, more: true };
      const { envelopeXdr } = await rpc.getTransaction(txHash);
      if (!envelopeXdr && answer.latestLedger - ledger < LATE) return { paid, position: done, more: false };
      paid.push({ hash: txHash, at: Date.parse(ledgerClosedAt), entries: envelopeXdr ? signedBy(fromBase64(envelopeXdr), address) : [] });
    }
    done = id;
  }
  return { paid, position: answer.cursor, more: ledgerOf(answer.cursor) < answer.latestLedger };
}

/** Whether one of these payments calls for help, for whoever has the sight. */
export const callsForHelp = (where: Where, sight: Uint8Array, { entries }: Paid): boolean => entries.some((entry) => carriesAlarm(sight, LEDGERS[where].passphrase, entry));

export interface Call { hash: string; url: string; /** Unix ms. */ at: number; /** null: the wallet did not say. */ place: Place | null }
export type Heard =
  /** `calls`: all that were found, newest first. `fresh`: those that were not there last time. */
  | { status: "ok"; where: Where; explorerUrl: string; calls: Call[]; fresh: Call[]; checkedAt: number }
  | { status: "problem"; reason: "no-wallet" | "offline" | "rpc"; detail: string };

export interface ListenDeps {
  fetch: FetchLike;
  now(): number;
  schedule(run: () => void, ms: number): () => void;
}

const EVERY_MS = 10_000;
const MAX_WAIT_MS = 60_000;

/** Looks again and again, until it is stopped. */
export function listenWith({ fetch, now, schedule }: ListenDeps, address: string, alarmKey: Uint8Array, onUpdate: (u: Heard) => void): () => void {
  const sight = alarmSight(alarmKey);
  let stopped = false;
  let cancel: (() => void) | null = null;
  let failures = 0;
  let where: Where | null = null;
  let position: string | null = null;
  let calls: Call[] = [];
  /** Found, and not told yet: the network can stop answering between two looks. */
  let fresh: Call[] = [];

  async function listen(): Promise<void> {
    try {
      where ??= await whereIs(fetch, address);
      if (stopped) return;
      // Nothing will change that soon, so there is no next look.
      if (!where) return onUpdate({ status: "problem", reason: "no-wallet", detail: "Nobody has ever used this address, on the main network or on testnet." });
      const { passphrase, explorer } = LEDGERS[where];
      for (let more = true, looks = 0; more && looks < IN_ONE_GO; looks++) {
        const looked: Looked = await lookAt(fetch, where, address, position);
        if (stopped) return;
        for (const paid of looked.paid) {
          if (!callsForHelp(where, sight, paid)) continue;
          const place = paid.entries.map((entry) => placeIn(alarmKey, passphrase, entry)).find(Boolean) ?? null;
          fresh.unshift({ hash: paid.hash, url: `${explorer}/tx/${paid.hash}`, at: paid.at, place });
        }
        ({ position, more } = looked);
      }
      failures = 0;
      const told = fresh;
      fresh = [];
      calls = [...told, ...calls];
      onUpdate({ status: "ok", where, explorerUrl: `${explorer}/${isAccount(address) ? "account" : "contract"}/${address}`, calls, fresh: told, checkedAt: now() });
    } catch (e) {
      if (stopped) return;
      failures += 1;
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      onUpdate({ status: "problem", reason: offline ? "offline" : "rpc", detail: e instanceof Unreachable ? "The network did not answer." : String(e) });
    }
    if (!stopped) cancel = schedule(() => void listen(), Math.min(EVERY_MS * 2 ** failures, MAX_WAIT_MS));
  }

  void listen();
  return () => {
    stopped = true;
    cancel?.();
  };
}

export function listenForCalls(address: string, alarmKey: Uint8Array, onUpdate: (u: Heard) => void, options: { fetch?: typeof globalThis.fetch } = {}): () => void {
  return listenWith({
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    now: () => Date.now(),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  }, address, alarmKey, onUpdate);
}
