// The vault on the main network that everybody may rob. The network is played here: it keeps the vault and says no.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { softwareSigner } from "../src/auth";
import { backupKey } from "../src/backup";
import { concat, fromBase64, fromHex, toBase64, toHex, utf8 } from "../src/bytes";
import { constructorArgs, type VaultKey } from "../src/contract";
import { signedBy } from "../src/signed";
import { checkWallet, explain } from "../src/exposure";
import { balanceLedgerKey } from "../src/instance";
import { MAINNET_READ, TESTNET } from "../src/network";
import { OPEN_VAULT, PHONE_WORDS, tryToRob, type RobAnswer } from "../src/open-vault";
import type { FetchLike } from "../src/rpc";
import { encodeScVal, sc, toNative, type ScVal } from "../src/xdr";

const key = (n: number): VaultKey => ({ kind: "p256", publicKey: backupKey(new Uint8Array(32).fill(n)) });
const phone: VaultKey = { kind: "p256", publicKey: softwareSigner(sha256(utf8(PHONE_WORDS))).publicKey };
const TOKEN = TESTNET.dollar.contract;
const HOLDS = 500_000n;
const [owner, verifiers, oracle, policy, protection] = constructorArgs({
  owner: phone, verifiers: { p256: TESTNET.contracts.p256Verifier, webauthn: TESTNET.contracts.webauthnVerifier },
  oracle: { oracle: TESTNET.oracle.contract, asset: TESTNET.oracle.asset, decimals: 14 },
  policy: { token: TOKEN, instantDailyCap: 150_000n, transferDelayLedgers: 17_280, recoveryDelayLedgers: 12 },
  protection: { recoveryKey: key(1), guardians: [key(2), key(3), key(4)], freezeKeys: [key(5)] },
}) as [ScVal, ScVal, ScVal, ScVal, ScVal];
const kept = protection.t === "map" ? Object.fromEntries(protection.v.map(([k, v]) => [String(toNative(k)), v])) : {};
const READS: Record<string, ScVal> = {
  get_config: sc.struct({ owner, verifiers, oracle, policy, ...kept, freeze_kind: sc.u32(2), lockdown_until_ledger: sc.u32(0), production_delays: sc.bool(false) }),
  get_rules: { t: "map", v: [[sc.u32(7), sc.vec([sc.symbol("Owner")])], [sc.u32(9), sc.vec([sc.symbol("Unfreeze"), sc.bytes(key(2).publicKey)])]] },
  get_auth_epoch: sc.bytes(new Uint8Array(32).fill(8)),
  balance: sc.i128(HOLDS),
};
const TRIES = ["queue_transfer", "queue_change", "set_frozen", "transfer"] as const;
type Try = (typeof TRIES)[number];

/** `says`: what it answers when the vault's program has run. Undefined: the vault let it happen. */
function network(says: (what: Try) => string | undefined, down: string[] = []) {
  const asked: string[] = [];
  const signed: Array<{ what: Try; envelope: Uint8Array }> = [];
  const fetch: FetchLike = async (url, init) => {
    const { method, params } = JSON.parse(init?.body ?? "{}") as { method: string; params?: { transaction?: string } };
    asked.push(`${url} ${method}`);
    if (down.includes(url)) throw new TypeError("Failed to fetch");
    const envelope = fromBase64(params?.transaction ?? "");
    const text = Buffer.from(envelope).toString("latin1");
    const read = Object.keys(READS).find((fn) => text.includes(fn));
    const what = TRIES.find((fn) => text.includes(fn));
    let result: object = { sequence: 100, latestLedger: 100 };
    if (read) result = { latestLedger: 100, results: [{ auth: [], xdr: toBase64(encodeScVal(READS[read]!)) }] };
    else if (what) {
      signed.push({ what, envelope });
      const error = says(what);
      result = { latestLedger: 100, ...(error === undefined ? { transactionData: "", minResourceFee: "1" } : { error }) };
    }
    return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };
  return { asked, signed, fetch };
}
async function rob(net: ReturnType<typeof network>): Promise<[RobAnswer[], bigint]> {
  const answers: RobAnswer[] = [];
  const { left } = await tryToRob(net.fetch, (answer) => answers.push(answer));
  return [answers, left];
}
const no = (code: number) => `HostError: Error(Contract, #${code})`;

