/** The Cloudflare shell around `Box`: the page, one Durable Object and its storage. */
import { Box, type Store } from "./box";
import { ROUNDS } from "./rounds";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BOX: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  /** Reads the box. Set with `wrangler secret put OWNER_TOKEN`. */
  OWNER_TOKEN?: string;
}

export class AnswerBox {
  private readonly box: Box;

  constructor(state: { storage: Store }, env: Env) {
    this.box = new Box({ store: state.storage, rounds: ROUNDS, now: () => Date.now(), ownerToken: env.OWNER_TOKEN?.trim() });
  }

  fetch(request: Request): Promise<Response> {
    return this.box.handle(request, request.headers.get("CF-Connecting-IP") ?? "unknown");
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    // `?try` answers into a box of its own, so that our own checks are never counted.
    return env.BOX.get(env.BOX.idFromName(url.searchParams.has("try") ? "try" : "people")).fetch(request);
  },
};
