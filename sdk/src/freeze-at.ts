const DAY = 17_280;
const HOUR = 720;

/**
 * When to freeze after a hidden alarm, as a ledger number. Late, because everybody can see a freeze; but before
 * anything that waits can leave, and before the day's limit starts again. The last quarter of the wait, an hour at
 * most, is kept for trouble on the way.
 */
export const freezeAt = (alarm: number, leaves: number[]): number =>
  Math.min(...[alarm + DAY, ...leaves].map((end) => end - Math.min(HOUR, Math.ceil(Math.max(0, end - alarm) / 4))));
