// Stands in for src/engine.ts in the `--scripted` build only.
import { createScriptedEngine, createScriptedWatch, SENTINEL, type Scripted } from "./scripted-engine";
import { createScriptedForced } from "./scripted-forced";
import { createScriptedLatch } from "./scripted-latch";
import { createScriptedRescue } from "./scripted-rescue";
import { createScriptedSavings } from "./scripted-savings";
import { openWhere } from "../src/where";
import { ERROR_NAMES, type RobAnswer } from "@rob-this-vault/sdk";

const query = new URLSearchParams(location.search);
const number = (name: string) => (query.has(name) ? Number(query.get(name)) : undefined);

export { openSend } from "../src/open-send";
export const banner: string | null = `${SENTINEL}. Nothing on this page is real.`;

export function createEngine() {
  const engine = createScriptedEngine(localStorage, {
    stepMs: number("stepMs"),
    actionMs: number("actionMs"),
    ledgerMs: number("ledgerMs"),
    noPasskeys: query.has("nopasskey"),
    fail: query.get("fail") ?? undefined,
  });
  (window as unknown as { scripted: Scripted }).scripted = engine;
  return engine;
}

const watch = createScriptedWatch(localStorage, { ledgerMs: number("ledgerMs") });
(window as unknown as { scriptedWatch: object }).scriptedWatch = Object.assign(watch.control, { freeze: watch.freezeWithCode });
export const { watchVault, freezeWithCode, freezeAsHelper, guardPass } = watch;

const rescue = createScriptedRescue(localStorage, { ledgerMs: number("ledgerMs") });
rescue.control.noPasskeys = query.has("nopasskey");
(window as unknown as { scriptedRescue: typeof rescue.control }).scriptedRescue = rescue.control;
export const { openRescue, openGuardian } = rescue;
export function openForced() {
  // The browser's own answer: the tests give the browser a place, or refuse it.
  const where = openWhere();
  const forced = createScriptedForced(localStorage, { where: where.now, floorMs: number("actionMs"), ledgerMs: number("ledgerMs"), noPasskeys: query.has("nopasskey"), noGuard: query.has("noguard") });
  (window as unknown as { scriptedForced: typeof forced.control }).scriptedForced = forced.control;
  return { phone: forced.phone, watchVault: forced.watchForced, freezeAsHelper: forced.freezeAsHelper, guard: forced.guard, where };
}
const savings = createScriptedSavings({ actionMs: number("actionMs"), wallet: query.has("wallet"), waits: query.has("waits") });
(window as unknown as { scriptedSavings: typeof savings.control }).scriptedSavings = savings.control;
export const { openSavings, readHeld, freezeHeld } = savings;
export function openLatch() {
  return createScriptedLatch({ actionMs: number("actionMs") });
}
/** `holes`: what the vault would let through. `down`: the network does not answer. */
export async function robOpenVault(onAnswer: (answer: RobAnswer) => void) {
  const codes = { send: 107, all: 107, thaw: 3002, helpers: 107 } as const;
  for (const id of ["send", "all", "thaw", "helpers"] as const) {
    await new Promise((done) => setTimeout(done, number("actionMs") ?? 400));
    if (query.has("down") && id === "thaw") throw new Error("no answer");
    onAnswer({ id, refused: query.get("holes") === id ? null : { code: codes[id], name: ERROR_NAMES[codes[id]]! } });
  }
  return { left: 500_000n };
}
// These are the real ones: their tests answer for the public servers.
export { CALL_IS_OPEN_MS, checkWallet, listenForCalls, looksSecret } from "@rob-this-vault/sdk";
