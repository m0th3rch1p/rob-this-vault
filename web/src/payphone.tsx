// The owner's phone while somebody watches it. It is given receipts, which cannot say which PIN was typed.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { PayAnswer, PhoneView } from "@rob-this-vault/sdk";
import { about, money, problemText } from "./copy";
import { Button } from "./parts";

const ALL = 8500;
const LITTLE = 1000;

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
      <p class="dots" role="img" aria-label={`${typed.length} of 4 digits`}>{[0, 1, 2, 3].map((i) => <span key={i} class={i < typed.length ? "on" : ""} />)}</p>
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
export function PayPhone({ view, pay, sums = [ALL, LITTLE], title = "Your phone, with the robber watching", onPad, onDone }: {
  view: PhoneView; pay: (cents: number, pin: string) => Promise<PayAnswer>; sums?: number[]; title?: string;
  /** The PIN pad opens. Nobody has typed anything. */
  onPad?: () => void; onDone?: () => void;
}) {
  const [screen, setScreen] = useState<Screen>({ is: "home" });
  const openPad = (cents: number) => { onPad?.(); setScreen({ is: "pin", cents, wrong: false }); };
  const left = (at: number) => about(Math.max(0, at - view.latestLedger), view.secondsPerLedger);
  const send = async (cents: number, pin: string) => {
    setScreen({ is: "sending", cents });
    const answer = await pay(cents, pin);
    if (answer.status === "done") setScreen({ is: "sent", id: answer.receipt.id });
    else if (answer.status === "wrong-pin") setScreen({ is: "pin", cents, wrong: true });
    // It may have arrived although nobody said so.
    else setScreen({ is: "problem", cents, text: answer.reason === "timeout" ? "No answer yet. It may still go through." : `Not sent. ${problemText(answer)}` });
  };
  const sent = screen.is === "sent" ? view.receipts.find((r) => r.id === screen.id) : undefined;
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (screen.is === "sent" || screen.is === "problem") last.current?.focus({ preventScroll: true });
  }, [screen.is]);
  return (
    <section class="device phone payphone" aria-label="Your phone">
      <p class="device-top">{title}</p>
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
          <Button kind="secondary" onClick={() => (onDone ? onDone() : setScreen({ is: "home" }))}>Done</Button>
        </div>
      ) : screen.is === "problem" ? (
        <div class="pay-one" ref={last} tabIndex={-1}>
          <p class="pay-sum">{money(screen.cents)}</p>
          <p class="pay-note">{screen.text}</p>
          <Button kind="secondary" onClick={() => setScreen({ is: "home" })}>Back</Button>
        </div>
      ) : (
        <>
          <div class="pay-home">
            <p class="pay-note">Savings</p>
            <p class="pay-sum">{money(view.balanceCents)}</p>
          </div>
          <div class="choices">
            {sums.map((cents) => (
              <button key={cents} type="button" class="choice" onClick={() => openPad(cents)}>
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
