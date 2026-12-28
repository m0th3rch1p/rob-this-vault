// Writes the signatures the Rust tests check. Deterministic: run again, get the same bytes.
//   npx tsx contracts/hybrid-verifier/vectors/make.ts
import { writeFileSync } from "node:fs";
import { vectors } from "../../../sdk/test/backup-vectors";

for (const [name, bytes] of Object.entries(await vectors())) writeFileSync(new URL(`${name}.bin`, import.meta.url), bytes);
