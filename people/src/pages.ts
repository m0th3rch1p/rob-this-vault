/** The public address: Cloudflare Pages gives out the files and passes answers on to the box, which has no address of its own. */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BOX: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    // `?try` answers into a box of its own, so that our own checks are never counted.
    return env.BOX.get(env.BOX.idFromName(url.searchParams.has("try") ? "try" : "people")).fetch(request);
  },
};
