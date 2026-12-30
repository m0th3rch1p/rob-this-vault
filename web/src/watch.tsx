// What a trusted person sees through a watch link. One question, answered at a glance: is money leaving?
import { useEffect, useRef, useState } from "preact/hooks";
import type { GuardPass, Outcome, QueueItem, WatchUpdate, WatchView } from "@maweng/orbit-sdk";
import { CodeField } from "./code-field";
import { about, itemLabel, money, moneyFirst, problemText } from "./copy";
import { Found } from "./found";
import { chatCode, guardAt, sightText } from "./helper";
import { notice } from "../../sdk/src/notices";
import { canPush, needsHomeScreen, startPush, stopPush, wantsPush, type Push, type Shortfall } from "./push";

export interface WatchPort {
  watchVault: (address: string, onUpdate: (u: WatchUpdate) => void, options?: { alarmSeed?: Uint8Array | null }) => () => void;
  freezeWithCode: (address: string, code: string) => Promise<Outcome>;
  freezeAsHelper: (address: string, seed: Uint8Array) => Promise<Outcome>;
  guardPass: (address: string, seed: Uint8Array) => Promise<GuardPass | null>;
}

/** A sleeping phone stops checking; past this, old news is not shown as the state of things. */
const STALE_MS = 45_000;
/** Renews closed-page alerts while the page is open, and notices when the service stops answering. */
const RENEW_MS = 5 * 60_000;
/** Ledgers, 40 seconds in all: by then the service should have frozen a vault with a hidden alarm. */
const LATE = 8;

type Seen = { sum: number; balance: number; taken: boolean } | null;
type Mode = "leaving" | "taken" | "changing" | "hidden" | "forced" | "frozen" | "recovering" | "calm";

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

export function modeOf(view: WatchView, seen: Seen): Mode {
  if (view.hidden) return "hidden";
  if (view.recovery) return "recovering";
  if (view.forced) return "forced";
  if (view.freeze !== "none") return "frozen";
  if (view.queue.some((item) => item.kind === "transfer")) return "leaving";
  if (seen?.taken) return "taken";
  return view.queue.length ? "changing" : "calm";
}

export const HEADLINE: Record<Mode, string> = {
  calm: "Nothing is leaving.",
  leaving: "Money is leaving.",
  taken: "Money has left the vault.",
  changing: "Someone is changing the rules.",
  hidden: "The alarm PIN was used.",
  forced: "The alarm PIN was used.",
  frozen: "Frozen. Nothing can leave.",
  recovering: "Moving to a new phone.",
};

/**
 * `push` arrives with the page closed; `page` only while it is open. `lost`: they were on, and the browser has taken
 * the permission back, as Chrome does with sites that seem abusive or are not visited for months.
 */
type Alerts = { is: "off" | "lost" | "working" | "push" | "unanswered" | "blocked" | "unsupported" | "home-screen" } | { is: "page"; why: Shortfall };

const OPEN_ONLY = "Keep this page open. It can only warn you while it is open. It is not a push service.";

/** A phone can block every website at once, whatever was answered here, so say where that switch is. */
function WhereToAllow() {
  const android = /Android/.test(navigator.userAgent);
  return (
    <p class="small">
      {android
        ? "On this phone, open Settings, Apps, then your browser, then Notifications, and turn them on. Then come back here."
        : "Allow notifications for this site next to the address bar, and for your browser in the computer’s own settings. Then come back here."}
    </p>
  );
}

type Test = "ready" | "sending" | "sent" | "failed";

