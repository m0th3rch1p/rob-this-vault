// The production engine. The scripted build replaces this module; see build.mjs.
import { createForced, createLatched, createRobbers, freezeAsHelper, guardPass, watchVault } from "@maweng/orbit-sdk";
import { guardAt } from "./helper";
export { checkWallet, createRobberyEngine as createEngine, freezeAsHelper, freezeWithCode, guardPass, openGuardian, looksSecret, openRescue, watchVault } from "@maweng/orbit-sdk";
/** The phone with two PINs, and the watcher that sees it only through the public network. */
export function openForced() {
  const guard = __PUSH__ && guardAt(__PUSH__, guardPass);
  return { phone: createForced({ watched: guard?.stands }), watchVault, freezeAsHelper, guard };
}
export const openRobbers = () => createRobbers();
export const openLatch = () => createLatched();
export const banner: string | null = null;
