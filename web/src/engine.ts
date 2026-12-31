// The production engine. The scripted build replaces this module; see build.mjs.
import { createForced, createLatched, freezeAsHelper, guardPass, tryToRob, watchVault, type RobAnswer } from "@rob-this-vault/sdk";
import { guardAt } from "./helper";
import { openWhere } from "./where";
export { checkWallet, createRobberyEngine as createEngine, freezeAsHelper, freezeWithCode, guardPass, openGuardian, listenForCalls, looksSecret, openRescue, watchVault } from "@rob-this-vault/sdk";
/** The phone with two PINs, and the watcher that sees it only through the public network. */
export function openForced() {
  const guard = __PUSH__ && guardAt(__PUSH__, guardPass);
  const where = openWhere();
  return { phone: createForced({ watched: guard?.stands, where: where.now }), watchVault, freezeAsHelper, guard, where };
}
export const openLatch = () => createLatched();
/** Asks Stellar's main network. Nothing is sent. */
export const robOpenVault = (onAnswer: (answer: RobAnswer) => void) => tryToRob((url, init) => fetch(url, init), onAnswer);
export const banner: string | null = null;
