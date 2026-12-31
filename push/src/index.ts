/** The Cloudflare shell around the two services: a Durable Object for each, with its storage and its alarm. */
import { freezeWorks, sendFreeze } from "../../sdk/src/freeze";
import { TESTNET } from "../../sdk/src/network";
import { withSpare } from "../../sdk/src/spare";
import { keylessChain } from "../../sdk/src/watch";
import { Calls } from "./calls";
import type { Store } from "./front";
import { Hub } from "./hub";

interface Objects { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
interface Env {
  HUB: Objects;
  CALLS: Objects;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

const callerOf = (request: Request): string => request.headers.get("CF-Connecting-IP") ?? "unknown";

/** Vaults of ours. */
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
    return this.hub.handle(request, callerOf(request));
  }

  alarm(): Promise<void> {
    return this.hub.alarm();
  }
}

/** Every other wallet that can call for help. */
export class CallHub {
  private readonly calls: Calls;

  constructor(state: { storage: Store }, env: Env) {
    this.calls = new Calls({
      store: state.storage,
      fetch: (url, init) => fetch(url, init),
      pushFetch: (url, init) => fetch(url, init),
      now: () => Date.now(),
      secrets: { privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
    });
  }

  fetch(request: Request): Promise<Response> {
    return this.calls.handle(request, callerOf(request));
  }

  alarm(): Promise<void> {
    return this.calls.alarm();
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const to = new URL(request.url).pathname.startsWith("/calls/") ? env.CALLS : env.HUB;
    return to.get(to.idFromName("hub")).fetch(request);
  },
};
