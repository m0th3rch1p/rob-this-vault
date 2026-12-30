/**
 * `npx rob-this-vault watch`: the work of our alert service, on any computer that stays on, and without us. It says what
 * happens in a vault and, with a helper's link, freezes it in time after a hidden alarm.
 */
import { fromBase64Url } from "./bytes";
import type { Outcome, WatchUpdate } from "./engine-types";
import { money } from "./exposure";
import { notice } from "./notices";
import { distanceText, mapLink, placeText } from "./place";

export interface VaultLink {
  address: string;
  /** The vault's alarm key, if it is a helper's link. */
  key: Uint8Array | null;
}

/** A watch link as the app gives it, or only the address of a vault. */
export function readLink(text: string): VaultLink | null {
  const found = text.trim().match(/(?:^|#watch\/)(C[A-Z2-7]{55})(?:\/([A-Za-z0-9_-]{43}))?$/);
  return found && { address: found[1]!, key: found[2] ? fromBase64Url(found[2]) : null };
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
