import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { apart } from "./pixels";

const chunk = (name: string, data: Uint8Array) => {
  const [size, body, sum] = [Buffer.alloc(4), Buffer.concat([Buffer.from(name), data]), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
/** A PNG of `rows` of colour bytes, each row stored with the given filter. */
const picture = (rows: number[][], filters: number[], step = 3) => {
  const [head, raw] = [Buffer.alloc(13), [] as number[]];
  head.writeUInt32BE(rows[0]!.length / step);
  head.writeUInt32BE(rows.length, 4);
  head.set([8, step === 3 ? 2 : 6], 8);
  rows.forEach((row, y) => {
    raw.push(filters[y]!);
    row.forEach((value, x) => {
      const [left, up, corner] = [row[x - step] ?? 0, rows[y - 1]?.[x] ?? 0, (x >= step ? rows[y - 1]?.[x - step] : 0) ?? 0];
      const paeth = [left, up, corner].reduce((best, v) => (Math.abs(left + up - corner - v) < Math.abs(left + up - corner - best) ? v : best));
      raw.push((value - [0, left, up, (left + up) >> 1, paeth][filters[y]!]!) & 255);
    });
  });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Uint8Array.from(raw))), chunk("IEND", new Uint8Array())]);
};

test("the pixel comparison finds the one pixel that is further off than the others, however the file is packed", () => {
  const rows = Array.from({ length: 5 }, (_, y) => Array.from({ length: 21 }, (_, x) => (x * 37 + y * 91) % 256));
  const other = (change: number, x = 20) => rows.map((row, y) => row.map((v, i) => (y === 4 && i === x ? (v > 127 ? v - change : v + change) : v)));
  const plain = picture(rows, [0, 0, 0, 0, 0]);
  assert.equal(apart(plain, picture(rows, [0, 1, 2, 3, 4])), 0);
  assert.equal(apart(plain, picture(other(1), [4, 3, 2, 1, 4])), 1);
  assert.equal(apart(plain, picture(other(90, 0), [2, 2, 1, 4, 3])), 90);
  assert.equal(apart(plain, picture(rows.slice(1), [0, 0, 0, 0])), Infinity);
  assert.throws(() => apart(plain, Buffer.concat([plain.subarray(0, 24), Buffer.from([16]), plain.subarray(25)])));
});
