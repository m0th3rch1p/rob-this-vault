/**
 * Guarding a vault. After the alarm PIN the payment itself carries an alarm that nobody can see without a secret of the
 * vault (sdk/src/hidden-alarm.ts). This service is given that secret so that somebody is always watching: it tells the
 * helpers at once, and freezes the vault as late as is safe, because everybody can see a freeze and nobody can see the
 * alarm.
 *
 * It gets no key that can sign anything. The freeze was signed in advance, by the phone or by a helper. It works once,
 * for this vault, and it is tried out on the network before the service says that it is watching.
 *
 * Nothing here may tell a stranger that there is an alarm. Only those who have shown the secret hear of it.
 */
import { fromBase64Url, toHex } from "../../sdk/src/bytes";
import { isSignedFreeze } from "../../sdk/src/freeze";
import { freezeAt } from "../../sdk/src/freeze-at";
import { carriesAlarm } from "../../sdk/src/hidden-alarm";
import { signedSince } from "../../sdk/src/signed";
import { centsOf } from "../../sdk/src/queue-items";
import type { Rpc } from "../../sdk/src/rpc";
import { decodeAuthEntry, decodeInvocation, toNative, type AuthEntry } from "../../sdk/src/xdr";
import type { VaultState } from "./diff";
import type { Store } from "./front";

/** Always made for the alarm key and the epoch in the vault's last known state: when either changes, the guard goes. */
export interface Guard {
  /** Shows the vault's hidden alarms, base64url. It is no key, and cannot freeze anything. */
  sight: string;
  /** The last ledger in which the network takes the signed freeze. That is kept next to this record: see `Hub.save`. */
  lasts: number;
  until: number;
  /** What the owner signed up to this ledger has been looked at. */
  looked: number;
  alarm?: { ledger: number; cents: number | null; /** The ledger at which the vault is frozen. */ freezeAt: number };
}

/** A new guard looks this far back, in case an earlier one was lost. About a day: after that the money has left. */
const LOOK_BACK = 17_000;
/** Transactions read in one look. The next look goes on from there. */
const PER_LOOK = 4;

/** A guard ends this long before its signed freeze does, so that an alarm on the last day can still be answered. */
const LAST_DAYS = 2 * 17_280;

export const parseSight = (value: unknown): string | null => (typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);

export function parseFreeze(value: unknown): AuthEntry | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    return decodeAuthEntry(fromBase64Url(value));
  } catch {
    return null;
  }
}

/** Whether both come from the vault's alarm key. Whoever has no such key cannot make a pair that passes. */
export const belongs = (sight: string, freeze: AuthEntry, vault: string, state: VaultState, passphrase: string): boolean =>
  state.alarmKey !== null && isSignedFreeze(freeze, vault, state.alarmKey, fromBase64Url(sight), passphrase);

/** When a guard that is asked for at `now` ends. */
export const guardedUntil = (lasts: number, ledger: number, now: number, lifetimeMs: number, ledgerSeconds: number): number =>
  now + Math.min(lifetimeMs, (lasts - LAST_DAYS - ledger) * ledgerSeconds * 1000);

/** Call only with what `belongs`. */
export function guardWith(old: Guard | undefined, sight: string, lasts: number, state: VaultState, until: number): Guard {
  return { ...(old?.sight === sight ? old : { looked: Math.max(0, state.ledger - LOOK_BACK) }), sight, lasts, until };
}

export const mustLook = (guard: Guard, state: VaultState): boolean => (state.touched ?? 0) > guard.looked;

/** The guard after a look at what the owner signed since the last one. */
export async function look(rpc: Rpc, passphrase: string, vault: string, guard: Guard, state: VaultState): Promise<Guard> {
  const { payments, opened, lookedTo } = await signedSince(rpc, vault, guard.looked + 1, state.ledger, PER_LOOK);
  const sight = fromBase64Url(guard.sight);
  const raised = payments.filter((p) => carriesAlarm(sight, passphrase, p.entry));
  const before = opened ? undefined : guard.alarm;
  const first = before?.ledger ?? raised[0]?.ledger;
  if (first === undefined) return { sight: guard.sight, lasts: guard.lasts, until: guard.until, looked: lookedTo };
  const asked = raised.at(-1);
  // `queue_transfer(token, to, amount)` or `transfer(from, to, amount)`.
  const amount = asked && decodeInvocation(asked.entry.invocation)?.call.args.map(toNative)[2];
  const cents = typeof amount === "bigint" ? centsOf(amount) : before?.cents ?? null;
  return { ...guard, looked: lookedTo, alarm: { ledger: first, cents, freezeAt: freezeAt(first, state.transfers.map((t) => t.executableAt)) } };
}

/** One-time links for a helper's chat: Telegram carries 64 characters, too few for the vault and its secret. */
export const CODES = { lifetimeMs: 3600_000, most: 300 } as const;
const PREFIX = "code:";
interface Code { vault: string; sight: string; until: number }

/** Call inside the hub's lock. */
export class Codes {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  async make(vault: string, sight: string): Promise<string | null> {
    const codes = await this.store.list<Code>({ prefix: PREFIX });
    for (const [key, code] of codes) if (code.until <= this.now() && codes.delete(key)) await this.store.delete(key);
    if (codes.size >= CODES.most) return null;
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    await this.store.put<Code>(PREFIX + id, { vault, sight, until: this.now() + CODES.lifetimeMs });
    return id;
  }

  /** Works once. */
  async take(id: string): Promise<Code | null> {
    const code = await this.store.get<Code>(PREFIX + id);
    await this.store.delete(PREFIX + id);
    return code && code.until > this.now() ? code : null;
  }
}
