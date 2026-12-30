/** The closed-page alert service, or null in a build without one. */
declare const __PUSH__: { url: string; key: string; bot?: string } | null;
declare const __EVIDENCE__: { survey: { date: string; readable: number; oneKey: number } | null; latch: { url: string; date: string; wallets: number; oneKey: number; held: number } | null; code: string | null; production: string | null; links: Array<{ label: string; url: string }>;
  highlights: Array<{ stamp: string; tone: string; label: string; url: string }>;
  /** A payment on the main network that calls for help, to show what a key reads in it. See scripts/mainnet.ts. */
  alarm: { number: string; url: string; place: string; name: string } | null;
  /** A vault on the main network that everybody may rob, and what is in it. See scripts/mainnet-vault.ts. */
  open: { url: string; dollars: number; coins: number } | null;
  /** How many vaults scripts/robberies.ts robbed. */
  robberies: number | null;
  /** Recorded demands, two of each vault, and how a program did on all of them. `key`: the vault's alarm key, `name`: where its phone was. See scripts/demands.ts. */
  spot: { rounds: number; details: number; right: number; /** The most it gets with answers that are not true. */ high: number; games: Array<{ vault: string; key: string; name: string; to: string; payments: Array<{ tx: string; at: string; until: number; number: string }> }> } | null;
};