test("four ways to the money are asked of the main network, and nothing is ever sent", async () => {
  const net = network((what) => no(what === "set_frozen" ? 3002 : 107));
  const [answers, left] = await rob(net);
  assert.deepEqual(answers, [
    { id: "send", refused: { code: 107, name: "Frozen" } }, { id: "all", refused: { code: 107, name: "Frozen" } },
    { id: "thaw", refused: { code: 3002, name: "UnvalidatedContext" } }, { id: "helpers", refused: { code: 107, name: "Frozen" } },
  ]);
  assert.equal(left, HOLDS);
  assert.deepEqual([...new Set(net.asked)].sort(), [`${MAINNET_READ.rpcUrls[0]} getLatestLedger`, `${MAINNET_READ.rpcUrls[0]} simulateTransaction`]);
  // Each is signed once, for this vault, with the stolen key.
  for (const { what, envelope } of net.signed) assert.ok(signedBy(envelope, OPEN_VAULT.address).length === 1 && toHex(envelope).includes(toHex(phone.publicKey)), what);
});

test("a way in is reported as one", async () => {
  const [answers] = await rob(network((what) => (what === "set_frozen" ? undefined : no(107))));
  assert.deepEqual(answers.map(({ id, refused }) => [id, refused?.code ?? null]), [["send", 107], ["all", 107], ["thaw", null], ["helpers", 107]]);
});

test("only the vault's own no counts as a refusal", async () => {
  for (const error of ["HostError: Error(Budget, ExceededLimit)", no(10)]) await assert.rejects(rob(network(() => error)), /could not run it/);
});

test("a second server answers when the first is down", async () => {
  const net = network(() => no(107), [MAINNET_READ.rpcUrls[0]]);
  assert.equal((await rob(net))[0].length, 4);
  assert.ok(net.asked.at(-1)!.startsWith(MAINNET_READ.rpcUrls[1]));
});

test("it is the vault in the record of the robbery", { skip: !existsSync(new URL("../../mainnet-robbery.json", import.meta.url)) }, () => {
  const { contracts, robber } = JSON.parse(readFileSync(new URL("../../mainnet-robbery.json", import.meta.url), "utf8"));
  assert.deepEqual(OPEN_VAULT, { address: contracts.open, robber, some: 100_000n });
});

test("the wallet check knows our vault on the main network, and names the coin of its limit", async () => {
  const [KALE] = MAINNET_READ.others.filter((c) => c.code === "KALE");
  const look = async (token: string, freeze: number, holds = 800_000n) => {
    const config = sc.struct({ owner, verifiers, oracle, policy: sc.struct({ token: sc.address(token), instant_daily_cap: sc.i128(150_000n), transfer_delay_ledgers: sc.u32(17_280), recovery_delay_ledgers: sc.u32(12) }), ...kept, freeze_kind: sc.u32(freeze), lockdown_until_ledger: sc.u32(0), production_delays: sc.bool(false) });
    const asked = new Set<string>();
    const fetch: FetchLike = async (url, init) => {
      asked.add(url);
      const { method, params } = JSON.parse(init!.body!) as { method: string; params: { keys: string[] } };
      const balance = balanceLedgerKey(KALE!.contract, OPEN_VAULT.address);
      // An instance names its code 60 bytes in. A balance stands behind its key.
      const entries = params.keys?.length === 1 ? [{ key: params.keys[0], xdr: toBase64(concat(new Uint8Array(60), fromHex(MAINNET_READ.contracts.vaultWasmHash))) }]
        : [{ key: toBase64(balance), xdr: toBase64(concat(balance.slice(0, 4), new Uint8Array(4), balance.slice(4), encodeScVal(sc.struct({ amount: sc.i128(holds) })))) }];
      const result = method === "getLedgerEntries" ? { latestLedger: 100, entries } : { latestLedger: 100, results: [{ auth: [], xdr: toBase64(encodeScVal(config)) }] };
      return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
    };
    const found = await checkWallet(OPEN_VAULT.address, { fetch });
    assert.ok("verdict" in found && found.network === "mainnet");
    assert.deepEqual([...asked], [MAINNET_READ.rpcUrls[0]]);
    return [found.verdict.kind, explain(found).title];
  };
  assert.deepEqual(await look(KALE!.contract, 0), ["vault", "At most 0.01 KALE at once."]);
  assert.deepEqual(await look(KALE!.contract, 0, 0n), ["vault", "Nothing. It is empty."]);
  assert.deepEqual(await look(KALE!.contract, 2), ["vault", "Nothing. It is frozen."]);
  assert.equal((await look(TOKEN, 0))[0], "own-rules", "a limit on a coin that is not looked at is not put into words");
});
