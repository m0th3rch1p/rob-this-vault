// The production engine. The scripted build replaces this module; see build.mjs.
import { createForced, createLatched, createRobbers, watchVault } from "@maweng/orbit-sdk";
export { checkWallet, createRobberyEngine as createEngine, freezeWithCode, openGuardian, looksSecret, openRescue, watchVault } from "@maweng/orbit-sdk";
/** The phone with two PINs, and the watcher that sees it only through the public network. */
export const openForced = () => ({ phone: createForced(), watchVault });
export const openRobbers = () => createRobbers();
export const openLatch = () => createLatched();
export const banner: string | null = null;
