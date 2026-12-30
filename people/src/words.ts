/** What the phone's screen says in this test. The app has the same in web/src/copy.ts, among all its other texts. */
export const money = (cents: number): string => `$${cents / 100}`;
export const about = (ledgers: number, seconds: number): string => `about ${Math.round((ledgers * seconds) / 60)} min`;
export const problemText = (): string => "Try again.";
