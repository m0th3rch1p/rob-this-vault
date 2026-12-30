// The production engine. The scripted build replaces this module; see build.mjs.
import { createForced, createLatched, createRobbers, freezeAsHelper, guardPass, watchVault } from "@maweng/orbit-sdk";
import { guardAt } from "./helper";
import { openWhere } from "./where";
export { checkWallet, createRobberyEngine as createEngine, freezeAsHelper, freezeWithCode, guardPass, openGuardian, looksSecret, openRescue, watchVault } from "@maweng/orbit-sdk";
/** The phone with two PINs, and the watcher that sees it only through the public network. */
export function openForced() {
  const guard = __PUSH__ && guardAt(__PUSH__, guardPass);
  const where = openWhere();
  return { phone: createForced({ watched: guard?.stands, where: where.now }), watchVault, freezeAsHelper, guard, where };
}
export const openRobbers = () => createRobbers();
export const openLatch = () => createLatched();
export const banner: string | null = null;
