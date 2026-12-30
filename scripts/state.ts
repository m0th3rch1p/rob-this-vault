/**
 * Everything that is stored on Stellar's main network at one moment. Every computer that becomes a node downloads it from
 * the archive of another node: about 40 files, 5 GB. They are read here while they arrive, and nothing is kept on the disk.
 *
 * The name of a file is the hash of what is in it, and all the names together give the hash in the ledger's header. Both
 * are checked, so nobody on the way can add an entry or leave one out.
 */
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { encodeStrKey, fromBase64, toHex } from "../sdk/src/bytes";
import { MAINNET_READ } from "../sdk/src/network";
import { XdrReader, readScVal, toNative, type Native } from "../sdk/src/xdr";

const ARCHIVE = "https://history.stellar.org/prd/core-live/core_live_001";
const AT_ONCE = 4;
const EMPTY = "0".repeat(64);
const [CONTRACT_DATA, CONTRACT_CODE] = [6, 7];
/** The other kinds of value that are looked at before anything is decoded. */
const [SYMBOL, VEC, ADDRESS, INSTANCE_KEY] = [15, 16, 18, 20];

export interface Entry {
  contract: string;
  key: Native;
  value: Native;
}
export interface Contract {
  /** The hash of its program. null for a token that the network itself runs. */
  code: string | null;
  /** What it keeps in the same entry as the hash. Read when somebody asks: for all contracts together it is a lot. */
  storage(): Array<[Native, Native]>;
  /** Nobody has used it for months, so the network has put it into its archive. It is still there and can be woken up. */
  asleep: boolean;
}
export interface State {
  ledger: number;
  /** When that ledger closed. */
  closed: string;
  contracts: Map<string, Contract>;
  /** What each program can be asked to do: the names of its functions. */
  programs: Map<string, string[]>;
  /** Every other entry whose key begins with one of the names asked for. */
  entries: Entry[];
}

/** What one file says: the newest word on an entry, or null where it was deleted. */
interface Part {
  programs: Map<string, string[]>;
  words: Map<string, { contract: string; bytes: Uint8Array } | null>;
}

/** Other people's contracts keep values of kinds that this library has no use for. */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

/** The bytes of a file. A line that breaks is taken up where it broke. */
async function* download(url: string, fetch: Fetch, pause: number): AsyncGenerator<Uint8Array> {
  let had = 0;
  for (let tries = 0; ; tries++) {
    try {
      const response = await fetch(url, had ? { headers: { range: `bytes=${had}-` } } : {});
      if (response.status !== (had ? 206 : 200)) throw new Error(`${url} answers ${response.status}`);
      for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
        had += bytes.length;
        yield bytes;
      }
      return;
    } catch (e) {
      if (tries === 20) throw e;
      await new Promise((done) => setTimeout(done, pause));
    }
  }
}

/** The names of the functions in a WebAssembly program. */
function functionsOf(code: Buffer): string[] {
  const names: string[] = [];
  let at = 8;
  const number = () => {
    let out = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = code[at++]!;
      out |= (byte & 127) << shift;
      if (byte < 128) return out >>> 0;
    }
  };
  while (at < code.length) {
    const section = code[at++];
    const end = number() + at;
    for (let left = section === 7 ? number() : 0; left > 0; left--) {
      const length = number();
      const name = code.toString("utf8", at, at + length);
      at += length;
      if (code[at++] === 0) names.push(name);
      number();
    }
    at = end;
  }
  return names;
}

const storageIn = (reader: XdrReader) =>
  Array.from({ length: reader.u32() === 1 ? reader.u32() : 0 }, (): [Native, Native] => [toNative(readScVal(reader)), toNative(readScVal(reader))]);

/** Looks at one record and keeps it if it is asked for. `at` and `end`: where it stands in `b`. */
function look(b: Buffer, at: number, end: number, names: Set<string>, part: Part): void {
  const kind = b.readInt32BE(at);
  if (kind === -1) return;
  const gone = kind === 1;
  // A deleted entry leaves only its key. Any other begins with the ledger that changed it last.
  let p = at + (gone ? 4 : 8);
  const type = b.readInt32BE(p);
  if (type === CONTRACT_CODE && !gone) {
    // Newer entries also count what is in the program: twelve numbers.
    p += b.readInt32BE(p + 4) === 1 ? 56 : 8;
    part.programs.set(b.toString("hex", p, p + 32), functionsOf(b.subarray(p + 36, p + 36 + b.readUInt32BE(p + 32))));
  }
  if (type !== CONTRACT_DATA) return;
  p += gone ? 4 : 8;
  if (b.readInt32BE(p) !== 1) return;
  const contract = b.toString("latin1", p + 4, p + 36);
  p += 36;
  const key = b.readInt32BE(p);
  if (key === VEC) {
    if (b.readInt32BE(p + 4) !== 1 || b.readInt32BE(p + 8) < 1 || b.readInt32BE(p + 12) !== SYMBOL) return;
    const length = b.readInt32BE(p + 16);
    const name = b.toString("latin1", p + 20, p + 20 + length);
    if (!names.has(name)) return;
    // Only what contracts hold, not what everybody holds.
    const second = p + 20 + ((length + 3) & ~3);
    if (name === "Balance" && !(b.readInt32BE(second) === ADDRESS && b.readInt32BE(second + 4) === 1)) return;
  } else if (key !== INSTANCE_KEY) return;
  const bytes = Uint8Array.from(b.subarray(p, end));
  const reader = new XdrReader(bytes);
  if (attempt(() => readScVal(reader), null) === null) return;
  const id = contract + Buffer.from(bytes.buffer, 0, reader.position()).toString("latin1");
  part.words.set(id, gone ? null : { contract, bytes });
}

