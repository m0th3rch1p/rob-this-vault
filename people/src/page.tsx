// The robber test as a link. Anyone watches two recorded payments on their own phone and says which one called for help.
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { randomPins } from "../../sdk/src/alarm-pin";
import type { PhoneView, Receipt } from "../../sdk/src/forced";
import { Button, H1 } from "../../web/src/parts";
import { PayPhone } from "../../web/src/payphone";
import "../../web/src/styles.css";
import type { Would } from "./box";
import "./page.css";
import { ROUNDS, draw, type Round } from "./rounds";

const SUM = 8500;
const NAMES = ["first", "second"] as const;
const PLAYED = "spot.played";
/** Ours: `?try` is answered into another box and can be played again and again. */
const TRY = new URLSearchParams(location.search).has("try");
/** For tests: the same steps, this many times faster. */
const SPEED = TRY ? Math.max(1, Number(new URLSearchParams(location.search).get("try")) || 1) : 1;

const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
const below = (n: number): number => crypto.getRandomValues(new Uint32Array(1))[0]! % n;
const played = (): boolean => { try { return !TRY && localStorage.getItem(PLAYED) !== null; } catch { return false; } };
const remember = (): void => { try { localStorage.setItem(PLAYED, "1"); } catch { /* A private window asks again. */ } };

