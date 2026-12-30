/**
 * Where the phone is, for the alarm. A robber must not see that it matters. So the browser's question comes when the
 * vault is made and never later, and the phone looks up its place before every payment, whichever PIN is typed. The
 * place is kept in memory only, and after the everyday PIN nothing uses it.
 */
import type { Place } from "@rob-this-vault/sdk";

/** Uhuru Park in Nairobi: nobody has to give a demo a place of their own. */
export const EXAMPLE: Place = { lat: -1.2894, lon: 36.8172, within: 20 };
export const isExample = ({ lat, lon }: Place): boolean => Math.hypot(lat - EXAMPLE.lat, lon - EXAMPLE.lon) < 0.001;

const KEY = "orbit-where";
/** The fingerprint prompt has to follow the last tap within a few seconds, so nobody waits longer for a satellite. */
const WAIT_MS = 2_500;
const FIRST_MS = 20_000;
/** The browser may answer with a place it already had, if it is no older than this. */
const KEPT_MS = 5_000;
/** How many seconds ago the phone was there, and how many metres away it can be by now, by car. After that, no place. */
const SINCE = [[10, 0], [60, 900], [600, 9_900]] as const;

export interface Where {
  /** Whether the alarm says where this phone is, or names the example. */
  real(): boolean;
  /** Asks the browser, in a calm moment. false: it does not say. */
  useReal(): Promise<boolean>;
  useExample(): void;
  /** The PIN pad is open: start looking. No PIN has been typed, so this gives nothing away. */
  warmUp(): void;
  now(): Promise<Place | null>;
}

export function openWhere(geo: Geolocation | undefined = navigator.geolocation): Where {
  let last: { place: Place; at: number } | null = null;
  const look = (timeout: number) => new Promise<boolean>((done) => {
    if (!geo) return done(false);
    geo.getCurrentPosition(({ coords }) => {
      last = { place: { lat: coords.latitude, lon: coords.longitude, within: coords.accuracy }, at: Date.now() };
      done(true);
    }, () => done(false), { enableHighAccuracy: true, maximumAge: KEPT_MS, timeout });
  });
  /** Whether the browser answers without a question on the screen. With the phone's own location switched off it does not say yes. */
  const quiet = async () => (await navigator.permissions?.query({ name: "geolocation" }).catch(() => null))?.state === "granted";
  const chosen = (): boolean => {
    try {
      return localStorage.getItem(KEY) === "real";
    } catch {
      return false;
    }
  };
  let real = chosen();
  const choose = (next: boolean) => {
    real = next;
    try {
      if (next) localStorage.setItem(KEY, "real");
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode: until the page is loaded again */
    }
  };
  return {
    real: () => real,
    async useReal() {
      const found = await look(FIRST_MS);
      if (found) choose(true);
      return found;
    },
    useExample: () => choose(false),
    warmUp: () => void (real && quiet().then((yes) => yes && look(FIRST_MS))),
    async now() {
      if (!real) return EXAMPLE;
      if (!(await quiet())) return null;
      await look(WAIT_MS);
      const seconds = last ? (Date.now() - last.at) / 1000 : Infinity;
      const moved = SINCE.find(([limit]) => seconds <= limit)?.[1];
      return moved === undefined ? null : { ...last!.place, within: Math.max(last!.place.within, moved) };
    },
  };
}
