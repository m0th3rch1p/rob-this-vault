/**
 * Smart wallets on Stellar mainnet that were in use lately: every contract that announced a rule the way OpenZeppelin's
 * `stellar-accounts` does during the last week, and what it takes to send from it. Reads only. Used by copies.ts, which
 * copies them. census.ts counts all that there are.
 */
import { judge, type HorizonAccount } from "../sdk/src/exposure";
import { toBase64 } from "../sdk/src/bytes";
import { MAINNET_READ } from "../sdk/src/network";
import { Rpc, getJson, type FetchLike } from "../sdk/src/rpc";
import { accountPower, type AccountRule } from "../sdk/src/smart-account";
import { encodeScVal, sc } from "../sdk/src/xdr";

const fetchFn: FetchLike = (url, init) => fetch(url, init);
export const servers = MAINNET_READ.rpcUrls.map((url) => new Rpc(url, fetchFn));
const WINDOW = 9_500;

export async function findWallets(): Promise<{ accounts: Set<string>; first: number; last: number; since: string }> {
  const rpc = servers[0]!;
  const last = (await rpc.call<{ sequence: number }>("getLatestLedger")).sequence;
  const accounts = new Set<string>();
  let first = last;
  let since = "";
  const topic = toBase64(encodeScVal(sc.symbol("context_rule_added")));
  // The server scans about 10,000 ledgers per request and keeps about a week.
  for (let k = 1; k <= 20; k++) {
    try {
      const { events } = await rpc.call<{ events: Array<{ contractId: string; ledgerClosedAt: string }> }>("getEvents", {
        startLedger: last - WINDOW * k, endLedger: last - WINDOW * (k - 1), filters: [{ type: "contract", topics: [[topic, "*"]] }], pagination: { limit: 1_000 },
      });
      if (events.length === 1_000) throw new Error("more events in one window than this script reads");
      first = last - WINDOW * k;
      for (const e of events) {
        accounts.add(e.contractId);
        if (!since || e.ledgerClosedAt < since) since = e.ledgerClosedAt;
      }
    } catch (e) {
      if (/ledger range/.test((e as Error).message)) break;
      throw e;
    }
  }
  return { accounts, first, last, since: since.slice(0, 10) };
}

export type Answer = "one key sends everything" | "one ordinary account signs, and one key is enough there" | "one key sends some tokens" | "several must sign" | "a rule of its own decides" | "could not be read";
export const ONE_KEY: Answer[] = ["one key sends everything", "one ordinary account signs, and one key is enough there"];

/** `rules`: from readAccountRules. */
export async function whoCanSend(address: string, rules: AccountRule[] | null): Promise<Answer> {
  if (!rules) return "could not be read";
  const power = accountPower(rules, address, [MAINNET_READ.dollar.contract, MAINNET_READ.nativeContract]);
  if (power.kind === "tokens") return "one key sends some tokens";
  if (power.kind === "several") return "several must sign";
  if (power.kind === "unknown" || power.kind === "latched") return "a rule of its own decides";
  if (power.address === null) return "one key sends everything";
  if (!power.address.startsWith("G")) return "a rule of its own decides";
  const { status, body } = await getJson(fetchFn, `${MAINNET_READ.horizonUrl}/accounts/${power.address}`);
  // An address with no account yet has one key: its own.
  const verdict = status === 404 ? "one-key" : judge(body as HorizonAccount, MAINNET_READ.dollar).verdict.kind;
  return verdict === "one-key" ? "one ordinary account signs, and one key is enough there" : "several must sign";
}

/** Runs `job` for each of them, a few at a time on each server. One that fails is tried again, after a pause. */
export async function forEach(items: Iterable<string>, job: (server: Rpc, item: string) => Promise<void>): Promise<void> {
  const queue = [...items].map((item) => ({ item, tries: 0 }));
  await Promise.all(servers.flatMap((server) => [0, 1, 2, 3].map(async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const { item, tries } = next;
      try {
        await job(server, item);
      } catch (e) {
        if (tries === 5) throw e;
        await new Promise((done) => setTimeout(done, 3_000));
        queue.push({ item, tries: tries + 1 });
      }
    }
  })));
}
