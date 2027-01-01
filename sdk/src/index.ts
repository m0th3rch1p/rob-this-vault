/** @rob-this-vault/sdk. The web app starts from `createRobberyEngine` and `createForced`; scripts/your-wallet.ts shows the parts without a story. */
import { browserDeps, defaultStorage } from "./browser-deps";
import { randomBytes } from "./chain";
import { createEngine } from "./engine";
import { FORCED_VAULT_KEY, createForcedPhone, type ForcedPhone } from "./forced";
import type { RobberyEngine } from "./engine-types";
import { createLatchDemo, type LatchDemo } from "./latch-demo";
import { createSavingsPhone, savingsChain, type SavingsDeps, type SavingsPhone } from "./savings";
import type { Place } from "./place";
import { createSend, type SendDeps, type SendPhone } from "./send";

export type * from "./engine-types";
export { PIN_LENGTH, isPin, pinTrouble, randomPins } from "./alarm-pin";
export * from "./account-key";
export * from "./auth";
export * from "./backup";
export * from "./bytes";
export * from "./chain";
export * from "./contract";
export * from "./engine";
export { ed25519Sign } from "./ed25519";
export * from "./errors";
export * from "./footprint";
export { CALL_IS_OPEN_MS, LEDGERS, listenForCalls, type Call, type Heard, type Use, type Where as LedgerName } from "./calls";
export { alarmSight, carriesAlarm, placeIn, readKey } from "./hidden-alarm";
export { distanceText, mapLink, placeText, type Place } from "./place";
export * from "./latch";
export * from "./rules";
export { freezeAsHelper, freezeWithCode, guardPass, watchVault, type GuardPass } from "./watch";
export type { ForcedPhone, PayAnswer, PhoneView, Receipt } from "./forced";
export { freezeHeld, readHeld, type Held } from "./latch-helper";
export type { SavingsPhone, SavingsState } from "./savings";
export { paymentBody, paymentHash, readPayment, type Coin, type Order, type SendAnswer, type SendPhone, type SendState, type Sent } from "./send";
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

/** Savings that a wallet app opens which the person has already. `keyIn`: see `SavingsDeps`. */
export const createSavings = (options: EngineOptions & Pick<SavingsDeps, "keyIn" | "where">): SavingsPhone => {
  const storage = options.storage ?? defaultStorage();
  return createSavingsPhone({
    storage, chain: savingsChain(storage, options.fetch ?? ((url, init) => fetch(url, init))), random: randomBytes, now: () => Date.now(), keyIn: options.keyIn, ...(options.where ? { where: options.where } : {}),
  });
};

/** Pays from the account in somebody's own wallet app, on the network that it is set to. */
export const createSender = (options: EngineOptions & Pick<SendDeps, "sign" | "place">): SendPhone =>
  createSend({ storage: options.storage ?? defaultStorage(), fetch: options.fetch ?? ((url, init) => fetch(url, init)), random: randomBytes, now: () => Date.now(), sign: options.sign, ...(options.place ? { place: options.place } : {}) });

/** A wallet of another make, before and after the latch. */
export const createLatched = (options: EngineOptions = {}): LatchDemo =>
  createLatchDemo({ storage: options.storage ?? defaultStorage(), ...(options.fetch ? { fetch: options.fetch } : {}) });

export * from "./maintenance";
