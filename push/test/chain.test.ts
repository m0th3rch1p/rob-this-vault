import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fromBase64, toBase64 } from "../../sdk/src/bytes";
import { balanceLedgerKey, decodeBalanceEntry, decodeVaultInstance, instanceLedgerKey } from "../../sdk/src/instance";
import { TESTNET } from "../../sdk/src/network";
import { readVaults } from "../src/chain";
import { DOLLAR, FakeRpc, NET, calm, vaultAddress } from "./fake";

test("the keys and decoders match entries recorded from testnet", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/testnet-entries.json", import.meta.url), "utf8")) as
    { vaults: string[]; token: string; entries: Array<[string, string]> };
  const byKey = new Map(fixture.entries.map(([at, xdr]) => [at, fromBase64(xdr)]));
  const [demo, production] = fixture.vaults as [string, string];
  const vault = decodeVaultInstance(byKey.get(toBase64(instanceLedgerKey(demo)))!);
  assert.match(vault.wasmHash, /^[0-9a-f]{64}$/);
  assert.equal(vault.policyToken, TESTNET.dollar.contract);
  assert.equal(vault.freeze, "none");
  assert.equal(vault.owner.length, 130);
  assert.ok(decodeVaultInstance(byKey.get(toBase64(instanceLedgerKey(production)))!));
  assert.equal(decodeBalanceEntry(byKey.get(toBase64(balanceLedgerKey(fixture.token, demo)))!), 850_000_000n);
});

test("queue, freeze and recovery are read from the instance", async () => {
  const rpc = new FakeRpc();
  const address = vaultAddress(0);
  rpc.vaults.set(address, calm({ freeze: 2, transfers: [{ id: 3, cents: 8500, at: 1120 }], changes: [4], recovery: 1500, cents: 8500 }));
  assert.deepEqual((await readVaults(NET, rpc.fetch, [{ vault: address, balance: true }])).get(address), {
    ledger: 1000, touched: 1, owner: `04${"01".repeat(64)}`, freeze: "panic", alarmKey: null, epoch: "01".repeat(32), forced: false, transfers: [{ id: 3, cents: 8500, executableAt: 1120 }], changes: [4], recovery: 1500, balanceCents: 8500,
  });
  rpc.vaults.set(address, calm({ alarmPin: true }));
  assert.equal((await readVaults(NET, rpc.fetch, [{ vault: address, balance: false }])).get(address)!.alarmKey, `04${"16".repeat(64)}`);
  rpc.vaults.set(address, calm({ transfers: [{ id: 3, cents: 8500, at: 1120, token: vaultAddress(50) }] }));
  assert.equal((await readVaults(NET, rpc.fetch, [{ vault: address, balance: false }])).get(address)!.transfers[0]!.cents, null);
});

test("many vaults share calls of at most 100 keys", async () => {
  const rpc = new FakeRpc();
  const wanted = Array.from({ length: 230 }, (_, i) => ({ vault: vaultAddress(i), balance: i < 30 }));
  for (const w of wanted) rpc.vaults.set(w.vault, calm());
  assert.equal((await readVaults(NET, rpc.fetch, wanted)).size, 230);
  assert.deepEqual(rpc.calls, [100, 100, 60]);
});

test("missing, archived and foreign contracts are null; a failed or malformed answer teaches nothing", async () => {
  const rpc = new FakeRpc();
  const [missing, archived, foreign] = [vaultAddress(1), vaultAddress(2), vaultAddress(3)];
  rpc.vaults.set(archived, calm({ liveUntil: 999 }));
  rpc.vaults.set(foreign, calm({ hash: "cd".repeat(32) }));
  const wanted = [missing, archived, foreign].map((vault) => ({ vault, balance: true }));
  assert.deepEqual([...(await readVaults(NET, rpc.fetch, wanted)).values()], [null, null, null]);
  for (const broken of ["down", { body: "<html>" }, { body: { result: {} } }, { body: { result: { latestLedger: 5, entries: "no" } } }] as const) {
    rpc.broken = broken;
    assert.equal((await readVaults(NET, rpc.fetch, wanted)).size, 0, JSON.stringify(broken));
  }
  rpc.broken = { body: { result: { latestLedger: 5, entries: [{ key: toBase64(instanceLedgerKey(missing)), xdr: "AAAA" }] } } };
  const found = await readVaults(NET, rpc.fetch, wanted);
  assert.equal(found.has(missing), false, "an unreadable entry says nothing about its vault");
  assert.equal(DOLLAR, TESTNET.dollar.contract);
});