function Notifications({ state, pushes, stuck, test, ask, stop, sendTest }: {
  state: Alerts; pushes: boolean; stuck: boolean; test: Test; ask: () => void; stop: () => void; sendTest: () => void;
}) {
  const stopButton = <button type="button" class="btn quiet" onClick={stop}>Stop alerts</button>;
  return (
    <section class="notify">
      {(state.is === "off" || state.is === "lost" || state.is === "working" || state.is === "unanswered") && (
        <>
          {state.is === "lost" && <p role="alert"><strong>This browser has turned your alerts off.</strong> Turn them on again.</p>}
          <button type="button" class="btn secondary" aria-disabled={state.is === "working" || undefined} onClick={ask}>
            {state.is === "working" ? "Turning alerts on…" : "Notify me when something changes"}
          </button>
          <p class="small">{pushes ? "Alerts can reach you even when this page is closed." : OPEN_ONLY}</p>
          {state.is === "unanswered" && (
            <div role="alert">
              <p><strong>Alerts are still off: the browser did not get permission.</strong></p>
              <WhereToAllow />
            </div>
          )}
        </>
      )}
      {state.is === "push" && (
        <>
          <p><strong>Alerts are on, even when this page is closed.</strong></p>
          <p class="small">A first alert was just sent to this device. They last 7 days. Opening this page again renews them.</p>
          {/Android/.test(navigator.userAgent) && (
            <p class="small">If it says “Possible spam”, open it, tap <strong>Show notifications</strong>, then <strong>Always allow</strong>. Otherwise the next one may be hidden.</p>
          )}
          <button type="button" class="btn secondary" aria-disabled={test === "sending" || undefined} onClick={sendTest}>
            {test === "sending" ? "Sending…" : "Send a test alert"}
          </button>
          <div role="status">
            {test === "sent" && <p class="small"><strong>Sent.</strong> It should show in a few seconds. Battery saver can delay it.</p>}
            {test === "failed" && <p class="small"><strong>Not sent.</strong> The alert service did not answer. Try again.</p>}
          </div>
          <details>
            <summary>No alert on your screen?</summary>
            <WhereToAllow />
          </details>
          {stopButton}
        </>
      )}
      {state.is === "page" && (
        <>
          <p><strong>Notifications are on.</strong></p>
          <p class="small">
            {state.why === "unreachable" && "The alert service did not answer. "}
            {state.why === "browser" && "This browser cannot get alerts with the page closed. Another browser or phone may. "}
            {state.why === "full" && "No more closed-page alerts can be added for this vault. "}
            {OPEN_ONLY}
          </p>
          {stopButton}
        </>
      )}
      {state.is === "blocked" && (
        <>
          <p><strong>Notifications are blocked in this browser.</strong> No alert can reach you.</p>
          <WhereToAllow />
        </>
      )}
      {state.is === "unsupported" && <p><strong>This browser cannot send notifications from a web page.</strong> Look at this page now and then.</p>}
      {state.is === "home-screen" && (
        <p><strong>On an iPhone, alerts need this page on your Home Screen.</strong> Tap Share, then Add to Home Screen, and open it from there.</p>
      )}
      {stuck && <p class="small" role="alert">Could not stop the alerts. Check your connection and try again.</p>}
    </section>
  );
}

/** A web notification can wait until a sleeping phone wakes up. An app's message need not. `ready`: the service has been asked to guard the vault. */
function Ring({ push, address, helper, ready }: { push: Push; address: string; helper: Uint8Array | null; ready: boolean }) {
  /** What the bot is started with. A helper's chat needs a code, or it would only get what everybody can get. */
  const [start, setStart] = useState<string | null>(helper ? null : address);
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    if (helper && ready) void chatCode(push, address, helper).then((code) => (code ? setStart(code) : setSilent(true)));
  }, [ready]);
  return (
    <section class="notify">
      <h2>Will you hear it at night?</h2>
      <p class="small">A sleeping phone can hold back an alert from a website. Our Telegram bot sends one every 20 seconds for 10 minutes, until you tap “I’ve seen it”. It is free.</p>
      {silent
        ? <p role="alert"><strong>The alert service did not answer.</strong> Open this page again to connect Telegram.</p>
        : <a class="btn secondary" aria-disabled={!start || undefined} href={start ? `https://t.me/${push.bot}?start=${start}` : undefined} target="_blank" rel="noreferrer">Ring me on Telegram</a>}
    </section>
  );
}

function initialAlerts(pushes: boolean, asked: boolean): Alerts {
  const can = "Notification" in window && !!navigator.serviceWorker;
  if (needsHomeScreen() && (!can || (pushes && !canPush()))) return { is: "home-screen" };
  if (!can) return { is: "unsupported" };
  if (Notification.permission === "denied") return { is: "blocked" };
  return { is: asked && Notification.permission !== "granted" ? "lost" : "off" };
}

