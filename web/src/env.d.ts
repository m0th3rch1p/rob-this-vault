/** The closed-page alert service, or null in a build without one. */
declare const __PUSH__: { url: string; key: string; bot?: string } | null;
declare const __EVIDENCE__: { survey: { date: string; readable: number; oneKey: number } | null; latch: { url: string; date: string; wallets: number; oneKey: number; held: number } | null; code: string | null; production: string | null; links: Array<{ label: string; url: string }>;
  highlights: Array<{ stamp: string; tone: string; label: string; url: string }>;
  /** How many vaults scripts/robberies.ts robbed. */
  robberies: number | null;
  /** Recorded demands, two of each vault, and how a program did on all of them. `key`: the vault's alarm key, `name`: where its phone was. See scripts/demands.ts. */
  spot: { rounds: number; details: number; right: number; /** The most it gets with answers that are not true. */ high: number; /** An alarm that is in none of the games. */ example: { number: string; tx: string; place: string; name: string }; games: Array<{ vault: string; key: string; name: string; to: string; payments: Array<{ tx: string; at: string; until: number; number: string }> }> } | null;
};
