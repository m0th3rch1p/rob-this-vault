/**
 * Guarding a vault. After the alarm PIN the payment itself carries an alarm that nobody can see without the vault's
 * alarm key (sdk/src/hidden-alarm.ts). Whoever has that key can also freeze the vault, and can never move its money.
 * This service is given it so that somebody is always watching: it tells the helpers at once, and freezes the vault as
 * late as is safe, because everybody can see a freeze and nobody can see the alarm.
 *
 * Nothing here may tell a stranger that there is an alarm. Only those who have shown the alarm key hear of it.
 */
import { backupKey } from "../../sdk/src/backup";
import { toHex } from "../../sdk/src/bytes";
import { alarmSight, carriesAlarm, freezeAt, signedSince } from "../../sdk/src/hidden-alarm";
import { centsOf } from "../../sdk/src/queue-items";
import type { Rpc } from "../../sdk/src/rpc";
import { decodeInvocation, toNative } from "../../sdk/src/xdr";
import type { VaultState } from "./diff";
import type { Store } from "./hub";
import { fromBase64Url } from "./validate";

export interface Guard {
  /** The vault's alarm key, base64url. */
  seed: string;
  until: number;
  /** What the owner signed up to this ledger has been looked at. */
  looked: number;
  alarm?: { ledger: number; cents: number | null; /** The ledger at which the vault is frozen. */ freezeAt: number };
}

/** A new guard looks this far back, in case an earlier one was lost. About a day: after that the money has left. */
const LOOK_BACK = 17_000;
/** Transactions read in one look. The next look goes on from there. */
const PER_LOOK = 4;

export const parseSeed = (value: unknown): string | null => (typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);

/** Whether this is the alarm key of the vault, which only its owner's phone and those they gave it to have. */
export const opensAlarms = (seed: string, state: VaultState): boolean => state.alarmKey !== null && toHex(backupKey(fromBase64Url(seed))) === state.alarmKey;

/** Call only with a seed that `opensAlarms`. */
export function guardWith(old: Guard | undefined, seed: string, state: VaultState, until: number): Guard {
  return old?.seed === seed ? { ...old, until } : { seed, until, looked: Math.max(0, state.ledger - LOOK_BACK) };
}

export const mustLook = (guard: Guard, state: VaultState): boolean => (state.touched ?? 0) > guard.looked;

/** The guard after a look at what the owner signed since the last one. */
export async function look(rpc: Rpc, passphrase: string, vault: string, guard: Guard, state: VaultState): Promise<Guard> {
  const { payments, opened, lookedTo } = await signedSince(rpc, vault, guard.looked + 1, state.ledger, PER_LOOK);
  const sight = alarmSight(fromBase64Url(guard.seed));
  const raised = payments.filter((p) => carriesAlarm(sight, passphrase, p.entry));
  const before = opened ? undefined : guard.alarm;
  const first = before?.ledger ?? raised[0]?.ledger;
  if (first === undefined) return { seed: guard.seed, until: guard.until, looked: lookedTo };
  const asked = raised.at(-1);
  // `queue_transfer(token, to, amount)` or `transfer(from, to, amount)`.
  const amount = asked && decodeInvocation(asked.entry.invocation)?.call.args.map(toNative)[2];
  const cents = typeof amount === "bigint" ? centsOf(amount) : before?.cents ?? null;
  return { ...guard, looked: lookedTo, alarm: { ledger: first, cents, freezeAt: freezeAt(first, state.transfers.map((t) => t.executableAt)) } };
}

/** One-time links for a helper's chat: Telegram carries 64 characters, too few for the vault and its alarm key. */
export const CODES = { lifetimeMs: 3600_000, most: 300 } as const;
const PREFIX = "code:";
interface Code { vault: string; until: number }

/** Call inside the hub's lock. */
export class Codes {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  async make(vault: string): Promise<string | null> {
    const codes = await this.store.list<Code>({ prefix: PREFIX });
    for (const [key, code] of codes) if (code.until <= this.now() && codes.delete(key)) await this.store.delete(key);
    if (codes.size >= CODES.most) return null;
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    await this.store.put<Code>(PREFIX + id, { vault, until: this.now() + CODES.lifetimeMs });
    return id;
  }

  /** Works once. */
  async take(id: string): Promise<string | null> {
    const code = await this.store.get<Code>(PREFIX + id);
    await this.store.delete(PREFIX + id);
    return code && code.until > this.now() ? code.vault : null;
  }
}
