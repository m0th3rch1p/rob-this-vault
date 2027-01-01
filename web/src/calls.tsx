// What a helper sees of a wallet that is no vault of ours: does one of its payments call for help, and from where?
import { useEffect, useRef, useState } from "preact/hooks";
import { CALL_IS_OPEN_MS, mapLink, placeText, type Call, type Heard } from "@rob-this-vault/sdk";
import { Notifications, useAlerts } from "./alerts";
import { Found, type Spotted } from "./found";
import { Keep, useHeld, type HeldPort } from "./held";
import { keepKey, keyFrom, sightText } from "./helper";
import { Eyebrow } from "./parts";
import type { Push } from "./push";
import { Uses, WasIt, useUsed } from "./used";
import { FreezeForm } from "./watch";

export interface CallsPort extends HeldPort { listenForCalls: (address: string, alarmKey: Uint8Array, onUpdate: (u: Heard) => void) => () => void }

type Listened = Extract<Heard, { status: "ok" }>;

const STALE_MS = 60_000;
/** How often it is read for somebody who has only the address, and perhaps the paper code. */
const PAPER_MS = 15_000;
const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** `push`: our alert service. It listens to other wallets on a path of its own. */
export function Calls({ address, port, push = null, helper }: { address: string; port: CallsPort; push?: Push | null; helper: Uint8Array | null }) {
  const [heard, setHeard] = useState<Listened | null>(null);
  const [problem, setProblem] = useState<Exclude<Heard, Listened> | null>(null);
  const [now, setNow] = useState(Date.now());
  const used = useUsed(address, heard);
  // A smart wallet's payments do not show whether there was a PIN.
  const account = address.startsWith("G");
  const alerts = useAlerts({ address, valid: !!helper, push: push && { ...push, url: `${push.url}/calls` }, sight: helper && sightText(helper), every: account && used.every });
  const everyNow = useRef(used.every);
  everyNow.current = used.every;

  useEffect(() => {
    if (!helper) return;
    let first = true;
    return port.listenForCalls(address, helper, (update) => {
      setNow(Date.now());
      if (update.status === "problem") return setProblem(update);
      setProblem(null);
      setHeard(update);
      // What was there before is on this page. Only what comes now is news.
      if (!first) for (const { hash } of update.fresh) alerts.show(hash, "call");
      if (!first && everyNow.current && update.freshWithoutPin.length) alerts.show(`${address}:no-pin`, "no-pin");
      first &&= update.behind;
    });
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  // Our latch is on testnet for everybody, so that is where a helper can do more than call for help.
  const [held, look] = useHeld(port, address, helper, !helper ? Math.floor(now / PAPER_MS) : heard?.where === "testnet" ? heard.checkedAt : null);
  const waits = !!held && !held.frozen && held.leavesInSeconds !== null;

  const nobody = problem?.reason === "no-wallet";
  const [open, past] = [true, false].map((isOpen) => heard?.calls.filter(({ at }) => now - at < CALL_IS_OPEN_MS === isOpen) ?? []) as [Call[], Call[]];
  const stale = !!heard && (!!problem || now - heard.checkedAt > STALE_MS);
  const headline = !helper ? (held?.frozen ? "The wallet is frozen." : waits ? "A payment is waiting." : held ? "Nothing is waiting." : "This link has no key.") : nobody ? "Nobody has used this address." : open.length ? (held?.frozen ? "The wallet is frozen." : "A payment calls for help.")
    : heard?.behind && !stale ? "Checking the wallet…" : heard && !stale ? (held?.frozen ? "The wallet is frozen." : waits ? "A payment is waiting." : used.news.length ? "Used without a PIN." : past.length ? "No new call for help." : "No call for help.") : heard || problem ? "Cannot check right now." : "Checking the wallet…";
  const tone = open.length && !held?.frozen ? "alarm" : heard && !heard.behind && !stale && !waits && !used.news.length ? "calm" : "unknown";
  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.documentElement.dataset.scene = "watch";
    document.title = `${headline} Someone’s wallet`;
  }, [headline]);

  const play = heard?.where === "testnet";
  // A call for help comes first, and then nobody is asked about the others.
  const listed = open.length ? heard!.withoutPin : used.before;
  const places = open.flatMap(({ at, place }): Spotted[] => (place ? [{ ...place, at }] : []));
  const list = (calls: Call[]) => (
    <ul class="heard">
      {calls.map(({ hash, url, at, place }) => <li key={hash}>{when(at)}: <a href={url} target="_blank" rel="noreferrer">the payment that called</a>{place && <>, from <a href={mapLink(place)} target="_blank" rel="noreferrer">{placeText(place)}</a></>}</li>)}
    </ul>
  );
  return (
    <>
      <main class={`watch is-${tone}`}>
        <Eyebrow>{helper ? "You are the helper of someone’s wallet." : "You are watching someone’s wallet."} This page cannot move money.</Eyebrow>
        <div role="status" aria-live="assertive">
          <h1 tabIndex={-1}>{headline}</h1>
        </div>
        {!helper && held && (held.frozen || waits) && <section class="leaving"><Keep held={held} called={false} onFrozen={look} /></section>}
        {!helper && held && !held.frozen && <FreezeForm what="wallet" freeze={(code) => port.freezeHeld(address, code)} onFrozen={look} />}
        {!helper && <KeyForm address={address} beside={!!held} />}
        {nobody && <p class="lede">Ask the person who sent it to copy the link again.</p>}
        {problem && !nobody && !heard && <p class="lede">{problem.reason === "offline" ? "You are offline." : "The network did not answer."} This page keeps trying.</p>}
        {stale && <p class="stale">Not checked since {new Date(heard.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. What is below may be old. This page keeps trying.</p>}
        {heard?.behind && !stale && <p class="lede">A lot of payments went to or from this wallet. This page is still reading them.</p>}
        {open.length > 0 && (
          <section class="leaving">
            <p class="ask">Someone may be forcing the owner to pay.</p>
            <ol class="advice">
              <li><strong>Do not call or message their phone.</strong> The robber may be holding it. It still looks normal to them.</li>
              {places.length > 0
                ? <li><strong>Call the police and give them this place</strong>, or send someone who is near.<Found places={places} now={now} test={play} /></li>
                : <li>Think where the owner could be. Call the police, or someone who is near.</li>}
              {held ? <li><strong>Only you can see this alarm.</strong> <Keep held={held} called freeze={() => port.freezeHeld(address, helper!)} onFrozen={look} /></li>
                : <li>Only you can see this alarm. Nobody can stop the payment from here: in this wallet it does not have to wait.</li>}
            </ol>
            {list(open)}
          </section>
        )}
        {heard && !nobody && !open.length && held && (held.frozen || waits) && <section class="leaving"><Keep held={held} called={false} freeze={() => port.freezeHeld(address, helper!)} onFrozen={look} /></section>}
        {heard && !nobody && !open.length && used.news.length > 0 && <WasIt {...used} />}
        {heard && !nobody && (
          <>
            {!open.length && !used.news.length && <p>If the owner pays with the alarm PIN or password, it shows here a few seconds later. Try it once together, with a very small payment: with a wrong key this page would stay silent too.</p>}
            <dl class="facts">
              <div><dt>The wallet is on</dt><dd>{play ? "Testnet" : "Stellar’s main network"}</dd></div>
              <div><dt>Checked</dt><dd>Every 10 seconds</dd></div>
              <div><dt>Looks back</dt><dd>Three days</dd></div>
              {account && <div><dt>Used without a PIN</dt><dd>{heard.withoutPin.length || "Not once"}</dd></div>}
            </dl>
            {account && (
              <>
                <label class="tick-line"><input type="checkbox" checked={used.every} onChange={(e) => used.setEvery(e.currentTarget.checked)} /> Tell me too when it is used without a PIN</label>
                <p class="small">This shows when somebody else has the phone or the secret words, or makes the owner pay in the wallet itself. If the owner often does that on a normal day, leave it off.</p>
              </>
            )}
            <Notifications {...alerts} button="Notify me when it calls for help" />
            {past.length > 0 && <section><h2>Older calls</h2>{list(past)}</section>}
            {listed.length > 0 && <section><h2>{used.news.length && !open.length ? "Used without a PIN before" : "Used without a PIN"}</h2><Uses uses={listed} /></section>}
            <p class="small"><a href={heard.explorerUrl} target="_blank" rel="noreferrer">This wallet on the network explorer</a></p>
          </>
        )}
      </main>
      <footer class="honesty">
        <p>{play ? "Stellar testnet. Play money. Unaudited." : "It only reads what everybody can read on Stellar. Unaudited."}</p>
        <p><a href="/">What is this?</a></p>
      </footer>
    </>
  );
}

/** For whoever got the address and the key without a link. */
function KeyForm({ address, beside }: { address: string; /** Another form comes first. */ beside: boolean }) {
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const submit = (event: Event) => {
    event.preventDefault();
    const key = keyFrom(text);
    if (!key) return setWrong(true);
    keepKey(address, key);
    location.reload();
  };
  return (
    <form class="slip" onSubmit={submit} noValidate>
      <label for="alarm-key">The wallet’s alarm key</label>
      <textarea
        id="alarm-key" rows={3} value={text} autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck={false}
        aria-invalid={wrong || undefined} aria-describedby={wrong ? "key-error" : "key-hint"}
        onInput={(e) => { setText(e.currentTarget.value); setWrong(false); }} onKeyDown={(e) => e.key === "Enter" && submit(e)}
      />
      {wrong ? <p id="key-error" class="field-error">An alarm key has 64 characters, or 43.</p> : <p id="key-hint" class="small">Without it nobody can see a call for help. The wallet shows it when its owner sets the alarm PIN or password. It stays on this device.</p>}
      <button type="submit" class={`btn ${beside ? "secondary" : "primary"}`}>Listen to this wallet</button>
    </form>
  );
}
