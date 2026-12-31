/** What both services need: the guard of vaults (hub.ts) and the ear for other wallets (calls.ts). */
import { allowedOrigin, hashed, rateBucket } from "./validate";

export const PER_MINUTE = 30;

/** The parts of Durable Object storage used here. */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

/** Counts the requests of each caller. Only in memory, with a salt that is never stored: addresses are not kept. */
export class Rates {
  private readonly seen = new Map<string, { from: number; count: number }>();
  private readonly salt = crypto.getRandomValues(new Uint8Array(16));
  constructor(private readonly now: () => number) {}

  async limited(ip: string): Promise<boolean> {
    const now = this.now();
    const bucket = await hashed(this.salt, rateBucket(ip));
    if (this.seen.size > 5_000) this.seen.clear();
    const seen = this.seen.get(bucket);
    if (!seen || now - seen.from >= 60_000) {
      this.seen.set(bucket, { from: now, count: 1 });
      return false;
    }
    seen.count += 1;
    return seen.count > PER_MINUTE;
  }
}

export type Reply = (status: number, body: object | null) => Response;

/** Only our own page may read an answer. */
export const replyTo = (origin: string | null): Reply => (status, body) => new Response(body ? JSON.stringify(body) : null, {
  status,
  headers: {
    ...(body ? { "Content-Type": "application/json" } : {}),
    "Cache-Control": "no-store",
    Vary: "Origin",
    ...(allowedOrigin(origin) ? {
      "Access-Control-Allow-Origin": origin!,
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    } : {}),
  },
});

/** One piece of work after the other: reading a record and writing it back must not mix. No network call belongs inside. */
export function inTurn(): <T>(work: () => Promise<T>) => Promise<T> {
  let turn: Promise<unknown> = Promise.resolve();
  return (work) => {
    const next = turn.then(work);
    turn = next.catch(() => {});
    return next;
  };
}

/** The body as text, or null once it is longer than allowed, whatever its headers claimed. */
export async function readLimited(request: Request, limit: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(all);
}

/** The answer, or null when it fails or takes longer: other alerts are waiting behind it. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work.catch(() => null), new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}
