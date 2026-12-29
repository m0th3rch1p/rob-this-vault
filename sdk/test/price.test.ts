import assert from "node:assert/strict";
import { test } from "node:test";
import { priceOf } from "../src/chain";
import { TESTNET } from "../src/network";
import type { FetchLike } from "../src/rpc";

const HUNDRED = 1_000_000_000n;
const market = (status: number, ...records: object[]): FetchLike => async (url) => {
  assert.match(url, /destination_amount=100\.0000000$/);
  return { ok: status === 200, status, json: async () => ({ _embedded: { records } }) };
};
const price = (fetchFn: FetchLike) => priceOf(HUNDRED, TESTNET, fetchFn);

test("test dollars cost what the direct market asks", async () => {
  assert.equal(await price(market(200, { source_amount: "1.0", path: [{}] }, { source_amount: "70.1621574", path: [] })), 701_621_574n);
  assert.equal(await price(market(200, { source_amount: "1.0", path: [{}] })), null, "a way through other assets is not used");
  assert.equal(await price(market(200)), null);
});

test("when the price server does not answer, they can be bought all the same", async () => {
  assert.equal(await price(market(503)), HUNDRED * 10n);
  assert.equal(await price(async () => { throw new TypeError("Failed to fetch"); }), HUNDRED * 10n);
});
