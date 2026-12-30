// The count of smart wallets on the main network (scripts/census.ts): a small archive that is made here, and what each maker's
// wallets say about their keys. That the four makers' programs behave so is shown on testnet by scripts/any-wallet.ts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { MAKERS, type Power, type Wallet } from "../../scripts/makers";
import { readState, type Entry } from "../../scripts/state";
import { concat, encodeStrKey, fromHex, toBase64, toHex, utf8 } from "../src/bytes";
import { XdrWriter, sc, writeScVal, type Native, type ScVal } from "../src/xdr";

const raw = (n: number) => new Uint8Array(32).fill(n);
const contract = (n: number) => encodeStrKey("contract", raw(n));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// ---- a small archive --------------------------------------------------------

const [ALIVE, GONE] = [0, 1];
const w = () => new XdrWriter();
const id = (of: number, key: ScVal) => writeScVal(w().u32(1).raw(raw(of)), key).u32(1);
const data = (of: number, key: ScVal, write: (to: XdrWriter) => XdrWriter) => write(id0(of, key)).u32(0).bytes();
const id0 = (of: number, key: ScVal) => w().u32(ALIVE).u32(7).u32(6).u32(0).raw(id(of, key).bytes());
const gone = (of: number, key: ScVal) => w().u32(GONE).u32(6).raw(id(of, key).bytes()).bytes();
const INSTANCE: ScVal = { t: "instanceKey" };
const instance = (of: number, code: Uint8Array, storage: Array<[ScVal, ScVal]> = []) =>
  data(of, INSTANCE, (to) => storage.reduce((all, [k, v]) => writeScVal(writeScVal(all, k), v), to.u32(19).u32(0).raw(code).u32(storage.length ? 1 : 0).raw(storage.length ? w().u32(storage.length).bytes() : new Uint8Array())));
const entry = (of: number, key: ScVal, value: ScVal) => data(of, key, (to) => writeScVal(to, value));
/** A program with one function. */
const wasm = (name: string) => Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 7, name.length + 4, 1, name.length, ...utf8(name), 0, 0);
const program = (code: Uint8Array) => w().u32(ALIVE).u32(7).u32(7).u32(0).raw(fromHex(sha256(code))).varOpaque(code).u32(0).bytes();

const EMPTY = "0".repeat(64);
/** `live` and `asleep`: files of records, the newest first. */
function archive(live: Uint8Array[][], asleep: Uint8Array[][] = []) {
  const files = new Map<string, Uint8Array>();
  const levels = (parts: Uint8Array[][]) => Array.from({ length: 11 }, (_, i) => {
    const [curr, snap] = [parts[2 * i], parts[2 * i + 1]].map((records) => {
      if (!records) return EMPTY;
      const file = concat(...records.map((r) => concat(w().u32((r.length | 0x80000000) >>> 0).bytes(), r)));
      files.set(sha256(file), new Uint8Array(gzipSync(file)));
      return sha256(file);
    });
    return { curr: curr!, snap: snap! };
  });
  const join = (...hashes: string[]) => sha256(fromHex(hashes.join("")));
  const list = (l: ReturnType<typeof levels>) => join(...l.map(({ curr, snap }) => join(curr, snap)));
  const history = { currentLedger: 100, currentBuckets: levels(live), hotArchiveBuckets: levels(asleep) };
  const header = concat(raw(9), fromHex(join(list(history.currentBuckets), list(history.hotArchiveBuckets))), raw(9));
  const asked: string[] = [];
  const net = {
    files, asked, header,
    /** How a file is sent. The first line breaks after half of it. */
    send: (hash: string, from: number) => new Response(files.get(hash)!.slice(from) as BodyInit, { status: from ? 206 : 200 }),
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.endsWith("stellar-history.json")) return Response.json(history);
      if (url.includes("/ledgers/100")) return Response.json({ header_xdr: toBase64(net.header), closed_at: "2026-12-30T11:00:00Z" });
      const range = new Headers(init?.headers).get("range") ?? "";
      asked.push(range);
      return net.send(url.match(/bucket-([0-9a-f]{64})/)![1]!, Number(range.match(/\d+/)?.[0] ?? 0));
    },
  };
  return net;
}
const [ME, YOU, OLD, TOKEN] = [1, 2, 3, 4];
const code = wasm("__check_auth");
const hash = fromHex(sha256(code));
const balance = (of: number) => sc.vec([sc.symbol("Balance"), sc.address(contract(of))]);
const key = (name: string) => sc.vec([sc.symbol(name), sc.u32(0)]);

