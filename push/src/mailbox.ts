/**
 * Passes guardians' approvals from their phones to the new one. An approval is a signature that only
 * works for one recovery request, so it is not a secret; the receiving phone checks every note
 * before it counts, so nothing left here by a stranger can do more than take up room.
 */
import type { Store } from "./front";

export const MAILBOX = {
  lifetimeMs: 24 * 3600_000,
  /** Two are needed. The rest is room for a retry, or for a stranger's nonsense. */
  notes: 8,
  noteChars: 7_200,
  boxes: 300,
} as const;

interface Box { expiresAt: number; notes: string[] }
const PREFIX = "box:";

export const isBox = (value: string): boolean => /^[0-9a-f]{32}$/.test(value);
const isNote = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAILBOX.noteChars && /^[A-Za-z0-9_-]+$/.test(value);

/** Call inside the hub's lock. */
export class Mailbox {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  async read(id: string): Promise<string[]> {
    const box = await this.store.get<Box>(PREFIX + id);
    return box && box.expiresAt > this.now() ? box.notes : [];
  }

  async leave(id: string, note: unknown): Promise<"left" | "bad-note" | "box-full" | "full"> {
    if (!isNote(note)) return "bad-note";
    const notes = await this.read(id);
    if (notes.includes(note)) return "left";
    if (notes.length >= MAILBOX.notes) return "box-full";
    if (!notes.length && await this.sweep() >= MAILBOX.boxes) return "full";
    await this.store.put<Box>(PREFIX + id, { expiresAt: this.now() + MAILBOX.lifetimeMs, notes: [...notes, note] });
    return "left";
  }

  /** Throws out what has expired and returns how many boxes are left. */
  private async sweep(): Promise<number> {
    let left = 0;
    for (const [key, box] of await this.store.list<Box>({ prefix: PREFIX })) {
      if (box.expiresAt > this.now()) left += 1;
      else await this.store.delete(key);
    }
    return left;
  }
}
