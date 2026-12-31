/** @rob-this-vault/sdk. The web app starts from `createRobberyEngine` and `createForced`; scripts/your-wallet.ts shows the parts without a story. */
import { browserDeps, defaultStorage } from "./browser-deps";
import { createEngine } from "./engine";
import { FORCED_VAULT_KEY, createForcedPhone, type ForcedPhone } from "./forced";
import type { RobberyEngine } from "./engine-types";
import { createLatchDemo, type LatchDemo } from "./latch-demo";
import type { Place } from "./place";

export type * from "./engine-types";
export { PIN_LENGTH, isPin, pinTrouble, randomPins } from "./alarm-pin";
export * from "./auth";
export * from "./backup";
export * from "./bytes";
export * from "./chain";
export * from "./contract";
export * from "./engine";
export * from "./errors";
export * from "./footprint";
export { CALL_IS_OPEN_MS, listenForCalls, type Call, type Heard } from "./calls";
export { alarmSight, carriesAlarm, placeIn, readKey } from "./hidden-alarm";
export { distanceText, mapLink, placeText, type Place } from "./place";
export * from "./latch";
export * from "./rules";
export { freezeAsHelper, freezeWithCode, guardPass, watchVault, type GuardPass } from "./watch";
export type { ForcedPhone, PayAnswer, PhoneView, Receipt } from "./forced";
export type { LatchAction, LatchDemo, LatchDemoState, LatchStep, LatchView } from "./latch-demo";
export { amount, checkWallet, explain, judge, looksSecret, type HorizonAccount, type Holding, type WalletCheck, type WalletVerdict } from "./exposure";
export * from "./network";
export { OPEN_VAULT, PHONE_WORDS, WHY_NOT, tryToRob, type RobAnswer, type RobId } from "./open-vault";
export * from "./oz-account";
export * from "./p256";
export * from "./panic";
export * from "./rescue";
export * from "./rescue-request";
export * from "./rpc";
export { withSpare } from "./spare";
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

/** A vault of its own, apart from the robbery story, on a phone with a PIN and an alarm PIN. `watched` and `where`: see `ForcedDeps`. */
export function createForced(options: EngineOptions & { watched?: ((vault: string) => Promise<boolean>) | undefined; where?: () => Promise<Place | null> } = {}): ForcedPhone {
  const storage = options.storage ?? defaultStorage();
  return createForcedPhone({
    ...browserDeps({ ...options, storage, storageKey: FORCED_VAULT_KEY }), storage,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)), ...(options.watched ? { watched: options.watched } : {}), ...(options.where ? { where: options.where } : {}),
  });
}

/** A wallet of another make, before and after the latch. */
export const createLatched = (options: EngineOptions = {}): LatchDemo =>
  createLatchDemo({ storage: options.storage ?? defaultStorage(), ...(options.fetch ? { fetch: options.fetch } : {}) });

export * from "./maintenance";
