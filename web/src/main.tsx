import { render } from "preact";
import { useState } from "preact/hooks";
import { App } from "./app";
import { Calls } from "./calls";
import { CheckPage } from "./check";
import { banner, checkWallet, createEngine, freezeAsHelper, freezeHeld, freezeWithCode, guardPass, listenForCalls, looksSecret, openForced, openGuardian, openLatch, openRescue, openSavings, openSend, readHeld, watchVault } from "./engine";
import { ForcedPage } from "./forced";
import { openWatchLink } from "./helper";
import { GuardianPage } from "./guardian";
import { LatchPage } from "./latch";
import { OwnPage } from "./own";
import { RescuePage } from "./rescue";
import { SendPage } from "./send";
import { SpotPage } from "./spot";
import { ignoreStrayClicks } from "./stray";
import { Watch } from "./watch";
import { CHECK, FORCED, GUARDIAN, LATCH, OWN, PROOF, RESCUE, ROB, SEND, SPOT, WATCH } from "./watch-link";
import "./styles.css";

const root = document.getElementById("app")!;
// The note for a browser that cannot run this page: rendering would leave it standing beside the page.
root.replaceChildren();
const after = (kind: string) => (location.hash.startsWith(kind) ? location.hash.slice(kind.length) : null);
const watched = after(WATCH);
const rescued = after(RESCUE);
const asked = after(GUARDIAN);
const checked = location.hash === "#check" ? "" : after(CHECK);
const mailbox = __PUSH__?.url ?? null;
const strip = banner && <p class="devbanner">{banner}</p>;

/** A watcher holds no key of the owner, so no engine and no stored vault are touched. */
const port = { watchVault, freezeWithCode, freezeAsHelper, guardPass, listenForCalls, readHeld, freezeHeld };
/** The link is for a vault of ours, or for any other wallet that can call for help. Only the network knows which. */
function Watched({ address, helper }: ReturnType<typeof openWatchLink>) {
  const [other, setOther] = useState(/^G[A-Z2-7]{55}$/.test(address));
  if (other) return <Calls address={address} helper={helper} port={port} push={__PUSH__} />;
  return <Watch address={address} helper={helper} port={port} push={__PUSH__} noVault={helper ? () => setOther(true) : () => void readHeld(address, null).then((held) => held && setOther(true), () => {})} />;
}

ignoreStrayClicks();
if (location.hash === FORCED) {
  render(<>{strip}<ForcedPage {...openForced()} /></>, root);
} else if (location.hash === OWN) {
  render(<>{strip}<OwnPage {...openSavings()} /></>, root);
} else if (location.hash === SEND) {
  render(<>{strip}<SendPage {...openSend()} /></>, root);
} else if (location.hash === LATCH) {
  render(<>{strip}<LatchPage demo={openLatch()} /></>, root);
} else if (location.hash === SPOT && __EVIDENCE__.spot) {
  render(<>{strip}<SpotPage spot={__EVIDENCE__.spot} /></>, root);
} else if (location.hash === PROOF) {
  // Built beside this file, from proof-main.tsx. A plain string, so that the compiler does not look for it.
  const file: string = "/proof.js";
  // Not drawn by Preact: that file has its own copy of it, which would take this for its own work.
  root.replaceChildren(Object.assign(document.createElement("main"), { textContent: "Loading…" }));
  import(file).catch(() => render(<main><p class="stuck">This page did not load. <a href={PROOF} onClick={() => location.reload()}>Try again</a></p></main>, root));
} else if (checked !== null) {
  render(<>{strip}<CheckPage first={checked} port={{ checkWallet, looksSecret }} /></>, root);
} else if (asked !== null) {
  render(<>{strip}<GuardianPage guardian={openGuardian(asked, { mailbox })} /></>, root);
} else if (rescued !== null) {
  render(<>{strip}<RescuePage address={rescued} rescue={openRescue(rescued, { mailbox })} /></>, root);
} else if (watched === null) {
  render(<App engine={createEngine()} banner={banner} />, root);
} else {
  render(<>{strip}<Watched {...openWatchLink(watched)} /></>, root);
}
// Which page is shown depends on the fragment. A link to another page only changes that, and so do "back" and a link pasted here.
const kind = () => ["#check", FORCED, ROB, OWN, SEND, LATCH, SPOT, PROOF, WATCH, RESCUE, GUARDIAN].find((one) => location.hash.startsWith(one));
const shown = kind();
history.replaceState("seen", "");
addEventListener("hashchange", () => {
  if (!shown && !kind()) return;
  // The browser would keep the place on the page. That is right for "back", but a page that was not open yet starts at its top.
  if (history.state === null) scrollTo(0, 0);
  location.reload();
});
