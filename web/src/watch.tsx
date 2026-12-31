// What a trusted person sees through a watch link. One question, answered at a glance: is money leaving?
import { useEffect, useRef, useState } from "preact/hooks";
import type { GuardPass, Outcome, QueueItem, WatchUpdate, WatchView } from "@rob-this-vault/sdk";
import { Notifications, RENEW_MS, useAlerts } from "./alerts";
import { CodeField } from "./code-field";
import { about, itemLabel, money, moneyFirst, problemText } from "./copy";
import { Found, placesOf } from "./found";
import { chatCode, guardAt, sightText } from "./helper";
import type { Push } from "./push";

export interface WatchPort {
  watchVault: (address: string, onUpdate: (u: WatchUpdate) => void, options?: { alarmSeed?: Uint8Array | null }) => () => void;
  freezeWithCode: (address: string, code: string) => Promise<Outcome>;
  freezeAsHelper: (address: string, seed: Uint8Array) => Promise<Outcome>;
  guardPass: (address: string, seed: Uint8Array) => Promise<GuardPass | null>;
}

/** A sleeping phone stops checking; past this, old news is not shown as the state of things. */
const STALE_MS = 45_000;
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

/** One freeze at a time, and in words what came of it. */
function useFreeze(onFrozen: () => void, refused: string, what = "vault") {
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
    else if (outcome.status === "refused") setNotice({ title: "Not frozen", text: `The ${what} did not accept the freeze. ${refused}` });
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
export function FreezeButton({ send, onFrozen, label = "Freeze the vault", kind = "primary", what = "vault" }: { send: () => Promise<Outcome>; onFrozen: () => void; label?: string; kind?: "primary" | "secondary"; what?: string }) {
  const { busy, freeze, said } = useFreeze(onFrozen, "Look again in a moment.", what);
  return (
    <div class="freezebutton">
      <button type="button" class={`btn ${kind}`} aria-disabled={busy || undefined} onClick={() => void freeze(send)}>{busy ? `Freezing the ${what}…` : label}</button>
      {said}
    </div>
  );
}

/** For whoever has the paper with the code. */
export function FreezeForm({ freeze: send, onFrozen, what = "vault" }: { freeze: (code: string) => Promise<Outcome>; onFrozen: () => void; what?: string }) {
  const [code, setCode] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, freeze, said } = useFreeze(onFrozen, "Check the code against the card.", what);
  const submit = (event: Event) => {
    event.preventDefault();
    if (code.trim()) return void freeze(() => send(code.trim()));
    setMissing(true);
    document.getElementById("panic")?.focus();
  };
  return (
    <form class="slip" onSubmit={submit} noValidate>
      <CodeField value={code} onChange={(v) => { setCode(v); setMissing(false); }} missing={missing} onEnter={submit} />
      {missing && <p id="panic-error" class="field-error">Type the code from the paper card.</p>}
      <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? `Freezing the ${what}…` : `Freeze the ${what}`}</button>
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
export function Watch({ address, port, push = null, helper = null, noVault }: {
  address: string; port: WatchPort; push?: Push | null; helper?: Uint8Array | null; /** Told when there is no vault of ours at that address. */ noVault?: () => void;
}) {
  const valid = /^C[A-Z2-7]{55}$/.test(address);
  const [view, setView] = useState<WatchView | null>(null);
  const [problem, setProblem] = useState<Extract<WatchUpdate, { status: "problem" }> | null>(null);
  const [seen, setSeen] = useState<Seen>(() => readSeen(address));
  const [now, setNow] = useState(Date.now());
  const [round, setRound] = useState(0);
  const [froze, setFroze] = useState(false);
  const alerts = useAlerts({ address, valid, push, sight: helper && sightText(helper) });

  useEffect(() => {
    if (!valid) return;
    return port.watchVault(address, (update) => {
      setNow(Date.now());
      if (update.status === "problem") {
        if (update.reason === "not-a-vault") noVault?.();
        return setProblem(update);
      }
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
      for (const { id, kind, usdCents, executableAtLedger } of update.alerts) {
        const left = executableAtLedger === null ? null : (executableAtLedger - update.view.latestLedger) * update.view.secondsPerLedger * 1000;
        alerts.show(id, kind, usdCents === null ? null : money(usdCents), left);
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

  const notVault = !valid || problem?.reason === "not-a-vault";
  const stale = !!view && (!!problem || now - view.checkedAt > STALE_MS);
  const mode = view ? modeOf(view, seen) : null;
  const alarm = mode === "leaving" || mode === "changing" || mode === "taken" || mode === "hidden" || mode === "forced";
  /** Somebody who trusts a calm page here would never see the hidden alarm. */
  const misfit = !!helper && !!view && !view.helper;
  const headline = misfit && mode === "calm" ? "Your link is out of date." : notVault ? "This link is not a vault." : !view ? (problem ? "Cannot check right now." : "Checking the vault…") : stale && !alarm ? "Cannot check right now." : HEADLINE[mode!];
  const tone = notVault || !view || (misfit && mode === "calm") || (stale && !alarm) ? "unknown" : alarm ? "alarm" : mode === "calm" ? "calm" : "cold";

  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.documentElement.dataset.scene = "watch";
    document.title = `${headline} Watched vault`;
  }, [headline]);

  const minutes = view ? Math.max(0, Math.round((now - view.checkedAt) / 60_000)) : 0;
  const frozenNow = mode === "frozen" || mode === "forced" || mode === "recovering";
  const onFrozen = () => { setFroze(true); setRound((r) => r + 1); };
  const police = view?.places.length ? (
    <li><strong>Call the police and give them this place</strong>, or send someone who is near.<Found places={placesOf(view)} now={view.checkedAt} /></li>
  ) : (
    <li>Think where the owner could be. Call the police, or someone who is near.</li>
  );
  const freezing = helps ? <FreezeButton send={() => port.freezeAsHelper(address, helper)} onFrozen={onFrozen} /> : <FreezeForm freeze={(code) => port.freezeWithCode(address, code)} onFrozen={onFrozen} />;
  return (
    <>
      <main class={`watch is-${tone}`}>
        <p class="eyebrow">{helps ? "You are the helper of someone’s vault. This page cannot move money." : "You are watching someone’s vault. This page cannot move money."}</p>
        <div role="status" aria-live="assertive">
          <h1 tabIndex={-1}>{headline}</h1>
        </div>
        {misfit && <p class="stale" role="alert">The key in your link does not fit this vault any more, so you would not see a hidden alarm. Ask the owner for a new link.</p>}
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
                    <p class="small">No code? Find the owner, but do not call them.</p>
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
            {/* One section for both, so that a map which is open stays open when the vault freezes. */}
            {(mode === "hidden" || mode === "forced") && (
              <section class="leaving">
                <p class="ask">Someone may be forcing the owner to pay{mode === "forced" || view.hidden!.usdCents === null ? "" : ` ${money(view.hidden!.usdCents)}`}.</p>
                <ol class="advice">
                  <li><strong>Do not call or message their phone.</strong> The robber may be holding it. It still looks normal to them.</li>
                  {police}
                  {mode === "forced" ? <li>The money is safe: the vault is frozen and nothing can leave.</li> : (
                    <li>
                      The vault freezes by itself {view.hidden!.freezesAtLedger > view.latestLedger ? <>in <strong>{about(view.hidden!.freezesAtLedger - view.latestLedger, view.secondsPerLedger)}</strong></> : "any moment now"}, before the money can leave.
                      Everyone can see a freeze. Until then, only you can see this alarm.
                    </li>
                  )}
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
            <Notifications {...alerts} button="Notify me when something changes" />
            {push?.bot && <Ring push={push} address={address} helper={helps ? helper : null} ready={asked} key={String(helps)} />}
            <p class="small">
              Checked at {new Date(view.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.{" "}
              <a href={view.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a>
            </p>
          </>
        )}
      </main>
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited. Demo delays are minutes; a real vault waits 24 hours.</p>
        <p><a href="/">What is this?</a></p>
      </footer>
    </>
  );
}
