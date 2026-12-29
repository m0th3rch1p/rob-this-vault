/** The closed-page alert service, or null in a build without one. */
declare const __PUSH__: { url: string; key: string; bot?: string } | null;
declare const __EVIDENCE__: { survey: { date: string; readable: number; oneKey: number } | null; latch: { url: string; date: string; wallets: number; oneKey: number; held: number } | null; code: string | null; production: string | null; links: Array<{ label: string; url: string }>;
  highlights: Array<{ stamp: string; tone: string; label: string; url: string }>;
  /** How many vaults scripts/robberies.ts robbed. */
  robberies: number | null;
  /** Recorded demands, two of each vault, and how a program did on all of them. See scripts/demands.ts. */
  spot: { rounds: number; details: number; right: number; games: Array<{ vault: string; sight: string; to: string; payments: Array<{ tx: string; at: string; until: number; number: string }> }> } | null;
};
