// A place in 39 bits: close enough to find somebody, and honest about how close.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PLACE_BITS, distanceText, mapLink, packPlace, placeText, unpackPlace, type Place } from "../src/place";

const there = (place: Place) => unpackPlace(packPlace(place));
/** Metres between two points that are close together. */
function apart(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const lon = ((b.lon - a.lon + 540) % 360) - 180;
  return 6_371_008 * Math.hypot(lon * rad * Math.cos(((a.lat + b.lat) / 2) * rad), (b.lat - a.lat) * rad);
}

test("a place comes back within 54 metres, anywhere in the world", () => {
  let worst = 0;
  for (let i = 0; i < 20_000; i++) {
    const place = { lat: Math.random() * 180 - 90, lon: Math.random() * 360 - 180, within: 10 };
    const bits = packPlace(place);
    assert.ok(bits >= 0n && bits < 1n << PLACE_BITS);
    worst = Math.max(worst, apart(place, unpackPlace(bits)!));
  }
  assert.ok(worst <= 54.1, `${worst}`);
  assert.ok(worst > 45, "the cells are not finer than they are said to be");
});

test("the edges of the map", () => {
  for (const [lat, lon] of [[90, 180], [90, -180], [-90, 180], [-90, -180], [0, 0], [0, 180], [-0.0001, -0.0001], [89.99999, 179.99999]] as const) {
    const place = { lat, lon, within: 5 };
    const got = there(place)!;
    assert.ok(Math.abs(got.lat) <= 90 && Math.abs(got.lon) <= 180, `${lat}, ${lon}`);
    assert.ok(apart(place, got) <= 54.1, `${lat}, ${lon}: ${apart(place, got)}`);
  }
});

test("how close it says it is includes its own rounding, and never flatters", () => {
  const within = (metres: number) => there({ lat: -1.2921, lon: 36.8219, within: metres })?.within ?? null;
  assert.deepEqual([0, 46, 47, 946, 947, 9_946, 9_947, 50_000].map(within), [100, 100, 1_000, 1_000, 10_000, 10_000, null, null]);
});

test("nonsense from a phone is no place, never a wrong one", () => {
  const good = { lat: 1, lon: 2, within: 3 };
  const untyped = [{ ...good, lat: null }, { ...good, lat: "", lon: "" }, { ...good, lat: "1" }, { latitude: 1, longitude: 2, accuracy: 3 }, {}] as unknown as Array<typeof good>;
  for (const bad of [...untyped, null, { ...good, lat: NaN }, { ...good, lat: 90.1 }, { ...good, lat: -91 }, { ...good, lon: 180.5 }, { ...good, lon: Infinity }, { ...good, within: NaN }, { ...good, within: -1 }, { ...good, within: Infinity }]) {
    assert.equal(unpackPlace(packPlace(bad)), null, JSON.stringify(bad));
  }
});

test("words for people, maps and the police", () => {
  const place = { lat: -1.292099, lon: 36.821901, within: 100 };
  assert.equal(placeText(place), "-1.2921, 36.8219");
  assert.equal(mapLink(place), "https://www.google.com/maps/search/?api=1&query=-1.2921%2C36.8219");
  assert.deepEqual([100, 1_000, 10_000].map((within) => distanceText({ ...place, within })), ["100 metres", "1 km", "10 km"]);
});
