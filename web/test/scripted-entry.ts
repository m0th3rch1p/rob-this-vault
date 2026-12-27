// Stands in for src/engine.ts in the `--scripted` build only.
import { createScriptedEngine, createScriptedWatch, SENTINEL, type Scripted } from "./scripted-engine";

const query = new URLSearchParams(location.search);
const number = (name: string) => (query.has(name) ? Number(query.get(name)) : undefined);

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
(window as unknown as { scriptedWatch: typeof watch.control }).scriptedWatch = watch.control;
export const { watchVault, freezeWithCode } = watch;