test("reads the state of the network: the newest word on each entry, and who is asleep", async () => {
  const net = archive([
    [gone(TOKEN, balance(YOU)), entry(TOKEN, balance(ME), sc.i128(5n))],
    [instance(ME, hash, [[sc.symbol("Signer"), sc.u32(1)]]), entry(TOKEN, balance(ME), sc.i128(9n)), entry(TOKEN, balance(YOU), sc.i128(9n)), entry(ME, key("Meta"), sc.u32(2)), entry(ME, key("Else"), sc.u32(3))],
    [program(code), instance(YOU, hash)],
  ], [[instance(OLD, hash), instance(ME, hash)]]);
  const state = await readState(["Balance", "Meta"], { ...net, archive: "https://archive" });
  assert.deepEqual([state.ledger, state.closed], [100, "2026-12-30T11:00:00Z"]);
  assert.deepEqual([...state.contracts].map(([address, c]) => [address, c.code, c.asleep]).sort(), [[contract(ME), toHex(hash), false], [contract(YOU), toHex(hash), false], [contract(OLD), toHex(hash), true]].sort());
  assert.deepEqual(state.programs.get(toHex(hash)), ["__check_auth"]);
  assert.deepEqual(state.entries, [{ contract: contract(TOKEN), key: ["Balance", contract(ME)], value: 5n }, { contract: contract(ME), key: ["Meta", 0], value: 2 }]);
  const mine = state.contracts.get(contract(ME))!;
  for (let twice = 0; twice < 2; twice++) assert.deepEqual(mine.storage(), [["Signer", 1]]);
  assert.deepEqual(state.contracts.get(contract(YOU))!.storage(), []);
});

test("a line that breaks is taken up where it broke", async () => {
  const net = archive([[program(code), instance(ME, hash)]]);
  const [name] = [...net.files.keys()] as [string];
  const { send } = net;
  net.send = (file, from) => {
    if (from) return send(file, from);
    const half = net.files.get(name)!.slice(0, 20);
    return new Response(new ReadableStream({ start: (c) => { c.enqueue(half); }, pull: (c) => { c.error(new Error("cut")); } }));
  };
  const state = await readState([], { ...net, pause: 0 });
  assert.equal(state.contracts.size, 1);
  assert.deepEqual(net.asked, ["", "bytes=20-"]);
});

test("refuses files that somebody changed on the way", async () => {
  const records = [[instance(ME, hash)], [program(code)]];
  const other = archive(records);
  other.header = concat(raw(9), raw(9), raw(9));
  await assert.rejects(readState([], other), /not the state of that ledger/);
  const changed = archive(records);
  changed.send = () => new Response(gzipSync(concat(w().u32(0x80000004).bytes(), w().u32(0).bytes())) as BodyInit);
  await assert.rejects(readState([], changed), /is damaged/);
  const short = archive(records);
  short.send = () => new Response(gzipSync(Uint8Array.of(0x80, 0, 0)) as BodyInit);
  await assert.rejects(readState([], short), /is damaged/);
  const torn = archive(records);
  torn.send = (file) => new Response(torn.files.get(file)!.slice(0, 30) as BodyInit);
  await assert.rejects(readState([], torn), /unexpected end of file/);
  const missing = archive(records);
  missing.send = () => new Response("not here", { status: 404 });
  await assert.rejects(readState([], { ...missing, pause: 0 }), /answers 404/);
});

// ---- the makers -------------------------------------------------------------

const [LEDGER, CLOSED, NOW] = [1_000, "2026-12-30T11:00:00Z", BigInt(Date.parse("2026-12-30T11:00:00Z") / 1000)];
const own = (name: string, of: Native, value: Native): Entry => ({ contract: contract(ME), key: [name, of], value });
function power(maker: string, entries: Entry[], more: Partial<Wallet> = {}): Power {
  const wallet: Wallet = { address: contract(ME), code: "", asleep: false, storage: () => [], functions: ["__constructor"], entries, policies: new Map(), ...more };
  return MAKERS.find((m) => m.name === maker)!.power(wallet, LEDGER, CLOSED);
}
const [A, B] = [raw(0xaa), raw(0xbb)];

test("Passkey Kit: a signer without limits sends everything alone", () => {
  const passkey = (end: Native, limits: Native) => own("Secp256r1", A, ["Secp256r1", B, end, limits]);
  assert.deepEqual(power("Passkey Kit", [passkey([null], [null])]), { alone: [toHex(A)] });
  assert.deepEqual(power("Passkey Kit", [own("Ed25519", A, ["Ed25519", [LEDGER], [null]])]), { alone: [toHex(A)] });
  assert.equal(power("Passkey Kit", [own("Ed25519", A, ["Ed25519", [LEDGER - 1], [null]])]), "limited", "it has ended");
  assert.equal(power("Passkey Kit", [passkey([null], [{ [contract(TOKEN)]: null }])]), "limited");
  assert.equal(power("Passkey Kit", [passkey([null], [{}])]), "limited", "it depends on the release, so it is not counted");
  assert.equal(power("Passkey Kit", []), "not read", "no signer is left");
  // The first release.
  assert.deepEqual(power("Passkey Kit", [passkey(null, [{}])], { functions: [] }), { alone: [toHex(A)] });
  assert.equal(power("Passkey Kit", [passkey(null, [{ [contract(TOKEN)]: null }])], { functions: [] }), "limited");
  assert.equal(power("Passkey Kit", [passkey(null, [{}])]), "not read", "a newer program cannot read what the first release wrote");
});

