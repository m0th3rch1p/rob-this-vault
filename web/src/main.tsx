import { render } from "preact";
import { App } from "./app";
import { CheckPage } from "./check";
import { banner, checkWallet, createEngine, freezeWithCode, looksSecret, openGuardian, openRescue, watchVault } from "./engine";
import { GuardianPage } from "./guardian";
import { RescuePage } from "./rescue";
import { Watch } from "./watch";
import { CHECK, GUARDIAN, RESCUE, WATCH } from "./watch-link";
import "./styles.css";

const root = document.getElementById("app")!;
const after = (kind: string) => (location.hash.startsWith(kind) ? location.hash.slice(kind.length) : null);
const watched = after(WATCH);
const rescued = after(RESCUE);
const asked = after(GUARDIAN);
const checked = location.hash === "#check" ? "" : after(CHECK);
const mailbox = __PUSH__?.url ?? null;
const strip = banner && <p class="devbanner">{banner}</p>;

if (checked !== null) {
  render(<>{strip}<CheckPage first={checked} port={{ checkWallet, looksSecret }} /></>, root);
} else if (asked !== null) {
  render(<>{strip}<GuardianPage guardian={openGuardian(asked, { mailbox })} /></>, root);
} else if (rescued !== null) {
  render(<>{strip}<RescuePage address={rescued} rescue={openRescue(rescued, { mailbox })} /></>, root);
} else if (watched === null) {
  render(<App engine={createEngine()} banner={banner} />, root);
} else {
  // A watcher holds no key, so no engine and no stored vault are touched.
  const port = { watchVault, freezeWithCode };
  render(<>{strip}<Watch address={watched} port={port} push={__PUSH__} /></>, root);
}
// A link pasted into an open tab only changes the fragment.
addEventListener("hashchange", () => {
  if (["#check", WATCH, RESCUE, GUARDIAN].some((kind) => location.hash.startsWith(kind))) location.reload();
});
