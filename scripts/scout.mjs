/**
 * Compares a report of Scout, CoinFabrik's scanner for Stellar contracts, with the findings that we have looked at.
 * docs/SCANNER.md says what we think of each kind. A finding that is not on the list makes this fail.
 *
 *   node scripts/scout.mjs report.json contracts/hybrid-verifier/report.json            compare
 *   node scripts/scout.mjs report.json contracts/hybrid-verifier/report.json --write    after you have looked at the new ones
 */
import { readFileSync, writeFileSync } from "node:fs";

const LIST = "contracts/scout.json";
const CRATES = ["hybrid-verifier", "latch", "p256-verifier", "smart-vault", "webauthn-verifier"];
const write = process.argv.includes("--write");
const reports = process.argv.slice(2).filter((a) => a !== "--write").map((file) => JSON.parse(readFileSync(file, "utf8")));

const scanned = reports.flatMap((r) => r.summary.executed_on.map((c) => c.name)).sort();
if (scanned.join() !== CRATES.join()) throw new Error(`Scout has scanned ${scanned.join(", ") || "nothing"}, not all five contracts`);

const severity = Object.fromEntries(reports.flatMap((r) => r.categories.flatMap((c) => c.vulnerabilities.map((v) => [v.id, v.severity]))));
// Without line numbers: they move with every edit. The same words twice in one file count twice.
const found = {};
for (const { vulnerability_id: kind, file_path: path, code_snippet: code } of reports.flatMap((r) => r.findings)) {
  const file = path.startsWith("contracts/") ? path : `contracts/hybrid-verifier/${path}`;
  const key = `${kind} | ${file} | ${code.replace(/\s+/g, " ").trim().slice(0, 120)}`;
  found[key] = (found[key] ?? 0) + 1;
}

const kinds = {};
for (const [key, n] of Object.entries(found)) kinds[key.split(" | ")[0]] = (kinds[key.split(" | ")[0]] ?? 0) + n;
console.table(Object.entries(kinds).sort().map(([kind, n]) => ({ severity: severity[kind], kind, found: n })));

if (write) {
  writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(Object.entries(found).sort()), null, 2)}\n`);
  console.log(`Written: ${LIST}. Now say in docs/SCANNER.md what you think of the new ones.`);
} else {
  const seen = JSON.parse(readFileSync(LIST, "utf8"));
  const fresh = Object.entries(found).filter(([key, n]) => n > (seen[key] ?? 0)).map(([key]) => key);
  const total = Object.values(found).reduce((a, b) => a + b, 0);
  if (fresh.length) {
    console.error(`${fresh.length} findings that nobody has looked at yet:\n${fresh.join("\n")}`);
    process.exit(1);
  }
  console.log(`${total} findings, and all of them are on our list: docs/SCANNER.md`);
}
