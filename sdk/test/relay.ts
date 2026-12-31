// WalletConnect's relay and a wallet app behind it, played for the tests of our side, in Node and in a browser.
import { x25519 } from "@noble/curves/ed25519.js";
import { fromHex, toHex } from "../src/bytes";
import { seal, sharedKey, topicOf, unseal, type Line } from "../src/wallet-connect";

/** WalletConnect's relay, as far as it is used here: it keeps messages for each topic and passes them on. */
export function relay() {
  const kept: Array<{ topic: string; message: string; tag: number }> = [];
  const open = new Set<{ line: Line; topics: Set<string>; got: Set<string> }>();
  const urls: string[] = [];
  let down = 0;
  const wallets: Array<(topic: string, message: string, tag: number) => void> = [];
  const push = (topic: string, message: string, tag: number) => {
    kept.push({ topic, message, tag });
    for (const one of open) if (one.topics.has(topic)) one.line.onmessage?.({ data: JSON.stringify({ id: kept.length, jsonrpc: "2.0", method: "irn_subscription", params: { id: "s", data: { topic, message, tag } } }) });
    for (const hear of wallets) hear(topic, message, tag);
  };
  return {
    urls, kept, push,
    lines: () => open.size,
    /** The next `n` tries to get through fail. */
    fail: (n: number) => { down = n; },
    /** All lines break, without a word. */
    cut: () => { for (const one of [...open]) { open.delete(one); (one.line as { readyState: number }).readyState = 3; one.line.onclose?.(); } },
    hear: (listener: (typeof wallets)[number]) => wallets.push(listener),
    dial(url: string): Line {
      urls.push(url);
      const me = { line: null as unknown as Line, topics: new Set<string>(), got: new Set<string>() };
      const line: Line = {
        readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null,
        send(data) {
          const { id, method, params } = JSON.parse(data);
          if (!method) return;
          const reply = (result: unknown) => queueMicrotask(() => line.onmessage?.({ data: JSON.stringify({ id, jsonrpc: "2.0", result }) }));
          if (method === "irn_subscribe") { me.topics.add(params.topic); return reply("s"); }
          if (method === "irn_batchFetchMessages") return reply({ messages: kept.filter((one) => params.topics.includes(one.topic)), hasMore: false });
          reply(true);
          queueMicrotask(() => { if (!kept.some((one) => one.message === params.message)) push(params.topic, params.message, params.tag); });
        },
        close() { open.delete(me); line.readyState = 3; },
      };
      me.line = line;
      queueMicrotask(() => {
        if (down > 0) { down--; return line.onerror?.(); }
        line.readyState = 1;
        open.add(me);
        line.onopen?.();
      });
      return line;
    },
  };
}

export interface Plays { accounts?: string[]; refuse?: boolean; otherKey?: boolean; answer?: (xdr: string) => object | null | Promise<object>; metadata?: object }
/** A wallet app behind that relay. */
export function walletApp(on: ReturnType<typeof relay>, code: string, plays: Plays = {}) {
  const [, pairing, sym] = /^wc:([0-9a-f]{64})@2\?relay-protocol=irn&symKey=([0-9a-f]{64})&expiryTimestamp=\d+$/.exec(code)!;
  const first = fromHex(sym!);
  const secret = new Uint8Array(32).fill(9);
  const mine = toHex(x25519.getPublicKey(secret));
  const seen: any[] = [];
  let session: { topic: string; key: Uint8Array } | null = null;
  let n = 0;
  const iv = () => new Uint8Array(12).fill(100 + n++);
  const say = (message: object, tag: number) => on.push(session!.topic, seal(session!.key, message, iv()), tag);
  const listen = async (topic: string, message: string, tag: number) => {
    if (topic === pairing && tag === 1100) {
      const proposal = unseal(first, message);
      seen.push(proposal);
      if (plays.refuse) return on.push(pairing, seal(first, { id: proposal.id, jsonrpc: "2.0", error: { code: 5000, message: "User rejected." } }, iv()), 1120);
      const key = sharedKey(secret, fromHex(String(proposal.params?.proposer?.publicKey)));
      session = { topic: topicOf(key), key };
      on.push(pairing, seal(first, { id: proposal.id, jsonrpc: "2.0", result: { relay: { protocol: "irn" }, responderPublicKey: mine } }, iv()), 1101);
      say({ id: 5, jsonrpc: "2.0", method: "wc_sessionSettle", params: { relay: { protocol: "irn" }, controller: { publicKey: plays.otherKey ? "00".repeat(32) : mine, metadata: plays.metadata ?? { name: "Varial", redirect: { native: "freighterwallet://wc-redirect" } } }, namespaces: { stellar: { accounts: plays.accounts ?? [], methods: ["stellar_signXDR"], events: [] } }, expiry: 1_800_600_000 } }, 1102);
    }
    if (session && topic === session.topic && ![1102, 1109, 1112, 1114].includes(tag)) {
      const said = unseal(session.key, message);
      seen.push(said);
      if (tag !== 1108) return;
      const answer = await (plays.answer ?? ((xdr) => ({ result: { signedXDR: `signed ${xdr}` } })))(String(said.params?.request?.params?.xdr));
      if (answer) say({ id: said.id, jsonrpc: "2.0", ...answer }, 1109);
    }
  };
  on.hear((...one) => void listen(...one));
  for (const one of [...on.kept]) void listen(one.topic, one.message, one.tag);
  return { seen, say };
}
