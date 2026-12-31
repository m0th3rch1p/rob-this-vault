/** Our name at WalletConnect's relay, or null in a build without one: then the page does not offer the wallet app on a phone. */
declare const __WALLETCONNECT__: string | null;
/** The closed-page alert service, or null in a build without one. */
declare const __PUSH__: { url: string; key: string; bot?: string } | null;
declare const __EVIDENCE__: {
  /** Every smart wallet on the main network. See scripts/census.ts. `asleep`: unused for so long that the network has put them away. `alarm`: how many run a program that the alarm was tried in. See scripts/any-wallet.ts. */
  census: { date: string; wallets: number; asleep: number; readable: number; oneKey: number; alarm: number | null } | null;
  /** A payment on testnet by an ordinary account, without any contract, that calls for help. See examples/ordinary-account. */
  ordinary: string | null;
  latch: { url: string; date: string; wallets: number; oneKey: number; held: number } | null;
  code: string | null; production: string | null; links: Array<{ label: string; url: string }>;
  highlights: Array<{ stamp: string; tone: string; label: string; url: string }>;
  /** A payment on the main network that calls for help, to show what a key reads in it. See scripts/mainnet.ts. */
  alarm: { number: string; url: string; place: string; name: string } | null;
  /** A vault on the main network that everybody may rob, and what is in it. See scripts/mainnet-vault.ts. */
  open: { url: string; coins: number } | null;
  /** How many vaults scripts/robberies.ts robbed. */
  robberies: number | null;
  /** Recorded demands, two of each vault, and how a program did on all of them. `key`: the vault's alarm key, `name`: where its phone was. See scripts/demands.ts. */
  spot: { rounds: number; details: number; right: number; /** The most it gets with answers that are not true. */ high: number; games: Array<{ vault: string; key: string; name: string; to: string; payments: Array<{ tx: string; at: string; until: number; number: string }> }> } | null;
};
