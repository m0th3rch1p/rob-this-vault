// For a helper: where the phone was when it called for help. No map is asked for until they want one.
import { useState } from "preact/hooks";
import { distanceText, mapLink, placeText, type Place, type WatchView } from "@rob-this-vault/sdk";
import { CopyButton } from "./copy-link";
import { about } from "./copy";

/** About half a kilometre around the phone, or more where the place is less sure. */
const mapOf = (place: Place): string => {
  const span = Math.max(0.0035, place.within / 60_000);
  const wide = span / Math.max(0.1, Math.cos((place.lat * Math.PI) / 180));
  const box = [place.lon - wide, place.lat - span, place.lon + wide, place.lat + span].map((n) => n.toFixed(5)).join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(box)}&layer=mapnik&marker=${encodeURIComponent(`${place.lat.toFixed(5)},${place.lon.toFixed(5)}`)}`;
};

/** What to read out or send. It says that it is a test, so that nobody sends help to play money. */
const forPolice = (place: Place, at: number): string =>
  `TEST with play money. Someone may be forcing a person to pay. Their phone was at ${placeText(place)}, within about ${distanceText(place)}, at ${new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Map: ${mapLink(place)}`;

/** `whose`: this page also plays the sister's phone for the owner, who is "you" there. */
export function Found({ view, whose = "Their" }: { view: WatchView; whose?: "Their" | "Your" }) {
  const [map, setMap] = useState(false);
  const [last, ...before] = view.places;
  if (!last) return null;
  const ago = ({ ledger }: { ledger: number }) => ((view.latestLedger - ledger) * view.secondsPerLedger < 30 ? "just now" : `${about(view.latestLedger - ledger, view.secondsPerLedger)} ago`);
  const link = (place: Place) => <a href={mapLink(place)} target="_blank" rel="noreferrer">{placeText(place)}<span class="sr"> on a map, in a new tab</span></a>;
  return (
    <div class="found">
      <p>{whose} phone was at <strong class="spotted">{link(last)}</strong> <span class="ago">{ago(last)}</span>, within about {distanceText(last)}.</p>
      {map && <iframe key={placeText(last)} class="map" src={mapOf(last)} title={`Map with a mark at ${placeText(last)}`} sandbox="allow-scripts allow-same-origin allow-popups" />}
      <div class="foundbuttons">
        <button type="button" class="btn secondary" aria-expanded={map} onClick={() => setMap(!map)}>{map ? "Hide the map" : "Show the map"}</button>
        <CopyButton text={forPolice(last, view.checkedAt - (view.latestLedger - last.ledger) * view.secondsPerLedger * 1000)} label="Copy for the police" done="Copied" />
      </div>
      {before.length > 0 && <p class="small">Before that: {before.slice(0, 3).map((place, i) => <span key={place.ledger}>{i > 0 && "; "}{link(place)}, {ago(place)}</span>)}.</p>}
    </div>
  );
}