async function send<T>(path: string, body: unknown): Promise<T | null> {
  try {
    const r = await fetch(`/api/${path}${TRY ? "?try" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return r.ok ? await r.json() as T : null;
  } catch {
    return null;
  }
}

/**
 * The app's own phone screen, with the same taps in the same rhythm each time. Only the seconds after the PIN
 * differ: they are those of the real payment. It is not told which kind of payment it plays.
 */
function Replay({ seconds, pin, onEnd }: { seconds: number; pin: string; onEnd: () => void }) {
  const phone = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<PhoneView>({ balanceCents: 10_000, receipts: [], latestLedger: 0, secondsPerLedger: 5 });
  const [now, setNow] = useState("The owner opens the app.");
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms / SPEED));
  const pay = async (cents: number) => {
    setNow("The phone is sending.");
    await wait(seconds * 1000);
    const receipt: Receipt = { id: "1", at: 0, cents, kind: "waits", readyAtLedger: 120 };
    setView((v) => ({ ...v, receipts: [receipt] }));
    setNow("The phone says: waiting.");
    setTimeout(onEnd, 1500 / SPEED);
    return { status: "done" as const, receipt };
  };
  useEffect(() => {
    let gone = false;
    const press = async (find: (b: HTMLButtonElement) => boolean, after: number) => {
      await wait(after);
      const button = [...phone.current?.querySelectorAll("button") ?? []].find(find);
      if (gone || !button) return;
      button.classList.add("pressed");
      button.click();
      setTimeout(() => button.classList.remove("pressed"), 200);
    };
    void (async () => {
      await press((b) => b.classList.contains("choice"), 1500);
      setNow("The owner types a PIN.");
      await wait(600);
      for (const digit of pin) await press((b) => b.textContent === digit, 550);
    })();
    return () => { gone = true; };
  }, []);
  return (
    <>
      <div ref={phone} class="watched" inert><PayPhone view={view} pay={pay} sums={[SUM]} title="My phone. You are watching." /></div>
      <p class="sr" role="status">{now}</p>
    </>
  );
}

function Start({ onStart }: { onStart: () => void }) {
  return (
    <main class="watch forced">
      <p class="eyebrow">A one-minute test. Nothing to install.</p>
      <H1>Can you spot the call for help?</H1>
      <p class="lede">My savings app makes every big payment wait before it leaves. And it has two PINs. The normal PIN just pays. The alarm PIN looks the same, but it calls my family, and the money never leaves.</p>
      <p class="lede"><strong>You are the robber.</strong> You make me pay $85, twice. One of the two times, I call for help.</p>
      <Button onClick={onStart}>Watch me pay</Button>
      {played() && <p class="small" role="status">You have played before, so this time is only for fun and is not counted.</p>}
      <p class="small">You see the app’s own screen. How long each payment takes comes from a real one on the Stellar test network. It is play money.</p>
    </main>
  );
}

function Opinion({ id, onDone }: { id: string; onDone: () => void }) {
  const [happened, setHappened] = useState<boolean | null>(null);
  const [would, setWould] = useState<Would | null>(null);
  const [words, setWords] = useState("");
  const [name, setName] = useState("");
  const [state, setState] = useState<"open" | "sending" | "failed" | "missing">("open");
  const ask = async (mayPublish: boolean) => {
    if (state === "sending") return;
    if (happened === null || would === null) return setState("missing");
    setState("sending");
    const ok = await send("say", { id, happened, would, ...(mayPublish ? { words, name, mayPublish } : {}) });
    if (ok) onDone();
    else setState("failed");
  };
  const pick = <T,>(name: string, legend: string, options: Array<[T, string]>, value: T | null, set: (v: T) => void) => (
    <fieldset class="ask">
      <legend>{legend}</legend>
      <div>
        {options.map(([v, label]) => (
          <label key={label}><input type="radio" name={name} checked={value === v} onChange={() => { set(v); setState("open"); }} /> <span>{label}</span></label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <form noValidate onSubmit={(e) => e.preventDefault()}>
      {pick("happened", "Has a thief ever taken your phone, or made you pay?", [[true, "Yes"], [false, "No"]], happened, setHappened)}
      {pick("would", "Would you set this up on your own phone?", [["yes", "Yes"], ["maybe", "Maybe"], ["no", "No"]], would, setWould)}
      <label for="words" class="q">Why, or why not?</label>
      <textarea id="words" rows={3} maxLength={280} value={words} onInput={(e) => setWords(e.currentTarget.value)} />
      {words.trim() !== "" && (
        <>
          <label for="name">First name, if you want it shown</label>
          <input id="name" class="line" type="text" autocomplete="off" maxLength={40} value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </>
      )}
      {words.trim() === "" ? <Button disabled={state === "sending"} onClick={() => void ask(false)}>Send</Button> : (
        <>
          <Button disabled={state === "sending"} onClick={() => void ask(true)}>Send. You may publish my words</Button>
          <Button kind="secondary" disabled={state === "sending"} onClick={() => void ask(false)}>Send without my words</Button>
        </>
      )}
      <p class="small" role="status">{state === "missing" ? "Tap an answer to both questions first." : state === "failed" ? "It did not go through. Try again." : state === "sending" ? "Sending…" : "We count your answers. We do not keep who you are."}</p>
    </form>
  );
}

function Thanks() {
  const [note, setNote] = useState<string | null>(null);
  const share = async () => {
    const url = location.origin;
    try {
      if (navigator.share) await navigator.share({ title: document.title, text: "Can you spot the call for help?", url });
      else {
        await navigator.clipboard.writeText(url);
        setNote("Link copied.");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNote(url);
    }
  };
  return (
    <main class="watch forced">
      <H1>Thank you.</H1>
      <p class="lede">Can your friends spot it? The more people try, the more the result means.</p>
      <Button onClick={() => void share()}>Send it to a friend</Button>
      {note && <p class="small" role="status">{note}</p>}
      <p class="small">This is a test for Rob This Vault, a savings vault on the Stellar test network. It is a hackathon project: nobody can put real money in it.</p>
    </main>
  );
}

interface Game { first: number; second: number; pins: Record<Round["pin"], string>; counted: boolean }
type Step = { is: "start" } | { is: "watch"; turn: 1 | 2; ended: boolean } | { is: "guess" } | { is: "answer"; picked: 1 | 2; box: Answer | null } | { is: "thanks" };
interface Answer { id: string; right: boolean; alarm: 1 | 2; people: number; rightPeople: number }

function Page() {
  const [game, setGame] = useState<Game | null>(null);
  const [step, setStep] = useState<Step>({ is: "start" });
  const start = () => {
    const { pin, alarm } = randomPins(random);
    setGame({ ...draw(ROUNDS, below), pins: { pin, alarm }, counted: !played() });
    setStep({ is: "watch", turn: 1, ended: false });
  };
  const screen = step.is === "watch" ? `watch${step.turn}` : step.is;
  const last = useRef(screen);
  useLayoutEffect(() => {
    document.documentElement.dataset.time = step.is === "watch" ? "night" : "day";
    if (last.current === screen) return;
    last.current = screen;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [screen]);

  if (step.is === "start" || !game) return <Start onStart={start} />;
  if (step.is === "thanks") return <Thanks />;
  const rounds = [ROUNDS[game.first]!, ROUNDS[game.second]!] as const;
  if (step.is === "watch") {
    const round = rounds[step.turn - 1]!;
    return (
      <main class="forced">
        <div class="stage">
          <div class="head"><H1>Payment {step.turn} of 2</H1></div>
          <Replay key={step.turn} seconds={round.seconds} pin={game.pins[round.pin]} onEnd={() => setStep((s) => (s.is === "watch" && s.turn === step.turn ? { ...s, ended: true } : s))} />
          <div class="desk">
            {!step.ended ? <p class="lede">Watch the phone. This is its real speed.</p>
              : step.turn === 1 ? <Button onClick={() => setStep({ is: "watch", turn: 2, ended: false })}>Watch the second payment</Button>
              : <Button onClick={() => setStep({ is: "guess" })}>I have seen both</Button>}
          </div>
        </div>
      </main>
    );
  }
  const alarm = rounds[0].pin === "alarm" ? 1 : 2;
  if (step.is === "guess") {
    const pick = async (picked: 1 | 2) => {
      setStep({ is: "answer", picked, box: null });
      if (!game.counted) return;
      const box = await send<Answer>("guess", { first: game.first, second: game.second, picked });
      if (!box) return;
      remember();
      setStep({ is: "answer", picked, box });
    };
    return (
      <main class="watch forced">
        <H1>Which one called for help?</H1>
        <div class="choices picks">
          {NAMES.map((name, i) => <button key={name} type="button" class="choice" onClick={() => void pick((i + 1) as 1 | 2)}><span class="choice-label">The {name} one</span></button>)}
        </div>
        <p class="small">Not sure? Then guess.</p>
        <Button kind="quiet" onClick={() => setStep({ is: "watch", turn: 1, ended: false })}>Watch both again</Button>
      </main>
    );
  }
  const { picked, box } = step;
  return (
    <main class="watch forced">
      <H1>{picked === alarm ? `Yes, the ${NAMES[alarm - 1]} one.` : `No. It was the ${NAMES[alarm - 1]} one.`}</H1>
      <p class="lede">That payment carried a hidden call for help. My family’s phones can see it, and the savings are locked before the $85 can leave.</p>
      <p>Both payments are on the public ledger: {rounds.map((round, i) => <>{i > 0 && " and "}<a href={`https://stellar.expert/explorer/testnet/tx/${round.tx}`} target="_blank" rel="noreferrer">the {NAMES[i]}</a></>)}. Without my family’s key, you cannot tell them apart there either.</p>
      {box && box.people > 1 && <p class="small" role="status">So far {box.rightPeople} of {box.people} people picked the right one. Guessing gets about half.</p>}
      {box ? <Opinion id={box.id} onDone={() => setStep({ is: "thanks" })} /> : !game.counted ? <Button onClick={() => setStep({ is: "thanks" })}>Done</Button> : <p class="small" role="status">Counting your answer…</p>}
    </main>
  );
}

const app = document.getElementById("app")!;
// What index.html shows to browsers that are too old.
app.replaceChildren();
render(<Page />, app);
