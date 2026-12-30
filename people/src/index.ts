/** The Cloudflare shell around `Box`: one Durable Object with its storage. Only the page's own worker (pages.ts) reaches it. */
import { Box, type Store } from "./box";
import { ROUNDS } from "./rounds";

export class AnswerBox {
  private readonly box: Box;

  /** `OWNER_TOKEN` reads the box. Set with `wrangler secret put OWNER_TOKEN`. */
  constructor(state: { storage: Store }, env: { OWNER_TOKEN?: string }) {
    this.box = new Box({ store: state.storage, rounds: ROUNDS, now: () => Date.now(), ownerToken: env.OWNER_TOKEN?.trim() });
  }

  fetch(request: Request): Promise<Response> {
    return this.box.handle(request, request.headers.get("CF-Connecting-IP") ?? "unknown");
  }
}

export default { fetch: () => new Response("Not found", { status: 404 }) };
