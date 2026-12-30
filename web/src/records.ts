// What was recorded when it happened, and how to check it. The scripted build replaces this module; see build.mjs.
import { checksOf, type Part, type Records } from "../../scripts/checks";

/** build.mjs puts the records into one file beside the page. */
export async function loadChecks(): Promise<Part[]> {
  const response = await fetch("/records.json");
  if (!response.ok) throw new Error(`records: ${response.status}`);
  return checksOf((await response.json()) as Records);
}
export const banner: string | null = null;
