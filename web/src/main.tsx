import { render } from "preact";
import { App } from "./app";
import { banner, createEngine, freezeWithCode, watchVault } from "./engine";
import { Watch } from "./watch";
import { WATCH } from "./watch-link";
import "./styles.css";

const root = document.getElementById("app")!;
const watched = location.hash.startsWith(WATCH) ? location.hash.slice(WATCH.length) : null;

if (watched === null) {
  render(<App engine={createEngine()} banner={banner} />, root);
} else {
  // A watcher holds no key, so no engine and no stored vault are touched.
  const port = { watchVault, freezeWithCode };
  render(<>{banner && <p class="devbanner">{banner}</p>}<Watch address={watched} port={port} push={__PUSH__} /></>, root);
}
// A watch link pasted into an open tab only changes the fragment.
addEventListener("hashchange", () => {
  if (location.hash.startsWith(WATCH)) location.reload();
});