/** One freeze at a time, and in words what came of it. */
function useFreeze(onFrozen: () => void, refused: string) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ title: string; text: string } | null>(null);
  const inflight = useRef(false);
  const freeze = async (send: () => Promise<Outcome>) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setNotice(null);
    let outcome: Outcome;
    try {
      outcome = await send();
    } catch (error) {
      outcome = { status: "problem", reason: "unknown", detail: String(error), retryable: true };
    }
    inflight.current = false;
    setBusy(false);
    if (outcome.status === "accepted") onFrozen();
    else if (outcome.status === "refused") setNotice({ title: "Not frozen", text: `The vault did not accept the freeze. ${refused}` });
    else if (outcome.reason === "wrong-code") setNotice({ title: "Not frozen", text: /^[A-Z].{8,200}\.$/.test(outcome.detail) ? outcome.detail : problemText(outcome) });
    else setNotice({ title: "App problem. Not frozen yet.", text: problemText(outcome) });
  };
  const said = notice && (
    <div class="problem" role="alert">
      <h2>{notice.title}</h2>
      <p>{notice.text}</p>
    </div>
  );
  return { busy, freeze, said };
}

/** For a helper: their link holds a key, so there is no code to type. */
export function FreezeButton({ send, onFrozen, label = "Freeze the vault", kind = "primary" }: { send: () => Promise<Outcome>; onFrozen: () => void; label?: string; kind?: "primary" | "secondary" }) {
  const { busy, freeze, said } = useFreeze(onFrozen, "Look again in a moment.");
  return (
    <div class="freezebutton">
      <button type="button" class={`btn ${kind}`} aria-disabled={busy || undefined} onClick={() => void freeze(send)}>{busy ? "Freezing the vault…" : label}</button>
      {said}
    </div>
  );
}