test("Crossmint: an admin, or a standard signer without policies, sends everything alone", () => {
  const signer = (kind: string, role: Native, version?: string) => own(kind, A, version ? [version, [kind, { public_key: A }, role]] : [kind, { public_key: A }, role]);
  for (const s of [signer("Ed25519", ["Admin"]), signer("Webauthn", ["Admin"], "V3"), signer("Secp256r1", ["Standard", null, 0n]), signer("Secp256r1", ["Standard", null, NOW], "V3")]) assert.deepEqual(power("Crossmint", [s]), { alone: [toHex(A)] });
  assert.equal(power("Crossmint", [signer("Secp256r1", ["Standard", null, NOW - 1n])]), "limited", "it has ended");
  assert.equal(power("Crossmint", [signer("Secp256r1", ["Standard", [["TokenTransferPolicy", {}]], 0n])]), "limited");
  assert.equal(power("Crossmint", [signer("Multisig", ["Admin"])]), "several");
  assert.equal(power("Crossmint", []), "not read");
});

test("OpenZeppelin: the rules, in both of the ways that they are stored", () => {
  const [passkey, other, account] = [["External", contract(TOKEN), A], ["External", contract(TOKEN), B], ["Delegated", encodeStrKey("account", raw(5))]] as [Native, Native, Native];
  const POLICY = contract(8);
  /** A wallet with one rule. `kept`: what its policy keeps about it. */
  const both = (signers: Native[], kept?: Native, rule: { [name: string]: Native } = {}): Power => {
    const head = { context_type: ["Default"], name: "default", valid_until: null, ...rule };
    const policies = new Map(kept === undefined ? [] : [[`${POLICY} 0`, kept]]);
    const asked = kept === undefined ? [] : [0];
    const now = power("OpenZeppelin", [own("ContextRuleData", 0, { ...head, signer_ids: signers.map((_, i) => i), policy_ids: asked }), ...signers.map((signer, i) => own("SignerData", i, { signer, count: 1 })), ...asked.map(() => own("PolicyData", 0, { policy: POLICY, count: 1 }))], { policies });
    const before = power("OpenZeppelin", [own("Meta", 0, head), own("Signers", 0, signers), own("Policies", 0, asked.map(() => POLICY))], { policies });
    assert.deepEqual(before, now);
    return now;
  };
  const alone = { alone: [`${contract(TOKEN)} ${toHex(A)}`] };
  assert.deepEqual(both([passkey]), alone);
  assert.deepEqual(both([account]), { ask: encodeStrKey("account", raw(5)) }, "the signers of that account decide");
  assert.equal(both([passkey, other]), "several");
  assert.equal(both([passkey, other], 2), "several", "a policy that asks for two");
  assert.deepEqual(both([passkey], 1), alone);
  assert.equal(both([passkey], { spending_limit: 50n, period_ledgers: 17_280 }), "limited");
  assert.deepEqual(both([passkey], { something: 1 }), { ask: contract(ME) }, "a policy that we do not know");
  assert.deepEqual(both([passkey], undefined, { valid_until: LEDGER - 1 }), { ask: contract(ME) }, "no rule is left");
  assert.deepEqual(power("OpenZeppelin", []), { ask: contract(ME) }, "it keeps its rules in a way of its own");
  assert.equal(both([passkey], undefined, { context_type: ["CallContract", contract(TOKEN)] }), "limited");
});

test("Meridian Pay: its one key", () => {
  assert.deepEqual(power("Meridian Pay", [], { storage: () => [[["Recovery"], contract(TOKEN)], [["Signer"], A]] }), { alone: [toHex(A)] });
  assert.equal(power("Meridian Pay", []), "not read");
});

test("each program is taken for its maker's, and all others are not read", () => {
  const of = (...functions: string[]) => MAKERS.find((m) => m.is(["__check_auth", ...functions]))!.name;
  assert.equal(of("get_context_rule", "add_signer"), "OpenZeppelin");
  assert.equal(of("add_signer", "update_signer", "remove_signer", "update_contract_code"), "Passkey Kit");
  assert.equal(of("add_signer", "update_signer", "remove_signer", "upgrade"), "others");
  assert.equal(of("install_plugin", "is_deployed"), "Crossmint");
  assert.equal(of("__constructor", "rotate_signer", "_"), "Meridian Pay");
  assert.equal(power("others", []), "not read");
});
