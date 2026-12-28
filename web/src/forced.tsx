// "They make you pay": the owner at the phone, a robber looking over their shoulder, and a sister somewhere else.
// Two rules keep this page honest. The phone's screen is given receipts, which cannot say which PIN was typed.
// The sister's screen is given what the public network says about the vault, and nothing from this page.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { pinTrouble, type EngineState, type ForcedPhone, type OwnerKind, type PayAnswer, type PhoneView, type WatchUpdate, type WatchView } from "@maweng/orbit-sdk";
import { about, money, problemText } from "./copy";
import { Button, H1 } from "./parts";
import { SetupSteps } from "./scenes";
import { HEADLINE, modeOf } from "./watch";
import { watchLink } from "./watch-link";

export type WatchPort = (address: string, onUpdate: (u: WatchUpdate) => void, options?: { intervalMs?: number }) => () => void;
const LOOK_MS = 4_000;
const ALL = 8500;
const LITTLE = 1000;

/** Two PINs that pass the same rules as chosen ones. */
function pickTwo(): [string, string] {
  for (;;) {
    const [a, b] = Array.from(crypto.getRandomValues(new Uint16Array(2)), (n) => String(n % 10_000).padStart(4, "0")) as [string, string];
    if (!pinTrouble(a, b)) return [a, b];
  }
}

// ---- the phone -------------------------------------------------------------------

type Screen =
  | { is: "home" }
  | { is: "pin"; cents: number; wrong: boolean }
  | { is: "sending"; cents: number }
  | { is: "sent"; id: string }
  | { is: "problem"; text: string; cents: number };

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

function PinPad({ cents, wrong, onDone, onBack }: { cents: number; wrong: boolean; onDone: (pin: string) => void; onBack: () => void }) {
  const [typed, setTyped] = useState("");
  /** What has been typed so far, at once: two quick keys can come before the screen is drawn again. */
  const now = useRef("");
  const set = (text: string) => { now.current = text; setTyped(text); };
  const pad = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => pad.current?.focus({ preventScroll: true }), []);
  const add = (digit: string) => {
    if (now.current.length >= 4) return;
    set(`${now.current}${digit}`);
    if (now.current.length === 4) onDone(now.current);
  };
  return (
    <div class="pinpad" ref={pad} tabIndex={-1} role="group" aria-label="PIN pad"
      onKeyDown={(e) => {
        if (/^\d$/.test(e.key)) add(e.key);
        else if (e.key === "Backspace") set(now.current.slice(0, -1));
        else if (e.key === "Escape") onBack();
        else return;
        e.preventDefault();
      }}>
      <p class="pay-sum">Send {money(cents)}</p>
      <p class="pay-note" role="status">{wrong && !typed ? "Wrong PIN. Try again." : "Enter your PIN"}</p>
      <p class="dots" aria-label={`${typed.length} of 4 digits`}>{[0, 1, 2, 3].map((i) => <span key={i} class={i < typed.length ? "on" : ""} />)}</p>
      <div class="keys">
        {KEYS.map((k) => <button key={k} type="button" onClick={() => add(k)}>{k}</button>)}
        <button type="button" class="word" onClick={onBack}>Back</button>
        <button type="button" onClick={() => add("0")}>0</button>
        <button type="button" class="word" onClick={() => set(now.current.slice(0, -1))}>Delete</button>
      </div>
    </div>
  );
}

