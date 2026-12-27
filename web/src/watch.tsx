// What a trusted person sees through a watch link. One question, answered at a glance: is money leaving?
import { useEffect, useRef, useState } from "preact/hooks";
import type { Outcome, QueueItem, WatchAlert, WatchUpdate, WatchView } from "@maweng/orbit-sdk";
import { CodeField } from "./code-field";
import { about, itemLabel, money, moneyFirst, problemText } from "./copy";

export interface WatchPort {
  watchVault: (address: string, onUpdate: (u: WatchUpdate) => void) => () => void;
  freezeWithCode: (address: string, code: string) => Promise<Outcome>;
}

/** A sleeping phone stops checking; past this, old news is not shown as the state of things. */
const STALE_MS = 45_000;

type Seen = { sum: number; balance: number; taken: boolean } | null;
type Mode = "leaving" | "taken" | "changing" | "frozen" | "recovering" | "calm";

const seenKey = (address: string) => `orbit-watch:${address}`;
function readSeen(address: string): Seen {
  try {
    return JSON.parse(sessionStorage.getItem(seenKey(address)) ?? "null");
  } catch {
    return null;
  }
}

/** What this page has watched happen: a queued payment that left the queue and took the money with it. */
function follow(seen: Seen, view: WatchView): Seen {
  const sum = view.queue.reduce((total, item) => total + (item.kind === "transfer" ? (item.usdCents ?? 0) : 0), 0);
  if (sum > 0) return { sum, balance: view.balanceCents, taken: false };
  if (!seen) return null;
  if (seen.taken) return seen;
  return view.freeze === "none" && view.balanceCents <= seen.balance - seen.sum ? { ...seen, taken: true } : null;
}

function modeOf(view: WatchView, seen: Seen): Mode {
  if (view.recovery) return "recovering";
  if (view.freeze !== "none") return "frozen";
  if (view.queue.some((item) => item.kind === "transfer")) return "leaving";
  if (seen?.taken) return "taken";
  return view.queue.length ? "changing" : "calm";
}

const HEADLINE: Record<Mode, string> = {
  calm: "Nothing is leaving.",
  leaving: "Money is leaving.",
  taken: "Money has left the vault.",
  changing: "Someone is changing the rules.",
  frozen: "Frozen. Nothing can leave.",
  recovering: "Moving to a new phone.",
};

const NOTICE: Record<WatchAlert["kind"], string> = {
  "transfer-queued": "Money is leaving the vault",
  "change-queued": "Someone is changing the vault’s rules",
  frozen: "The vault is frozen",
  "recovery-started": "The vault is moving to a new phone",
};

type Alerts = "off" | "on" | "blocked" | "unsupported";

function Notifications({ state, ask }: { state: Alerts; ask: () => void }) {
  return (
    <section class="notify">
      {state === "off" && <button type="button" class="btn secondary" onClick={ask}>Notify me when something changes</button>}
      {state === "on" && <p><strong>Notifications are on.</strong></p>}
      {state === "blocked" && <p><strong>Notifications are blocked in this browser.</strong> Look at this page now and then.</p>}
      {state === "unsupported" && <p><strong>This browser cannot send notifications from a web page.</strong> Look at this page now and then.</p>}
      <p class="small">Keep this page open. It can only warn you while it is open. It is not a push service.</p>
    </section>
  );
}

function FreezeForm({ address, port, onFrozen }: { address: string; port: WatchPort; onFrozen: () => void }) {
  const [code, setCode] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ title: string; text: string } | null>(null);
  const inflight = useRef(false);
  const submit = async (event: Event) => {
    event.preventDefault();
    if (inflight.current) return;
    if (!code.trim()) {
      setMissing(true);
      document.getElementById("panic")?.focus();
      return;
    }
    inflight.current = true;
    setBusy(true);
    setNotice(null);
    let outcome: Outcome;
    try {
      outcome = await port.freezeWithCode(address, code.trim());
    } catch (error) {
      outcome = { status: "problem", reason: "unknown", detail: String(error), retryable: true };
    }
    inflight.current = false;
    setBusy(false);
    if (outcome.status === "accepted") onFrozen();
    else if (outcome.status === "refused") setNotice({ title: "Not frozen", text: "The vault did not accept the freeze. Check the code against the card." });
    else if (outcome.reason === "wrong-code") setNotice({ title: "Not frozen", text: /^[A-Z].{8,200}\.$/.test(outcome.detail) ? outcome.detail : problemText(outcome) });
    else setNotice({ title: "App problem. Not frozen yet.", text: problemText(outcome) });
  };
  return (
    <form class="slip" onSubmit={submit} noValidate>
      <CodeField value={code} onChange={(v) => { setCode(v); setMissing(false); }} missing={missing} onEnter={submit} />
      {missing && <p id="panic-error" class="field-error">Type the code from the paper card.</p>}
      <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Freezing the vault…" : "Freeze the vault"}</button>
      <p class="small">Freezing only stops money. It cannot move any.</p>
      {notice && (
        <div class="problem" role="alert">
          <h2>{notice.title}</h2>
          <p>{notice.text}</p>
        </div>
      )}
    </form>
  );
}

function Waiting({ item, view }: { item: QueueItem; view: WatchView }) {
  const left = item.executableAtLedger - view.latestLedger;
  return (
    <li class={item.kind}>
      <span class="what">{item.kind === "transfer" && item.usdCents !== null ? <strong class="sum">{money(item.usdCents)}</strong> : <strong>{itemLabel(item.label)}</strong>}</span>
      <span class="when">{left > 0 ? `in ${about(left, view.secondsPerLedger)}` : "can happen right now"}</span>
    </li>
  );
}

