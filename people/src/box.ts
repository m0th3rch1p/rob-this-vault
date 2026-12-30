/**
 * What people answered. A choice is counted once, with nothing that says who made it. Words are kept only
 * when the person said that they may be published. The answer key stays here, so the page cannot count wrong.
 */
import type { Round } from "./rounds";

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

export type Would = "yes" | "maybe" | "no";
/** `first` and `second` are places in testnet-demands.json. */
export interface Guess { first: number; second: number; picked: 1 | 2; right: boolean; hour: string; said?: true }
export interface Words { would: Would; words: string; name?: string; hour: string }
/** `happened`: a thief took their phone or made them pay. Only counted: it is never kept next to words or a name. */
export interface Tally { people: number; right: number; happened: { yes: number; no: number }; would: Record<Would, number> }

export const LIMITS = { people: 5_000, body: 2_000, words: 280, name: 40, perMinute: 30 };
/** While few have answered, or nearly all the same, this count would say what happened to somebody who left a name. */
const tellsOfOne = ({ yes, no }: Tally["happened"]): boolean => yes + no < 10 || Math.min(yes, no) < 3;
const EMPTY: Tally = { people: 0, right: 0, happened: { yes: 0, no: 0 }, would: { yes: 0, maybe: 0, no: 0 } };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const refuse = (status: number, error: string): Response => json({ error }, status);

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
const ID = /^[0-9a-f-]{36}$/;
const place = (value: unknown, rounds: Round[]): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < rounds.length;

export interface BoxDeps { store: Store; rounds: Round[]; now(): number; ownerToken?: string }

export class Box {
  private turn: Promise<unknown> = Promise.resolve();
  /** Lives only in memory: addresses are not kept. */
  private readonly rates = new Map<string, { from: number; count: number }>();

  constructor(private readonly deps: BoxDeps) {}

  /** Reading the count and writing it back happens one at a time. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work);
    this.turn = next.catch(() => {});
    return next;
  }

  private async tally(): Promise<Tally> {
    return (await this.deps.store.get<Tally>("tally")) ?? structuredClone(EMPTY);
  }

  private hour(): string {
    return `${new Date(this.deps.now()).toISOString().slice(0, 13)}:00Z`;
  }

  private busy(ip: string): boolean {
    const now = this.deps.now();
    if (this.rates.size > 5_000) this.rates.clear();
    const seen = this.rates.get(ip);
    if (!seen || now - seen.from >= 60_000) {
      this.rates.set(ip, { from: now, count: 1 });
      return false;
    }
    seen.count += 1;
    return seen.count > LIMITS.perMinute;
  }

  async handle(request: Request, ip: string): Promise<Response> {
    const { pathname, origin, searchParams } = new URL(request.url);
    if (this.busy(ip)) return refuse(429, "Too many answers. Wait a minute.");
    if (pathname === "/api/answers") return this.owner(request, searchParams.get("id"));
    if (pathname === "/api/tally" && request.method === "GET") {
      const { happened, ...rest } = await this.tally();
      return json(tellsOfOne(happened) ? rest : { ...rest, happened });
    }
    if (request.method !== "POST") return refuse(404, "Not found");
    if (request.headers.get("origin") !== origin) return refuse(403, "Only this page can answer");
    const raw = await request.text();
    if (raw.length > LIMITS.body) return refuse(413, "Too long");
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return refuse(400, "Not JSON");
    }
    if (!input || typeof input !== "object") return refuse(400, "Not JSON");
    if (pathname === "/api/guess") return this.locked(() => this.guess(input));
    if (pathname === "/api/say") return this.locked(() => this.say(input));
    return refuse(404, "Not found");
  }

  private async guess(input: Record<string, unknown>): Promise<Response> {
    const { store, rounds } = this.deps;
    const { first, second, picked } = input;
    if (!place(first, rounds) || !place(second, rounds) || (picked !== 1 && picked !== 2)) return refuse(400, "Not an answer");
    const alarm = rounds[first]!.pin === "alarm" ? 1 : 2;
    if (rounds[first]!.pin === rounds[second]!.pin) return refuse(400, "One of the two must be a call for help");
    const tally = await this.tally();
    if (tally.people >= LIMITS.people) return refuse(503, "The test is over. Thank you.");
    const id = crypto.randomUUID();
    const right = picked === alarm;
    await store.put<Guess>(`guess:${id}`, { first, second, picked, right, hour: this.hour() });
    const next = { ...tally, people: tally.people + 1, right: tally.right + Number(right) };
    await store.put("tally", next);
    return json({ id, right, alarm, people: next.people, rightPeople: next.right });
  }

  private async say(input: Record<string, unknown>): Promise<Response> {
    const { store } = this.deps;
    const { id, happened, would } = input;
    if (typeof id !== "string" || !ID.test(id)) return refuse(400, "Unknown answer");
    if (typeof happened !== "boolean" || (would !== "yes" && would !== "maybe" && would !== "no")) return refuse(400, "Not an answer");
    const guess = await store.get<Guess>(`guess:${id}`);
    if (!guess) return refuse(404, "Unknown answer");
    if (guess.said) return refuse(409, "Already answered");
    const tally = await this.tally();
    tally.happened[happened ? "yes" : "no"] += 1;
    tally.would[would] += 1;
    await store.put<Guess>(`guess:${id}`, { ...guess, said: true });
    await store.put("tally", tally);
    const words = text(input.words, LIMITS.words);
    // Only words sent with this tick are kept, under a number of their own: the choice cannot be traced to a name.
    if (words && input.mayPublish === true) {
      const name = text(input.name, LIMITS.name);
      await store.put<Words>(`words:${crypto.randomUUID()}`, { would, words, ...(name ? { name } : {}), hour: this.hour() });
    }
    return json({ ok: true });
  }

  /** The whole box, and taking words out of it again when somebody asks for that. */
  private async owner(request: Request, id: string | null): Promise<Response> {
    const { store, ownerToken } = this.deps;
    if (!ownerToken || !same(request.headers.get("authorization") ?? "", `Bearer ${ownerToken}`)) return refuse(404, "Not found");
    if (request.method === "DELETE") {
      if (!id || !ID.test(id)) return refuse(400, "Which one?");
      return json({ deleted: await store.delete(`words:${id}`) });
    }
    if (request.method !== "GET") return refuse(404, "Not found");
    const [tally, guesses, words] = await Promise.all([this.tally(), store.list<Guess>({ prefix: "guess:" }), store.list<Words>({ prefix: "words:" })]);
    return json({ tally, guesses: Object.fromEntries(guesses), words: Object.fromEntries(words) });
  }
}

function same(a: string, b: string): boolean {
  let differ = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return differ === 0;
}
