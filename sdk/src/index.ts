/** @maweng/orbit-sdk. The web app starts from `createRobberyEngine` and `createForced`; scripts/your-wallet.ts shows the parts without a story. */
import { browserDeps, defaultStorage } from "./browser-deps";
import { createEngine } from "./engine";
import { FORCED_VAULT_KEY, createForcedPhone, type ForcedPhone } from "./forced";
import type { RobberyEngine } from "./engine-types";

export type * from "./engine-types";
export { PIN_LENGTH, isPin, pinTrouble } from "./alarm-pin";
export * from "./auth";
export * from "./backup";
export * from "./bytes";
export * from "./chain";
export * from "./contract";
export * from "./engine";
export * from "./errors";
export * from "./footprint";
export * from "./rules";
export { freezeWithCode, watchVault } from "./watch";
export type { ForcedPhone, PayAnswer, PhoneView, Receipt } from "./forced";
export { checkWallet, judge, looksSecret, type HorizonAccount, type Holding, type WalletCheck, type WalletVerdict } from "./exposure";
export * from "./network";
export * from "./p256";
export * from "./panic";
export * from "./rescue";
export * from "./rescue-request";
export * from "./rpc";
export * from "./sponsor";
export * from "./store";
export * from "./submit";
export * from "./tx";
export * from "./webauthn";
export * from "./xdr";

export interface EngineOptions {
  storage?: Storage;
  fetch?: typeof fetch;
}

export function createRobberyEngine(options: EngineOptions = {}): RobberyEngine {
  return createEngine(browserDeps(options));
}

/** A vault of its own, apart from the robbery story, on a phone with a PIN and an alarm PIN. */
export function createForced(options: EngineOptions = {}): ForcedPhone {
  const storage = options.storage ?? defaultStorage();
  return createForcedPhone({
    ...browserDeps({ ...options, storage, storageKey: FORCED_VAULT_KEY }), storage,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  });
}
export * from "./maintenance";
