#!/usr/bin/env node
/**
 * Fetches the programs that smart wallets on Stellar mainnet run, by their hash, into .cache/programs, and the policy that
 * many of those wallets carry. The latch is then tried on the exact same bytes. They belong to their authors, so they are
 * not part of this repository.
 *
 *   node scripts/programs.mjs
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const PROGRAMS = [
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a",
  "f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783",
  "3e51f5b222dec74650f0b33367acb42a41ce497f72639230463070e666abba2c",
  "91a2cd56ba1a75d78eeb8ddc5d1841c5d439b7726a140bc84c850f73396298a9",
  // OpenZeppelin's policy that asks for a number of signatures, in two releases.
  "f72a11de6e2d5d2495d98fe61e04cd13544e64156a5a3be83ef8c2e403d14a94",
  "3ab60a613d8d982748c9a3aa8cbfebd5b231938b648eba94b8573dbb38020b2d",
];
const SERVERS = ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network"];
const CONTRACT_CODE = 7;
const folder = new URL("../.cache/programs/", import.meta.url);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fileOf = (hash) => new URL(`${hash.slice(0, 8)}.wasm`, folder);

/** The wasm is the last thing in the entry, after its length and before the padding. */
function wasmIn(entry) {
  const start = entry.indexOf(Buffer.from([0, 0x61, 0x73, 0x6d]));
  return entry.subarray(start, start + entry.readUInt32BE(start - 4));
}

async function fetchProgram(server, hash) {
  const key = Buffer.concat([Buffer.from([0, 0, 0, CONTRACT_CODE]), Buffer.from(hash, "hex")]).toString("base64");
  const response = await fetch(server, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key] } }),
  });
  const entry = (await response.json()).result?.entries?.[0];
  if (!entry) throw new Error(`${server} does not have ${hash}`);
  const wasm = wasmIn(Buffer.from(entry.xdr, "base64"));
  if (sha256(wasm) !== hash) throw new Error(`${server} sent something else for ${hash}`);
  return wasm;
}

mkdirSync(folder, { recursive: true });
await Promise.all(PROGRAMS.map(async (hash) => {
  if (existsSync(fileOf(hash)) && sha256(readFileSync(fileOf(hash))) === hash) return;
  writeFileSync(fileOf(hash), await fetchProgram(SERVERS[0], hash).catch(() => fetchProgram(SERVERS[1], hash)));
}));
console.log(`${PROGRAMS.length} programs in .cache/programs, each with the hash it has on mainnet`);
