/** The real network, storage and passkeys behind the engine. */
import { fromHex } from "./bytes";
import { ChainProblem, TestnetChain, randomBytes } from "./chain";
import type { EngineDeps } from "./engine";
import { TESTNET } from "./network";
import { RecordStore, memoryStorage, type KeyValue } from "./store";
import { problem } from "./submit";
import { feeKeyFromSeed } from "./tx";
import { browserPasskeys } from "./webauthn";

export function defaultStorage(): Storage {
  try {
    return globalThis.localStorage ?? memoryStorage();
  } catch {
    // Storage blocked by the browser: keep the vault for this page only.
    return memoryStorage();
  }
}

export function browserDeps(options: { storage?: KeyValue; fetch?: typeof fetch; storageKey?: string }): EngineDeps {
  const net = TESTNET;
  const fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const store = new RecordStore(options.storage ?? defaultStorage(), options.storageKey);
  const chain = new TestnetChain({
    net,
    fetch: fetchFn,
    feeKey: async () => {
      const record = store.get();
      if (!record) throw new ChainProblem(problem("not-ready", "Create the vault first."));
      return feeKeyFromSeed(fromHex(record.feeSeed));
    },
    channelsKeys: {
      get: async () => store.get()?.channelsKey ?? null,
      set: async (channelsKey) => {
        const record = store.get();
        if (record) store.set({ ...record, channelsKey });
      },
    },
  });
  return {
    net, store, chain,
    passkeys: browserPasskeys(randomBytes),
    random: randomBytes,
    now: () => Date.now(),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  };
}
