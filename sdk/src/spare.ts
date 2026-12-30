/**
 * The server that is asked about the ledger can be down or busy just when somebody needs it. Then the next question goes
 * to a second one, run by somebody else, and stays there until that one fails. Nothing is repeated here: whether a
 * question may be asked again is for the caller to know (rpc.ts), and a payment is never sent twice.
 */
import { TESTNET, type VaultNetwork } from "./network";
import { BUSY, type FetchLike } from "./rpc";

export function withSpare(fetchFn: FetchLike, servers: Pick<VaultNetwork, "rpcUrl" | "spareRpcUrl"> = TESTNET): FetchLike {
  let now: 0 | 1 = 0;
  return async (url, init) => {
    if (url !== servers.rpcUrl) return fetchFn(url, init);
    const asked = now;
    // Several questions can fail together: they change the server once.
    const failed = () => { if (now === asked) now = asked === 0 ? 1 : 0; };
    const failing = (e: unknown): never => {
      failed();
      throw e;
    };
    const answer = await fetchFn(asked === 0 ? servers.rpcUrl : servers.spareRpcUrl, init).catch(failing);
    if (!answer.ok) failed();
    return {
      ok: answer.ok, status: answer.status,
      json: async () => {
        const body = await answer.json().catch(failing);
        if (BUSY.test((body as { error?: { message?: string } } | null)?.error?.message ?? "")) failed();
        return body;
      },
    };
  };
}
