// The production engine. The scripted build replaces this module; see build.mjs.
import { createForced, createLatched, createSavings, freezeAsHelper, freezeHeld, guardPass, listenForCalls, readHeld, tryToRob, watchVault, type RobAnswer } from "@rob-this-vault/sdk";
import { guardAt } from "./helper";
import { openWalletApps } from "./wallet-apps";
import { openWhere } from "./where";
export { openSend } from "./open-send";
export { checkWallet, createRobberyEngine as createEngine, freezeAsHelper, freezeHeld, freezeWithCode, guardPass, openGuardian, listenForCalls, looksSecret, openRescue, readHeld, watchVault } from "@rob-this-vault/sdk";
/** The phone with two PINs, and the watcher that sees it only through the public network. */
export function openForced() {
  const guard = __PUSH__ && guardAt(__PUSH__, guardPass);
  const where = openWhere();
  return { phone: createForced({ watched: guard?.stands, where: where.now }), watchVault, freezeAsHelper, guard, where };
}
export const openLatch = () => createLatched();
/** Savings that the person's own wallet app opens, and a helper who sees them only through the public network. */
export function openSavings() {
  const apps = openWalletApps();
  const where = openWhere();
  return { phone: createSavings({ keyIn: apps.keyIn, where: where.now }), apps, where, listenForCalls, readHeld, freezeHeld };
}
/** Asks Stellar's main network. Nothing is sent. */
export const robOpenVault = (onAnswer: (answer: RobAnswer) => void) => tryToRob((url, init) => fetch(url, init), onAnswer);
export const banner: string | null = null;