function FreezeForm({ address, port, onFrozen }: { address: string; port: WatchPort; onFrozen: () => void }) {
  const [code, setCode] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, freeze, said } = useFreeze(onFrozen, "Check the code against the card.");
  const submit = (event: Event) => {
    event.preventDefault();
    if (code.trim()) return void freeze(() => port.freezeWithCode(address, code.trim()));
    setMissing(true);
    document.getElementById("panic")?.focus();
  };
  return (
    <form class="slip" onSubmit={submit} noValidate>
      <CodeField value={code} onChange={(v) => { setCode(v); setMissing(false); }} missing={missing} onEnter={submit} />
      {missing && <p id="panic-error" class="field-error">Type the code from the paper card.</p>}
      <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Freezing the vault…" : "Freeze the vault"}</button>
      <p class="small">Freezing only stops money. It cannot move any.</p>
      {said}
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

/** `helper`: the vault's alarm key, from a helper's link. */
export function Watch({ address, port, push = null, helper = null }: { address: string; port: WatchPort; push?: Push | null; helper?: Uint8Array | null }) {
  const valid = /^C[A-Z2-7]{55}$/.test(address);
  const [view, setView] = useState<WatchView | null>(null);
  const [problem, setProblem] = useState<Extract<WatchUpdate, { status: "problem" }> | null>(null);
  const [seen, setSeen] = useState<Seen>(() => readSeen(address));
  const [now, setNow] = useState(Date.now());
  const [round, setRound] = useState(0);
  const [froze, setFroze] = useState(false);
  const [alerts, setAlerts] = useState<Alerts>(() => initialAlerts(!!push, wantsPush(address)));
  const [stuck, setStuck] = useState(false);
  const [test, setTest] = useState<Test>("ready");
  const worker = useRef<ServiceWorkerRegistration | null>(null);
  /** Set while this page shows notifications itself. With push on, the service worker does, once. */
  const shows = useRef(false);
  /** Counts taps on "Stop alerts", so that an answer still on its way cannot turn them back on. */
  const stops = useRef(0);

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
      for (const alert of shows.current ? update.alerts : []) {
        const left = alert.executableAtLedger === null ? null : (alert.executableAtLedger - update.view.latestLedger) * update.view.secondsPerLedger * 1000;
        const [title, body] = notice(alert.kind, alert.usdCents === null ? null : money(alert.usdCents), left);
        void worker.current!.showNotification(title, { body, tag: alert.id, requireInteraction: true, data: { vault: address } });
      }
    }, { alarmSeed: helper });
  }, [address, port, round, valid]);

  // A helper's page also keeps the guard standing. It puts it back when the service has lost it, or when the vault has
  // been opened again: a freeze that was signed before is void then.
  const helps = !!helper && !!view?.helper;
  const frozen = !!view && view.freeze !== "none";
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!helps || !push) return;
    const give = () => void guardAt(push, port.guardPass).give(address, helper).then(() => setAsked(true));
    give();
    const timer = setInterval(give, RENEW_MS);
    return () => clearInterval(timer);
  }, [helps, frozen]);

  // The service freezes the vault in time. If it does not, this page does, as long as it is open.
  const overdue = helps && !!view?.hidden && view.latestLedger >= view.hidden.freezesAtLedger + LATE;
  useEffect(() => {
    if (!overdue) return;
    const freeze = () => void port.freezeAsHelper(address, helper);
    freeze();
    const timer = setInterval(freeze, 30_000);
    return () => clearInterval(timer);
  }, [overdue]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  /** Permission is granted: get the worker, then push if there is any, else notify from the page. */
  const turnOn = async () => {
    const round = stops.current;
    try {
      await navigator.serviceWorker.register("/sw.js");
      const registration = await navigator.serviceWorker.ready;
      const result = push ? await startPush(push, registration, address, false, helper && sightText(helper)) : null;
      if (round !== stops.current) {
        // Stopped while the answer was on its way.
        if (push && result === "on") await stopPush(push, registration, address);
        return;
      }
      worker.current = registration;
      shows.current = result !== "on";
      setAlerts(result === "on" ? { is: "push" } : { is: "page", why: result });
    } catch {
      setAlerts({ is: "unsupported" });
    }
  };

  // Asked for on an earlier visit: renew without a tap.
  useEffect(() => {
    if (valid && push && alerts.is === "off" && wantsPush(address) && Notification.permission === "granted") {
      setAlerts({ is: "working" });
      void turnOn();
    }
  }, []);

  const wanted = !!push && (alerts.is === "push" || (alerts.is === "page" && alerts.why !== null));
  useEffect(() => {
    if (!wanted) return;
    const timer = setInterval(() => void turnOn(), RENEW_MS);
    return () => clearInterval(timer);
  }, [wanted]);

  const ask = async () => {
    if (alerts.is !== "off" && alerts.is !== "lost" && alerts.is !== "unanswered") return;
    setStuck(false);
    try {
      // The first thing after the tap: a browser only asks while it still counts as one.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setAlerts({ is: permission === "denied" ? "blocked" : "unanswered" });
    } catch {
      return setAlerts({ is: "unsupported" });
    }
    setAlerts({ is: "working" });
    await turnOn();
  };

  // Back on the page: the answer may have changed in the phone's settings, or the browser may have taken it back.
  useEffect(() => {
    const on = alerts.is === "push" || alerts.is === "page";
    if (!on && alerts.is !== "blocked") return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      if (!on && Notification.permission !== "denied") setAlerts({ is: "off" });
      if (on && Notification.permission !== "granted") {
        shows.current = false;
        setAlerts({ is: Notification.permission === "denied" ? "blocked" : "lost" });
      }
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [alerts.is]);

  const sendTest = async () => {
    if (test === "sending" || !push || !worker.current) return;
    setTest("sending");
    setTest(await startPush(push, worker.current, address, true, helper && sightText(helper)) === "on" ? "sent" : "failed");
  };

  const stop = async () => {
    stops.current += 1;
    setStuck(false);
    if (push && worker.current && !await stopPush(push, worker.current, address)) return setStuck(true);
    shows.current = false;
    setTest("ready");
    setAlerts({ is: "off" });
  };

  const notVault = !valid || problem?.reason === "not-a-vault";
  const stale = !!view && (!!problem || now - view.checkedAt > STALE_MS);
  const mode = view ? modeOf(view, seen) : null;
  const alarm = mode === "leaving" || mode === "changing" || mode === "taken" || mode === "hidden" || mode === "forced";
  const headline = notVault ? "This link is not a vault." : !view ? (problem ? "Cannot check right now." : "Checking the vault…") : stale && !alarm ? "Cannot check right now." : HEADLINE[mode!];
  const tone = notVault || !view || (stale && !alarm) ? "unknown" : alarm ? "alarm" : mode === "calm" ? "calm" : "cold";

  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.documentElement.dataset.scene = "watch";
    document.title = `${headline} Watched vault`;
  }, [headline]);

  const minutes = view ? Math.max(0, Math.round((now - view.checkedAt) / 60_000)) : 0;
  const frozenNow = mode === "frozen" || mode === "forced" || mode === "recovering";
  const onFrozen = () => { setFroze(true); setRound((r) => r + 1); };
  const police = view?.places.length ? (
    <li><strong>Call the police and give them this place</strong>, or send someone who is near.<Found view={view} /></li>
  ) : (
    <li>Think where the owner could be. Call the police, or someone who is near.</li>
  );
  const freezing = helps ? <FreezeButton send={() => port.freezeAsHelper(address, helper)} onFrozen={onFrozen} /> : <FreezeForm address={address} port={port} onFrozen={onFrozen} />;
  return (
    <>
      <main class={`watch is-${tone}`}>
        <p class="eyebrow">{helps ? "You are the helper of someone’s vault. This page cannot move money." : "You are watching someone’s vault. This page cannot move money."}</p>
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
                {helps ? <p class="ask">Is this the owner? If you are not sure, freeze the vault.</p> : (
                  <>
                    <p class="ask">Is this you? If it is not, enter the panic code.</p>
                    <p class="small">No code? Call the owner now.</p>
                  </>
                )}
              </section>
            )}
            {mode === "taken" && (
              <section class="leaving">
                <p class="ask">{money(seen!.sum)} was taken when the delay ran out.</p>
                <p>If this was not you, freeze what is left.</p>
              </section>
            )}
            {mode === "hidden" && (
              <section class="leaving">
                <p class="ask">Someone may be forcing the owner to pay{view.hidden!.usdCents === null ? "" : ` ${money(view.hidden!.usdCents)}`}.</p>
                <ol class="advice">
                  <li><strong>Do not call or message their phone.</strong> The robber may be holding it. It still looks normal to them.</li>
                  {police}
                  <li>
                    The vault freezes by itself {view.hidden!.freezesAtLedger > view.latestLedger ? <>in <strong>{about(view.hidden!.freezesAtLedger - view.latestLedger, view.secondsPerLedger)}</strong></> : "any moment now"}, before the money can leave.
                    Everyone can see a freeze. Until then, only you can see this alarm.
                  </li>
                </ol>
              </section>
            )}
            {mode === "forced" && (
              <section class="leaving">
                <p class="ask">Someone may be forcing the owner to pay.</p>
                <ol class="advice">
                  <li><strong>Do not call or message their phone.</strong> The robber may be holding it. It still looks normal to them.</li>
                  {police}
                  <li>The money is safe: the vault is frozen and nothing can leave.</li>
                </ol>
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
              (alarm || mode === "recovering" ? freezing : (
                <details class="anyway">
                  <summary>Freeze it anyway</summary>
                  {freezing}
                </details>
              ))}
            <dl class="facts">
              <div><dt>In the vault</dt><dd>{money(view.balanceCents)}</dd></div>
              <div><dt>Can leave without waiting</dt><dd>{frozenNow ? "Nothing" : `Up to ${money(view.capCents)} a day`}</dd></div>
            </dl>
            <Notifications state={alerts} test={test} sendTest={() => void sendTest()} pushes={!!push && canPush()} stuck={stuck} ask={() => void ask()} stop={() => void stop()} />
            {push?.bot && <Ring push={push} address={address} helper={helps ? helper : null} ready={asked} key={String(helps)} />}
            {helper && !helps && <p class="small" role="alert">The key in your link does not fit this vault any more. Ask the owner for a new link, or you will not see a hidden alarm.</p>}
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
