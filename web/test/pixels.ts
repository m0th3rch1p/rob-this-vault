/** Reads two screenshots and says how far apart they are. */
import { inflateSync } from "node:zlib";

/** The colours of a PNG as Playwright makes them: 8 bits, not interlaced, with or without transparency. */
function colours(png: Buffer): { size: string; bytes: Uint8Array } {
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const [width, height, deep, kind, , , interlaced] = [png.readUInt32BE(16), png.readUInt32BE(20), ...png.subarray(24, 29)] as [number, number, number, number, number, number, number];
  const step = kind === 6 ? 4 : 3;
  if (deep !== 8 || (kind !== 2 && kind !== 6) || interlaced) throw new Error("not a picture from a browser test");
  const [raw, row] = [inflateSync(Buffer.concat(parts)), width * step];
  const bytes = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!;
    for (let x = 0; x < row; x++) {
      const [left, up, corner] = [x >= step ? bytes[y * row + x - step]! : 0, y ? bytes[(y - 1) * row + x]! : 0, y && x >= step ? bytes[(y - 1) * row + x - step]! : 0];
      const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
      const guess = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter]!;
      bytes[y * row + x] = raw[y * (row + 1) + 1 + x]! + guess;
    }
  }
  return { size: `${width} x ${height}, ${step}`, bytes };
}

/** The largest difference of any colour of any pixel, from 0 to 255. Infinity if the pictures are not of the same size. */
export function apart(one: Buffer, other: Buffer): number {
  if (one.equals(other)) return 0;
  const [a, b] = [colours(one), colours(other)];
  return a.size === b.size ? a.bytes.reduce((most, value, i) => Math.max(most, Math.abs(value - b.bytes[i]!)), 0) : Infinity;
}
