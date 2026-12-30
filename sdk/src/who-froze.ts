/**
 * Which key froze a vault. The vault's own event only says that it was frozen, but the transaction
 * behind it carries the signer's key, so anybody can tell the alarm key's freeze from any other.
 * That is how a watcher learns that the owner may be with a robber, with nothing sent by the phone.
 * The number of that freeze can say where the phone was: see hidden-alarm.ts.
 */
import { fromBase64 } from "./bytes";
import type { VaultConfig } from "./contract";
import { signedBy, type SignedPayment } from "./hidden-alarm";
import type { Rpc } from "./rpc";
import { encodeAuthEntry, toNative, type ScVal } from "./xdr";

/** One question may cover about 10,000 ledgers: a longer one is cut short without a word. */
const WINDOW = 9_000;
/** Together about a day. The public servers keep a week. */
const WINDOWS = 2;
/** Someone may freeze again and again; the newest few are enough. */
const FREEZES = 5;

/** By agreement between the apps, the first freeze key is the panic card and the second the alarm PIN. */
export const alarmKeyOf = (config: Pick<VaultConfig, "freezeKeys">): Uint8Array | null => config.freezeKeys[1]?.publicKey ?? null;

function holds(bytes: Uint8Array, part: Uint8Array): boolean {
  outer: for (let i = 0; i + part.length <= bytes.length; i++) {
    for (let j = 0; j < part.length; j++) if (bytes[i + j] !== part[j]) continue outer;
    return true;
  }
  return false;
}

const isFreezeEvent = (topics: ScVal[]) => topics[0]?.t === "symbol" && topics[0].v === "frozen_changed";
const froze = (value: ScVal) => (toNative(value) as { frozen?: unknown } | null)?.frozen === true;

/** What this key signed to make, or to repeat, the freeze that the vault is in now. false: it was another key. null: the network does not say. */
export async function frozenBy(rpc: Rpc, vault: string, key: Uint8Array, ledger?: number): Promise<SignedPayment | false | null> {
  const latest = ledger ?? await rpc.latestLedger();
  const seen = new Set<string>();
  // From now backwards: the freeze is nearly always recent, and an older one ends where the vault was last open.
  for (let i = 0; i < WINDOWS; i++) {
    const end = latest - WINDOW * i;
    if (end < 1) break;
    const start = Math.max(1, end - WINDOW);
    const { events } = await rpc.events({ contract: vault, startLedger: start, ...(i ? { endLedger: end } : {}) });
    for (const event of events.filter((e) => isFreezeEvent(e.topics)).reverse()) {
      if (!froze(event.value)) return seen.size ? false : null;
      if (seen.has(event.txHash)) continue;
      const { envelopeXdr } = await rpc.getTransaction(event.txHash);
      const entry = envelopeXdr && signedBy(fromBase64(envelopeXdr), vault).find((e) => holds(encodeAuthEntry(e), key));
      if (entry) return { txHash: event.txHash, ledger: event.ledger, entry };
      if (seen.add(event.txHash).size >= FREEZES) return false;
    }
  }
  return seen.size ? false : null;
}
