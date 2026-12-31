/**
 * Where a phone is, in 39 bits: small enough to travel inside the number of a payment (hidden-alarm.ts), and close
 * enough to find somebody. The world is cut into cells of 76 by 76 metres at the equator, narrower towards the poles.
 */
export interface Place {
  lat: number;
  lon: number;
  /** Metres: the phone is about this close to the point, or closer. */
  within: number;
}

export const PLACE_BITS = 39n;
const LAT_CELLS = 2 ** 18;
const LON_BITS = 19n;
const LON_CELLS = 2 ** 19;
/** From the middle of a cell to its farthest corner, in metres. */
const OFF = 54;
/** What a helper is told. The fourth value of these two bits says that the phone did not know where it was. */
const WITHIN = [100, 1_000, 10_000];
const NOWHERE = BigInt(WITHIN.length) << 37n;

/** What is no place counts as "the phone did not know": an error here would stop the payment, and show the robber that something is different. */
export function packPlace(place: Place | null): bigint {
  // Not every caller has a compiler: null and "" would count as 0, which is a real place.
  if (!place || ![place.lat, place.lon, place.within].every(Number.isFinite) || Math.abs(place.lat) > 90 || Math.abs(place.lon) > 180 || place.within < 0) return NOWHERE;
  const sure = WITHIN.findIndex((metres) => place.within + OFF <= metres);
  // Too rough to send anybody there.
  if (sure < 0) return NOWHERE;
  const lat = Math.min(LAT_CELLS - 1, Math.floor(((place.lat + 90) / 180) * LAT_CELLS));
  // 180° east and 180° west are the same line.
  const lon = Math.floor(((place.lon + 180) / 360) * LON_CELLS) % LON_CELLS;
  return (BigInt(sure) << 37n) | (BigInt(lat) << LON_BITS) | BigInt(lon);
}

/** The middle of the cell. null: the phone did not know. */
export function unpackPlace(bits: bigint): Place | null {
  const within = WITHIN[Number(bits >> 37n)];
  if (within === undefined) return null;
  const lat = Number((bits >> LON_BITS) & BigInt(LAT_CELLS - 1));
  const lon = Number(bits & BigInt(LON_CELLS - 1));
  return { lat: ((lat + 0.5) / LAT_CELLS) * 180 - 90, lon: ((lon + 0.5) / LON_CELLS) * 360 - 180, within };
}

/** As maps and the police take it. Four decimals are about ten metres: more would pretend to know more. */
export const placeText = ({ lat, lon }: Place): string => `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
export const distanceText = ({ within }: Place): string => (within < 1_000 ? `${within} metres` : `${within / 1_000} km`);
/** Opens the map app of a phone, or the website. */
export const mapLink = (place: Place): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeText(place).replace(" ", ""))}`;
