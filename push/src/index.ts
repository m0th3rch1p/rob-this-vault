/** The Cloudflare shell around `Hub`: one Durable Object, its storage and its alarm. */
import { freezeWorks, sendFreeze } from "../../sdk/src/freeze";
import { TESTNET } from "../../sdk/src/network";
import { withSpare } from "../../sdk/src/spare";
import { keylessChain } from "../../sdk/src/watch";
import { Hub, type Store } from "./hub";

interface Env {
  HUB: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

export class PushHub {
  private readonly hub: Hub;

  constructor(state: { storage: Store }, env: Env) {
    this.hub = new Hub({
      store: state.storage,
      net: TESTNET,
      rpcFetch: withSpare((url, init) => fetch(url, init)),
      pushFetch: (url, init) => fetch(url, init),
      freeze: {
        works: (vault, signed, fetchFn) => freezeWorks(keylessChain(fetchFn), vault, signed),
        send: (vault, signed, fetchFn) => sendFreeze(keylessChain(fetchFn), vault, signed),
      },
      now: () => Date.now(),
      secrets: { privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT, telegram: env.TELEGRAM_BOT_TOKEN?.trim() },
    });
  }

  fetch(request: Request): Promise<Response> {
    return this.hub.handle(request, request.headers.get("CF-Connecting-IP") ?? "unknown");
  }

  alarm(): Promise<void> {
    return this.hub.alarm();
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.HUB.get(env.HUB.idFromName("hub")).fetch(request);
  },
};
