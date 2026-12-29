/** The closed-page alert service, or null in a build without one. */
declare const __PUSH__: { url: string; key: string; bot?: string } | null;
declare const __EVIDENCE__: { survey: { date: string; readable: number; oneKey: number } | null; latch: { url: string; date: string; readable: number; oneKey: number; onTestedPrograms: number } | null; code: string | null; production: string | null; links: Array<{ label: string; url: string }>;
  highlights: Array<{ stamp: string; tone: string; label: string; url: string }>;
};
