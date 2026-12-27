import type { EngineState, Outcome, RobberyEngine } from "./engine-types";

export type * from "./engine-types";

export interface EngineOptions {
  storage?: Storage;
  fetch?: typeof fetch;
}

const EMPTY: EngineState = {
  phase: "empty",
  setup: [],
  vault: null,
  panicCode: null,
  busy: null,
  attempts: [],
  connection: "ok",
};

const NOT_READY: Outcome = {
  status: "problem",
  reason: "not-ready",
  detail: "The vault engine is not built yet.",
  retryable: false,
};

/** Placeholder: keeps the interface importable while the engine is built. It never reports a result. */
export function createRobberyEngine(_options: EngineOptions = {}): RobberyEngine {
  return {
    getState: () => EMPTY,
    subscribe: () => () => {},
    passkeysAvailable: async () => false,
    create: async () => NOT_READY,
    attempt: async () => NOT_READY,
    refresh: async () => {},
    reset: async () => {},
  };
}
