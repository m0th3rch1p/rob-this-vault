/** @maweng/orbit-sdk. `createRobberyEngine` is all the web app needs. */
import { browserDeps } from "./browser-deps";
import { createEngine } from "./engine";
import type { RobberyEngine } from "./engine-types";

export type * from "./engine-types";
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
export * from "./maintenance";
