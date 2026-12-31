/**
 * The helper's side for an ordinary account. It has no vault that could be frozen, so this only says when a payment calls
 * for help, and where the phone was if the wallet knew. It reads the public ledger, on the network where the account is.
 */
import { fromBase64 } from "./bytes";
import { alarmSight, carriesAlarm, placeIn, signedBy } from "./hidden-alarm";
import { MAINNET_READ, TESTNET } from "./network";
import { distanceText, mapLink, placeText } from "./place";
import { Unreachable, getJson, type FetchLike } from "./rpc";

const LOOK_MS = 5_000;
/** The first look goes this far back: the helper may come late. */
const PAGE = 50;

interface Sent { hash: string; created_at: string; paging_token: string; envelope_xdr: string }
export interface WatchAccountDeps {
  fetch: FetchLike;
  sleep(ms: number): Promise<unknown>;
  say(line: string, loud?: boolean): void;
}

/** Goes on for ever. Returns only if neither network knows the account. */
export async function watchAccount(address: string, alarmKey: Uint8Array, { fetch, sleep, say }: WatchAccountDeps): Promise<void> {
  const sight = alarmSight(alarmKey);
  let last = "";
  const still = (line: string) => {
    if (line !== last) say(line);
    last = line;
  };
  /** Asks until there is an answer. null: the network does not know the account. */
  const ask = async (url: string): Promise<unknown> => {
    for (;;) {
      try {
        const { status, body } = await getJson(fetch, url);
        if (status === 404) return null;
        if (status === 200) return body;
        throw new Unreachable(`network answered ${status}`);
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
        still("Cannot check right now. The network did not answer.");
        await sleep(LOOK_MS);
      }
    }
  };
  const payments = async (from: string) => (await ask(from) as { _embedded: { records: Sent[] } })._embedded.records;

  const net = await ask(`${MAINNET_READ.horizonUrl}/accounts/${address}`) ? { ...MAINNET_READ, name: "the main network" }
    : await ask(`${TESTNET.horizonUrl}/accounts/${address}`) ? { ...TESTNET, name: "testnet" } : null;
  if (!net) return say("Nobody has ever used this account, on the main network or on testnet.");

  const all = `${net.horizonUrl}/accounts/${address}/transactions?limit=${PAGE}`;
  let news = (await payments(`${all}&order=desc`)).reverse();
  let seen = "0";
  for (;;) {
    for (const { hash, created_at: at, paging_token: token, envelope_xdr: envelope } of news) {
      seen = token;
      const call = signedBy(fromBase64(envelope), address).find((entry) => carriesAlarm(sight, net.passphrase, entry));
      if (!call) continue;
      const place = placeIn(alarmKey, net.passphrase, call);
      say(`CALL FOR HELP, ${at.slice(0, 16).replace("T", " ")} UTC. Someone may be forcing the owner to pay. Do not call or message their phone. ${place
        ? `It was at ${placeText(place)}, within about ${distanceText(place)}. Give this to the police: ${mapLink(place)}` : "Their wallet did not say where it is."} The payment: ${net.explorer}/tx/${hash}`, true);
      last = "";
    }
    still(`Looking at every payment of this account on ${net.name}.`);
    await sleep(LOOK_MS);
    news = await payments(`${all}&order=asc&cursor=${seen}`);
  }
}