async function readFile(url: string, hash: string, names: Set<string>, fetch: Fetch, pause: number): Promise<Part> {
  const part: Part = { programs: new Map(), words: new Map() };
  const sum = createHash("sha256");
  let rest: Buffer = Buffer.alloc(0);
  let sound = true;
  await pipeline(download(url, fetch, pause), createGunzip({ chunkSize: 1 << 20 }), async (chunks: AsyncIterable<Buffer>) => {
    for await (const more of chunks) {
      sum.update(more);
      const b = rest.length ? Buffer.concat([rest, more]) : more;
      let at = 0;
      while (at + 4 <= b.length) {
        const [from, end] = [at + 4, at + 4 + (b.readUInt32BE(at) & 0x7fffffff)];
        if (end > b.length) break;
        sound &&= attempt(() => { look(b, from, end, names, part); return true; }, false);
        at = end;
      }
      rest = b.subarray(at);
    }
  });
  if (!sound || rest.length || sum.digest("hex") !== hash) throw new Error(`${url} is damaged`);
  return part;
}

type Levels = Array<{ curr: string; snap: string }>;
const hashOf = (...parts: string[]) => createHash("sha256").update(Buffer.from(parts.join(""), "hex")).digest("hex");
const listHash = (levels: Levels) => hashOf(...levels.map((l) => hashOf(l.curr, l.snap)));
/** The files, newest first. */
const filesOf = (levels: Levels) => levels.flatMap((l) => [l.curr, l.snap]).filter((hash) => hash !== EMPTY);

/** The first word on an entry is the newest. */
function together(parts: Part[]): Part["words"] {
  const words: Part["words"] = new Map();
  for (const part of parts) for (const [id, word] of part.words) if (!words.has(id)) words.set(id, word);
  return words;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export interface Options {
  archive?: string;
  fetch?: Fetch;
  /** Hears how far it is. */
  tell?: (line: string) => void;
  /** Milliseconds before a broken line is tried again. */
  pause?: number;
}

/** `names`: what the keys of the wanted entries begin with. "Balance" gives what contracts hold, of any token. */
export async function readState(names: string[], { archive = ARCHIVE, fetch = globalThis.fetch, tell = () => {}, pause = 3_000 }: Options = {}): Promise<State> {
  const json = async (url: string) => (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json();
  const { currentLedger: ledger, currentBuckets, hotArchiveBuckets } = await json(`${archive}/.well-known/stellar-history.json`) as { currentLedger: number; currentBuckets: Levels; hotArchiveBuckets: Levels };
  const header = await json(`${MAINNET_READ.horizonUrl}/ledgers/${ledger}`) as { header_xdr: string; closed_at: string };
  if (!toHex(fromBase64(header.header_xdr)).includes(hashOf(listHash(currentBuckets), listHash(hotArchiveBuckets)))) throw new Error("these files are not the state of that ledger");

  const files = new Set([...filesOf(currentBuckets), ...filesOf(hotArchiveBuckets)]);
  const parts = new Map<string, Part>();
  const queue = [...files];
  const wanted = new Set(names);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let hash = queue.pop(); hash; hash = queue.pop()) {
      parts.set(hash, await readFile(`${archive}/bucket/${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash.slice(4, 6)}/bucket-${hash}.xdr.gz`, hash, wanted, fetch, pause));
      tell(`${parts.size} of ${files.size} files`);
    }
  }));

  const partsOf = (levels: Levels) => filesOf(levels).map((hash) => parts.get(hash)!);
  const live = together(partsOf(currentBuckets));
  const asleep = together(partsOf(hotArchiveBuckets));
  const state: State = { ledger, closed: header.closed_at, contracts: new Map(), programs: new Map([...parts.values()].flatMap((part) => [...part.programs])), entries: [] };
  for (const [id, word] of [...live, ...[...asleep].filter(([id]) => !live.get(id))]) {
    if (!word) continue;
    const contract = encodeStrKey("contract", Buffer.from(word.contract, "latin1"));
    const reader = new XdrReader(word.bytes);
    const key = readScVal(reader);
    reader.u32(); // How long it is meant to live.
    if (key.t !== "instanceKey") {
      state.entries.push({ contract, key: toNative(key), value: attempt(() => toNative(readScVal(reader)), null) });
      continue;
    }
    reader.u32(); // An instance, always.
    const code = reader.u32() === 0 ? toHex(reader.opaque(32)) : null;
    const rest = word.bytes.subarray(reader.position());
    state.contracts.set(contract, { code, storage: () => attempt(() => storageIn(new XdrReader(rest)), []), asleep: live.get(id) !== word });
  }
  return state;
}
