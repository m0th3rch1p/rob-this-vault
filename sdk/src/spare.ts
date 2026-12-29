/**
 * Stellar's own server for the test network can be down or busy just when somebody needs it. Then the next question goes
 * to a second one, run by somebody else, and stays there until that one fails. Nothing is repeated here: whether a
 * question may be asked again is for the caller to know (rpc.ts), and a payment is never sent twice.
 */
import { TESTNET } from "./network";
import { BUSY, type FetchLike } from "./rpc";

const SERVERS = [TESTNET.rpcUrl, TESTNET.spareRpcUrl] as const;

export function withSpare(fetchFn: FetchLike): FetchLike {
  let now: 0 | 1 = 0;
  return async (url, init) => {
    if (url !== SERVERS[0]) return fetchFn(url, init);
    const asked = now;
    // Several questions can fail together: they change the server once.
    const failed = () => { if (now === asked) now = asked === 0 ? 1 : 0; };
    const failing = (e: unknown): never => {
      failed();
      throw e;
    };
    const answer = await fetchFn(SERVERS[asked], init).catch(failing);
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
