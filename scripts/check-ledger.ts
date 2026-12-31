/**
 * Checks what this repository claims against the public ledger: checks.ts, in a terminal. No keys, nothing is sent,
 * about 20 seconds.
 *
 *   ./demo.sh verify
 *
 * ROBBERY: the record of a rehearsal instead of mainnet-robbery.json, from scripts/mainnet-vault.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { RECORDS, checksOf, type Records } from "./checks";

const files = Object.entries(RECORDS).map(([name, file]) => [name, name === "robbery" && process.env.ROBBERY ? process.env.ROBBERY : new URL(`../${file}`, import.meta.url)] as const);
const records = Object.fromEntries(files.flatMap(([name, file]) => (existsSync(file) ? [[name, JSON.parse(readFileSync(file, "utf8"))]] : []))) as Records;

/** All parts at the same time. What they find is printed in their order. */
async function main(): Promise<void> {
  console.log("Reading Stellar's public servers. No keys are used and nothing is sent.");
  const count = { PASS: 0, FAIL: 0 };
  let silent = 0;
  const running = checksOf(records).map(({ about, run }) => {
    const lines: string[] = [];
    const done = run((claim, holds, detail = "") => {
      const word = holds ? "PASS" : "FAIL";
      count[word] += 1;
      lines.push(`${word} ${claim}${detail && `: ${detail}`}`);
    });
    // One that cannot be asked is reported when its turn comes.
    done.catch(() => {});
    return { about, done, lines };
  });
  let title = "";
  for (const { about, done, lines } of running) {
    const lost = await done.then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (about !== title) console.log(`\n${about}`);
    title = about;
    for (const line of lines) console.log(line);
    if (lost) {
      silent += 1;
      console.log(`NO ANSWER from Stellar's public servers for the rest of this part: ${lost}`);
    }
  }
  console.log(`\n${count.PASS} passed, ${count.FAIL} failed`);
  if (silent) console.log(`${silent} ${silent === 1 ? "part was" : "parts were"} not checked to the end, because the connection was lost. That says nothing about the claims. Please run it again.`);
  process.exitCode = count.FAIL || silent ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
