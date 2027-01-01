/**
 * `npx rob-this-vault watch`: the work of our alert service, on any computer that stays on, and without us. It says what
 * happens in a vault and, with a helper's link, freezes it in time after a hidden alarm. Of any other wallet it says when
 * a payment calls for help.
 */
import { CALL_IS_OPEN_MS, type Call, type Heard } from "./calls";
import type { Outcome, WatchUpdate } from "./engine-types";
import { money } from "./exposure";
import { readKey } from "./hidden-alarm";
import { notice } from "./notices";
import { distanceText, mapLink, placeText } from "./place";

export interface WatchLink {
  address: string;
  /** The alarm key, if it is a helper's link. */
  key: Uint8Array | null;
}

/** A watch link as the app gives it, or only the address of a vault or of an ordinary account. The key may stand beside it. */
export function readLink(text: string): WatchLink | null {
  const found = text.trim().match(/(?:^|#watch\/)([CG][A-Z2-7]{55})(?:[/\s]+(\S+))?$/);
  if (!found) return null;
  const key = found[2] === undefined ? null : readKey(found[2]);
  return found[2] !== undefined && !key ? null : { address: found[1]!, key };
}

export interface KeepWatchDeps {
  watch(onUpdate: (update: WatchUpdate) => void): () => void;
  /** With the alarm key. */
  freeze(): Promise<Outcome>;
  say(line: string, loud?: boolean): void;
}

/** Goes on until there is nothing to watch. */
export function keepWatch({ watch, freeze, say }: KeepWatchDeps, helper: boolean): Promise<void> {
  /** Said last, unless it was news. It is not said again while it stays true. */
  let last = "";
  const still = (line: string) => {
    if (line !== last) say(line);
    last = line;
  };
  let fits = true;
  /** The last ledger from which a place was said. */
  let placed = 0;
  let freezing = false;
  const save = async () => {
    freezing = true;
    still("Freezing the vault.");
    const out = await freeze();
    // That it is frozen is said once the ledger shows it.
    if (out.status !== "accepted") say(`Not frozen yet, trying again. ${out.status === "problem" ? out.detail : "The vault refused it."}`, true);
    freezing = false;
  };
  return new Promise((done) => {
    watch((update) => {
      if (update.status === "problem") {
        const none = update.reason === "not-a-vault";
        still(none ? update.detail : `Cannot check right now. ${update.detail}`);
        if (none) done();
        return;
      }
      const { view, alerts } = update;
      if (helper && fits && !view.helper) say("The key in this link does not fit the vault any more, so a hidden alarm would not show here. Ask the owner for a new link.", true);
      fits = view.helper;
      for (const { kind, usdCents, executableAtLedger } of alerts) {
        const left = executableAtLedger === null ? null : (executableAtLedger - view.latestLedger) * view.secondsPerLedger * 1000;
        say(notice(kind, usdCents === null ? null : money(usdCents), left).join(". "), true);
        last = "";
      }
      const place = view.places[0];
      if (place && place.ledger > placed) {
        say(`The phone was at ${placeText(place)}, within about ${distanceText(place)}. Give this to the police: ${mapLink(place)}`, true);
        placed = place.ledger;
      }
      if (!view.hidden && !view.queue.length && !view.recovery && view.freeze === "none") still(`${money(view.balanceCents)} in the vault. Nothing is leaving.`);
      if (view.hidden && view.latestLedger >= view.hidden.freezesAtLedger && !freezing) void save();
    });
  });
}

const when = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const whereAt = ({ place }: Call): string =>
  place ? `The phone was at ${placeText(place)}, within about ${distanceText(place)}. Give this to the police: ${mapLink(place)}` : "Their wallet did not say where it is.";

/** The same for a wallet that is no vault of ours. Nothing can be frozen there: this only listens. */
export function keepListening(listen: (onUpdate: (u: Heard) => void) => () => void, say: KeepWatchDeps["say"], now: () => number): Promise<void> {
  let last = "";
  const still = (line: string) => {
    if (line !== last) say(line);
    last = line;
  };
  const since = now();
  return new Promise((done) => {
    listen((heard) => {
      if (heard.status === "problem") {
        still(heard.reason === "no-wallet" ? heard.detail : `Cannot check right now. ${heard.detail}`);
        if (heard.reason === "no-wallet") done();
        return;
      }
      for (const call of [...heard.fresh].reverse()) {
        const over = now() - call.at > CALL_IS_OPEN_MS;
        say(over ? `It called for help on ${when(call.at)}. That is history now: ${call.url}`
          : `CALL FOR HELP, ${when(call.at)}. Someone may be forcing the owner to pay. Do not call or message their phone. ${whereAt(call)} The payment: ${call.url}`, !over);
        last = "";
      }
      // What was there before this began may be from before there was a PIN at all.
      for (const use of [...heard.freshWithoutPin].reverse()) {
        if (use.at < since) continue;
        say(`USED WITHOUT A PIN, ${when(use.at)}. It may be the owner, or somebody who has their phone or their secret words. ${use.url}`, true);
        last = "";
      }
      if (heard.behind) return still("This wallet has many payments. Reading them takes a moment.");
      still(`Looking at every payment of this wallet on ${heard.where === "mainnet" ? "Stellar's main network" : "testnet"}.`);
    });
  });
}