/** Everything the robber can see. It never learns which PIN was typed, so it cannot show it. */
function PayPhone({ view, pay }: { view: PhoneView; pay: (cents: number, pin: string) => Promise<PayAnswer> }) {
  const [screen, setScreen] = useState<Screen>({ is: "home" });
  const left = (at: number) => about(Math.max(0, at - view.latestLedger), view.secondsPerLedger);
  const send = async (cents: number, pin: string) => {
    setScreen({ is: "sending", cents });
    const answer = await pay(cents, pin);
    if (answer.status === "done") setScreen({ is: "sent", id: answer.receipt.id });
    else if (answer.status === "wrong-pin") setScreen({ is: "pin", cents, wrong: true });
    else setScreen({ is: "problem", cents, text: problemText(answer) });
  };
  const sent = screen.is === "sent" ? view.receipts.find((r) => r.id === screen.id) : undefined;
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (screen.is === "sent" || screen.is === "problem") last.current?.focus({ preventScroll: true });
  }, [screen.is]);
  return (
    <section class="device phone payphone" aria-label="Your phone">
      <p class="device-top">Your phone, with the robber watching</p>
      {screen.is === "pin" ? (
        <PinPad key={String(screen.wrong)} cents={screen.cents} wrong={screen.wrong} onDone={(pin) => void send(screen.cents, pin)} onBack={() => setScreen({ is: "home" })} />
      ) : screen.is === "sending" ? (
        <div class="pay-one" role="status">
          <p class="pay-sum">{money(screen.cents)}</p>
          <p class="pay-note">Sending…</p>
        </div>
      ) : sent ? (
        <div class="pay-one" ref={last} tabIndex={-1}>
          <p class="pay-sum">{money(sent.cents)}</p>
          <p class="pay-state">{sent.kind === "paid" ? "Paid" : "Waiting"}</p>
          <p class="pay-note">{sent.kind === "paid" ? "It has left your savings." : `More than today’s limit. It leaves in ${left(sent.readyAtLedger!)}.`}</p>
          <Button kind="secondary" onClick={() => setScreen({ is: "home" })}>Done</Button>
        </div>
      ) : screen.is === "problem" ? (
        <div class="pay-one" ref={last} tabIndex={-1}>
          <p class="pay-sum">{money(screen.cents)}</p>
          <p class="pay-note">Not sent. {screen.text}</p>
          <Button kind="secondary" onClick={() => setScreen({ is: "home" })}>Back</Button>
        </div>
      ) : (
        <>
          <div class="pay-home">
            <p class="pay-note">Savings</p>
            <p class="pay-sum">{money(view.balanceCents)}</p>
          </div>
          <div class="choices">
            {[ALL, LITTLE].map((cents) => (
              <button key={cents} type="button" class="choice" onClick={() => setScreen({ is: "pin", cents, wrong: false })}>
                <span class="choice-label">Send {money(cents)}</span>
                <span class="choice-hint">To a new address</span>
              </button>
            ))}
          </div>
          {view.receipts.length > 0 && (
            <ul class="pay-list" aria-label="Payments">
              {view.receipts.map((r) => (
                <li key={r.id}><span>{money(r.cents)}</span> <span>{r.kind === "paid" ? "Paid" : `Leaves in ${left(r.readyAtLedger!)}`}</span></li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ---- somewhere else ----------------------------------------------------------------

/** The same words as on the real watch page, from the same reading of the network. */
function Sister({ address, view }: { address: string; view: WatchView | null }) {
  const mode = view && modeOf(view, null);
  return (
    <section class={`slip sisterphone ${mode === "forced" ? "is-forced" : ""}`} aria-labelledby="sister">
      <p class="small">Your sister’s phone, somewhere else</p>
      <h2 id="sister" role="status">{mode ? HEADLINE[mode] : "Checking the vault…"}</h2>
      {mode === "calm" && <p>{money(view!.balanceCents)} in the vault.</p>}
      {mode === "leaving" && <p>{money(view!.queue.reduce((sum, item) => sum + (item.usdCents ?? 0), 0))} is waiting to leave. She can stop it with the panic code.</p>}
      {mode === "forced" && <p>Someone may be forcing you to pay. She is told to get help, and not to call your phone. {money(view!.balanceCents)} is safe.</p>}
      {mode === "frozen" && <p>{money(view!.balanceCents)} is safe.</p>}
      <p class="small"><a href={watchLink(address)} target="_blank" rel="noreferrer">Open her page</a>. It reads the public network. This phone sent her nothing.</p>
    </section>
  );
}

// ---- the page ------------------------------------------------------------------------

function Pins({ ready, browserOnly, busy, notice, onStart }: {
  ready: boolean; browserOnly: boolean; busy: boolean; notice: string | null; onStart: (kind: OwnerKind, pin: string, alarm: string) => void;
}) {
  const [pin, setPin] = useState("");
  const [alarm, setAlarm] = useState("");
  const [trouble, setTrouble] = useState<string | null>(null);
  const start = (kind: OwnerKind) => {
    if (busy || !ready) return;
    const wrong = pinTrouble(pin, alarm);
    setTrouble(wrong);
    if (wrong) return document.getElementById(/^\d{4}$/.test(pin) ? "alarm-pin" : "pin")?.focus();
    onStart(kind, pin, alarm);
  };
  const field = (id: string, label: string, hint: string, value: string, set: (v: string) => void) => (
    <div class="pinfield">
      <label for={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" autocomplete="off" maxLength={4} value={value} aria-describedby={`${id}-hint`} aria-invalid={!!trouble || undefined}
        onInput={(e) => { set(e.currentTarget.value.replace(/\D/g, "")); setTrouble(null); }} />
      <p id={`${id}-hint`} class="small">{hint}</p>
    </div>
  );
  return (
    <main class="watch forced">
      <p class="eyebrow">A robber stands next to you. Your phone is in your hand.</p>
      <H1>They make you pay.</H1>
      <p class="lede">Most of your money waits before it leaves, so they cannot take it now. But you may need help. So your phone has two PINs.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); start(browserOnly ? "browser-key" : "passkey"); }}>
        <div class="pinfields">
          {field("pin", "Your PIN", "For every normal day.", pin, setPin)}
          {field("alarm-pin", "Your alarm PIN", "Looks the same on screen. Freezes the vault and calls for help.", alarm, setAlarm)}
        </div>
        <div role="alert">{trouble && <p class="field-error">{trouble}</p>}</div>
        <Button kind="quiet" onClick={() => { const [a, b] = pickTwo(); setPin(a); setAlarm(b); setTrouble(null); }}>Pick two for me</Button>
        <button type="submit" class="btn primary" aria-disabled={busy || !ready || undefined}>{busy ? "Starting…" : browserOnly ? "Create the vault with a browser key" : "Create the vault with a passkey"}</button>
        {!browserOnly && <Button kind="quiet" onClick={() => start("browser-key")}>No passkey? Use a browser key</Button>}
      </form>
      {notice && <div class="problem"><p>{notice}</p></div>}
      <p class="small">Test money only. Do not use a PIN you use elsewhere.</p>
    </main>
  );
}

function Limits() {
  return (
    <section class="how">
      <h2>What if they want something now?</h2>
      <p>A small payment really arrives with either PIN, so they have something to walk away with. After the alarm PIN it comes from $15 of pocket money kept apart, because the vault is already frozen.</p>
      <h2>What if they know about alarm PINs?</h2>
      <p>Then they can ask for both, and still cannot tell which is which. And the real one gets them $15 today, not your savings. The alarm PIN is there to bring help, not to save the money.</p>
      <h2>What it cannot promise</h2>
      <p>Nobody has shown that alarm PINs make robberies safer. Do first what keeps you unhurt. If they stay until the wait is over, they will see that the money did not come.</p>
    </section>
  );
}

export function ForcedPage({ phone, watchVault }: { phone: ForcedPhone; watchVault: WatchPort }) {
  const [state, setState] = useState<EngineState>(() => phone.engine.getState());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [passkeys, setPasskeys] = useState<boolean | null>(null);
  /** Shown beside the phone so that nobody has to remember them. Not kept anywhere. */
  const [pins, setPins] = useState<{ pin: string; alarm: string } | null>(null);
  const [view, setView] = useState<WatchView | null>(null);
  const [tried, setTried] = useState({ plain: false, alarm: false });
  const [opening, setOpening] = useState(false);
  const kind = useRef<OwnerKind>("passkey");

  useEffect(() => phone.engine.subscribe(setState), [phone]);
  useEffect(() => void phone.engine.passkeysAvailable().then(setPasskeys), [phone]);
  const vault = state.phase === "ready" ? state.vault : null;
  const address = vault?.address;
  useEffect(() => {
    if (!address) return;
    return watchVault(address, (u) => {
      if (u.status !== "ok") return;
      setView(u.view);
      setTried((old) => ({ plain: old.plain || u.view.queue.length > 0, alarm: old.alarm || u.view.forced }));
    }, { intervalMs: LOOK_MS });
  }, [address, watchVault]);

  const stage = vault && phone.hasPins() ? "robbery" : state.phase === "creating" && (busy || phone.hasPins()) ? "creating" : "pins";
  useEffect(() => {
    document.documentElement.dataset.time = stage === "robbery" ? "night" : "day";
    document.title = "They make you pay. Rob This Vault";
    if (stage !== "pins") {
      scrollTo(0, 0);
      document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
  }, [stage]);

  const create = async (how: OwnerKind, chosen?: { pin: string; alarm: string }) => {
    if (busy) return;
    kind.current = how;
    setBusy(true);
    setNotice(null);
    if (chosen) setPins(chosen);
    const out = await phone.create(how, chosen);
    setBusy(false);
    if (out.status === "problem") setNotice(problemText(out));
    else if (out.status === "refused") setNotice("The network rejected this setup step.");
  };
  const open = async () => {
    if (opening) return;
    setOpening(true);
    setNotice(null);
    const out = await phone.release();
    setOpening(false);
    if (out.status === "accepted") setTried({ plain: false, alarm: false });
    else setNotice(out.status === "problem" ? problemText(out) : "The vault did not open. Try again.");
  };
  const startOver = async () => {
    await phone.reset();
    setView(null);
    setTried({ plain: false, alarm: false });
    setPins(null);
    setNotice(null);
  };

  const forced = !!view?.forced;
  const [title, text] = forced
    ? tried.plain
      ? ["They saw the same screen twice.", "Your sister did not. The vault is frozen, and she knows that you may need help."]
      : ["They saw a normal payment.", "Your sister saw an alarm. The vault is frozen, and she knows that you may need help."]
    : tried.plain
      ? ["“Do it again.”", "Your real PIN made a real payment, and it has to wait. Now send it again with your alarm PIN, and watch both phones."]
      : ["“Send me everything.”", "They are watching your screen. Send the $85 with your real PIN first. Then do it again with the alarm PIN."];

  return (
    <>
      {stage === "pins" && (
        <Pins ready={passkeys !== null} browserOnly={passkeys === false} busy={busy} notice={notice} onStart={(how, pin, alarm) => void create(how, { pin, alarm })} />
      )}
      {stage === "creating" && (
        <main class="watch forced">
          <H1>Making your vault</H1>
          <p class="lede">It is real, on the Stellar test network, so it takes a moment.</p>
          <SetupSteps setup={state.setup} />
          {notice && <div class="problem"><p>{notice}</p></div>}
          {!busy && <Button onClick={() => void create(kind.current)}>Resume setup</Button>}
          <Limits />
        </main>
      )}
      {stage === "robbery" && (
        <main class="forced">
          <div class="stage">
            <div class="head">
              <H1>{title}</H1>
              <p class="lede">{text}</p>
            </div>
            <div class="desk-top">
              <section class="mypins" aria-label="Only you know this">
                <h2>Only you know this</h2>
                {pins
                  ? <dl><div><dt>Your PIN</dt><dd>{pins.pin}</dd></div><div><dt>Your alarm PIN</dt><dd>{pins.alarm}</dd></div></dl>
                  : <p>You chose two PINs before this page was loaded again. The phone keeps them sealed and cannot show them.</p>}
              </section>
            </div>
            <PayPhone view={phone.phone()!} pay={phone.pay} />
            <div class="desk">
              <Sister address={address!} view={view} />
              {forced && (
                <section class="safe">
                  <h2>Are you safe now?</h2>
                  <p>Your phone and your recovery card together open the vault. The phone alone cannot.</p>
                  <Button kind="secondary" disabled={opening} onClick={() => void open()}>{opening ? "Opening…" : "Open the vault again"}</Button>
                </section>
              )}
              {notice && <div class="problem"><p>{notice}</p></div>}
              <Limits />
            </div>
          </div>
        </main>
      )}
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited. Payments over the limit wait 10 minutes here and 24 hours in a real vault.</p>
        <p><a href="/">Now be the thief: try robbing a vault.</a></p>
        {state.phase !== "empty" && !busy && <p><Button kind="quiet" onClick={() => void startOver()}>Start over with new PINs</Button></p>}
      </footer>
    </>
  );
}
