/**
 * Fetches the programs that smart wallets on Stellar mainnet run, by their hash, into .cache/programs. The latch's tests
 * then run on the exact same bytes. They belong to their authors, so they are not part of this repository.
 *
 *   npx tsx scripts/programs.ts
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fromBase64, toBase64 } from "../sdk/src/bytes";
import { MAINNET_READ } from "../sdk/src/network";
import { Rpc } from "../sdk/src/rpc";

const PROGRAMS = [
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a",
  "f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783",
  "3e51f5b222dec74650f0b33367acb42a41ce497f72639230463070e666abba2c",
  "91a2cd56ba1a75d78eeb8ddc5d1841c5d439b7726a140bc84c850f73396298a9",
];
const CONTRACT_CODE = 7;
const folder = new URL("../.cache/programs/", import.meta.url);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The wasm is the last thing in the entry, after its length and before the padding. */
function wasmIn(entry: Buffer): Buffer {
  const start = entry.indexOf(Buffer.from([0, 0x61, 0x73, 0x6d]));
  return entry.subarray(start, start + entry.readUInt32BE(start - 4));
}

mkdirSync(folder, { recursive: true });
const servers = MAINNET_READ.rpcUrls.map((url) => new Rpc(url, (u, init) => fetch(u, init)));
await Promise.all(PROGRAMS.map(async (hash, i) => {
  const file = new URL(`${hash.slice(0, 8)}.wasm`, folder);
  if (existsSync(file) && sha256(readFileSync(file)) === hash) return;
  const key = Buffer.concat([Buffer.from([0, 0, 0, CONTRACT_CODE]), Buffer.from(hash, "hex")]);
  const { entries } = await servers[i % servers.length]!.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [toBase64(key)] });
  if (!entries?.[0]) throw new Error(`${hash} is not on mainnet any more`);
  const wasm = wasmIn(Buffer.from(fromBase64(entries[0].xdr)));
  if (sha256(wasm) !== hash) throw new Error(`the server sent something else for ${hash}`);
  writeFileSync(file, wasm);
}));
console.log(`${PROGRAMS.length} programs in .cache/programs, each with the hash it has on mainnet`);
