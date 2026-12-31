import { createSender } from "@rob-this-vault/sdk";
import { openWalletApps } from "./wallet-apps";
import { openWhere } from "./where";

/** A payment from the person's own wallet app, on the main network too. The place is the real one, or none. */
export function openSend() {
  const apps = openWalletApps();
  const where = openWhere();
  return { phone: createSender({ sign: apps.signPayment, place: async () => (where.real() ? where.now() : null) }), apps, where };
}