export function Watch({ address, port }: { address: string; port: WatchPort }) {
  const valid = /^C[A-Z2-7]{55}$/.test(address);
  const [view, setView] = useState<WatchView | null>(null);
  const [problem, setProblem] = useState<Extract<WatchUpdate, { status: "problem" }> | null>(null);
  const [seen, setSeen] = useState<Seen>(() => readSeen(address));
  const [now, setNow] = useState(Date.now());
  const [round, setRound] = useState(0);
  const [froze, setFroze] = useState(false);
  const [alerts, setAlerts] = useState<Alerts>(() => (!("Notification" in window) || !navigator.serviceWorker ? "unsupported" : Notification.permission === "denied" ? "blocked" : "off"));
  const worker = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (!valid) return;
    return port.watchVault(address, (update) => {
      setNow(Date.now());
      if (update.status === "problem") return setProblem(update);
      setProblem(null);
      setView(update.view);
      setSeen((old) => {
        const next = follow(old, update.view);
        try {
          sessionStorage.setItem(seenKey(address), JSON.stringify(next));
        } catch {
          /* private mode: only a reload forgets */
        }
        return next;
      });
      // A service worker is how phones show notifications; it exists only after the reader opted in.
      for (const alert of worker.current ? update.alerts : []) {
        void worker.current!.showNotification(NOTICE[alert.kind], { body: itemLabel(alert.label), tag: alert.id, requireInteraction: true });
      }
    });
  }, [address, port, round, valid]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const ask = async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setAlerts(permission === "denied" ? "blocked" : "off");
      await navigator.serviceWorker.register("/sw.js");
      worker.current = await navigator.serviceWorker.ready;
      setAlerts("on");
    } catch {
      setAlerts("unsupported");
    }
  };

  const notVault = !valid || problem?.reason === "not-a-vault";
  const stale = !!view && (!!problem || now - view.checkedAt > STALE_MS);
  const mode = view ? modeOf(view, seen) : null;
  const alarm = mode === "leaving" || mode === "changing" || mode === "taken";
  const headline = notVault ? "This link is not a vault." : !view ? (problem ? "Cannot check right now." : "Checking the vault…") : stale && !alarm ? "Cannot check right now." : HEADLINE[mode!];
  const tone = notVault || !view || (stale && !alarm) ? "unknown" : alarm ? "alarm" : mode === "calm" ? "calm" : "cold";

  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.documentElement.dataset.scene = "watch";
    document.title = `${headline} Watched vault`;
  }, [headline]);

  const minutes = view ? Math.max(0, Math.round((now - view.checkedAt) / 60_000)) : 0;
  const frozenNow = mode === "frozen" || mode === "recovering";
  return (
    <>
      <main class={`watch is-${tone}`}>
        <p class="eyebrow">You are watching someone’s vault. This page cannot move money.</p>
        <div role="status" aria-live="assertive">
          <h1 tabIndex={-1}>{headline}</h1>
        </div>
        {notVault && <p class="lede">Ask the person who sent it to copy the link again.</p>}
        {!notVault && !view && problem && <p class="lede">{problem.reason === "offline" ? "You are offline." : "The test network did not answer."} This page keeps trying.</p>}
        {stale && (
          <p class="stale">
            Not checked for {minutes < 1 ? "a moment" : `${minutes} min`}. What is below may be old. This page keeps trying.
          </p>
        )}
        {view && !notVault && (
          <>
            {(mode === "leaving" || mode === "changing") && (
              <section class="leaving" aria-label="Waiting to happen">
                <ul>
                  {moneyFirst(view.queue).map((item) => <Waiting key={item.id} item={item} view={view} />)}
                </ul>
                <p class="ask">Is this you? If it is not, enter the panic code.</p>
                <p class="small">No code? Call the owner now.</p>
              </section>
            )}
            {mode === "taken" && (
              <section class="leaving">
                <p class="ask">{money(seen!.sum)} was taken when the delay ran out.</p>
                <p>If this was not you, freeze what is left.</p>
              </section>
            )}
            {mode === "frozen" && <p class="lede">{froze ? "You froze it. " : ""}Anything that was waiting has been thrown away. The owner can now move the vault to a new phone.</p>}
            {mode === "recovering" && (
              <p class="lede">
                A new phone takes over {view.recovery!.executableAtLedger > view.latestLedger ? `in ${about(view.recovery!.executableAtLedger - view.latestLedger, view.secondsPerLedger)}` : "as soon as someone finishes it"}.
                {view.freeze === "panic" ? " Nothing can leave meanwhile." : " If the owner did not start this, enter the panic code."}
              </p>
            )}
            {view.freeze !== "panic" &&
              (alarm || mode === "recovering" ? (
                <FreezeForm address={address} port={port} onFrozen={() => { setFroze(true); setRound((r) => r + 1); }} />
              ) : (
                <details class="anyway">
                  <summary>Freeze it anyway</summary>
                  <FreezeForm address={address} port={port} onFrozen={() => { setFroze(true); setRound((r) => r + 1); }} />
                </details>
              ))}
            <dl class="facts">
              <div><dt>In the vault</dt><dd>{money(view.balanceCents)}</dd></div>
              <div><dt>Can leave without waiting</dt><dd>{frozenNow ? "Nothing" : `Up to ${money(view.capCents)} a day`}</dd></div>
            </dl>
            <Notifications state={alerts} ask={() => void ask()} />
            <p class="small">
              Checked at {new Date(view.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.{" "}
              <a href={view.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a>
            </p>
          </>
        )}
      </main>
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited. Demo delays are minutes; a real vault waits 24 hours.</p>
        <p><a href="/">What is this? Try robbing a vault.</a></p>
      </footer>
    </>
  );
}
