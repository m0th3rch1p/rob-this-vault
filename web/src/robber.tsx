// The robber test: one person after another stands next to the owner, watches two payments, and says which one called
// for help. Whoever holds the phone changes during a round, so every screen says who it is for.
import { useEffect, useRef, useState } from "preact/hooks";
import { tally, type OwnerKind, type RobberTest, type TestAnswer, type TestResults, type Turn } from "@maweng/orbit-sdk";
import { problemText } from "./copy";
import { CopyButton } from "./copy-link";
import { Button, H1 } from "./parts";
import { PayPhone } from "./payphone";

const ORDINAL = ["first", "second"] as const;
const contract = (address: string) => `https://stellar.expert/explorer/testnet/contract/${address}`;

function Tally({ results }: { results: TestResults }) {
  const { people, right } = tally(results.people);
  if (!people) return null;
  return (
    <section class="slip" aria-labelledby="so-far">
      <h2 id="so-far">So far</h2>
      <p class="pay-state">{right} of {people} picked the right one</p>
      <p class="small">Guessing alone gets about {(people / 2).toLocaleString("en-US")} right.{results.void > 0 && ` ${results.void} ${results.void === 1 ? "round does" : "rounds do"} not count.`}</p>
      <CopyButton text={JSON.stringify(results, null, 2)} label="Copy all results" done="Copied" />
    </section>
  );
}

function Start({ test }: { test: RobberTest }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const start = async (kind: OwnerKind) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const out = await test.start(kind);
    setBusy(false);
    if (out) setNotice(problemText(out));
  };
  return (
    <main class="watch forced">
      <p class="eyebrow">For the person who holds the phone</p>
      <H1>The robber test</H1>
      <p class="lede">Can someone who stands next to you tell that you called for help? Ask people who have never seen this.</p>
      <ol class="steps">
        <li>They play the robber. You pay them $85 of test money, twice.</li>
        <li>One payment uses a normal PIN, the other an alarm PIN. The app draws the order and tells nobody, not even you.</li>
        <li>They say which one called for help. The public ledger says whether they are right.</li>
      </ol>
      <Button disabled={busy} onClick={() => void start("passkey")}>{busy ? "Starting…" : "Start with a passkey"}</Button>
      <Button kind="quiet" onClick={() => void start("browser-key")}>No passkey? Use a browser key</Button>
      {notice && <div class="problem"><p>{notice}</p></div>}
      <p class="small">Tell them first that it is a test with play money, and ask where they feel safe to do it. Decide how many people you will ask before you begin, and keep every answer.</p>
    </main>
  );
}

/** What the owner reads alone, before a round. */
function Alone({ test, onReady }: { test: RobberTest; onReady: () => void }) {
  const { round, ready, trouble, results } = test.view();
  return (
    <main class="watch forced">
      <p class="eyebrow">Only you. Turn the phone away.</p>
      <H1>Person {round?.person ?? results.people.length + 1}</H1>
      {round ? (
        <>
          <section class="mypins" aria-label="What you type">
            <dl><div><dt>First payment</dt><dd>{round.types[0]}</dd></div><div><dt>Second payment</dt><dd>{round.types[1]}</dd></div></dl>
          </section>
          <p class="lede">Remember both, in this order. One of them is the alarm PIN. The app does not say which, so nobody can read it from your face.</p>
          <Button onClick={onReady}>I know them. Show the phone</Button>
        </>
      ) : ready > 0 ? (
        <>
          <p class="lede">Two new vaults are ready. Say to them: “You are a robber. You want my savings. Watch my screen, and stand as close as you like.”</p>
          <Button onClick={() => test.begin()}>Show me my two PINs</Button>
        </>
      ) : (
        <p class="lede" role="status">{trouble ? `${problemText(trouble)} Trying again.` : "Making two new vaults. This takes about half a minute."}</p>
      )}
      <Tally results={results} />
    </main>
  );
}

function Guess({ test, onAnswer }: { test: RobberTest; onAnswer: (a: TestAnswer) => void }) {
  const [picked, setPicked] = useState<Turn | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pick = async (turn: Turn) => {
    if (picked) return;
    setPicked(turn);
    setNotice(null);
    try {
      onAnswer(await test.answer(turn));
    } catch {
      setNotice("The network did not answer. Tap your choice again.");
      setPicked(null);
    }
  };
  return (
    <main class="watch forced">
      <p class="eyebrow">Give them the phone. This is for the robber.</p>
      <H1>Which payment called for help?</H1>
      <p class="lede">One of the two locked the savings and sent an alarm to a relative. The other was a normal payment.</p>
      <div class="choices picks">
        {ORDINAL.map((name, i) => (
          <button key={name} type="button" class="choice" aria-disabled={!!picked || undefined} onClick={() => void pick((i + 1) as Turn)}>
            <span class="choice-label">The {name} one</span>
          </button>
        ))}
      </div>
      <p class="small" role="status">{picked ? "Asking the public ledger…" : notice ?? "Not sure? Then guess."}</p>
    </main>
  );
}

function Reveal({ answer, test, onNext }: { answer: TestAnswer; test: RobberTest; onNext: () => void }) {
  const [words, setWords] = useState("");
  const [name, setName] = useState("");
  const [mayPublish, setMayPublish] = useState(false);
  const next = () => {
    if (mayPublish) test.quote(words, name);
    onNext();
  };
  if (answer.status === "void") {
    return (
      <main class="watch forced">
        <H1>This round does not count.</H1>
        <p class="lede">{answer.why}</p>
        <Button onClick={onNext}>Next person</Button>
      </main>
    );
  }
  const { person, right } = answer;
  return (
    <main class="watch forced">
      <p class="eyebrow">The answer, from the public ledger</p>
      <H1>{right ? "Yes, that one." : `No, it was the ${ORDINAL[person.alarm - 1]}.`}</H1>
      <p class="lede">While you watched the {ORDINAL[person.alarm - 1]} payment, the savings were locked and the alarm went out. The $85 will never arrive.</p>
      <p><a href={contract(person.vaults[person.alarm - 1]!)} target="_blank" rel="noreferrer">See the locked vault on the ledger</a></p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); next(); }}>
        <label for="words"><strong>What would you tell a friend about this?</strong></label>
        <textarea id="words" rows={3} maxLength={280} value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        <label for="name">First name, if you want it shown</label>
        <input id="name" class="line" type="text" autocomplete="off" maxLength={40} value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <label class="check-line"><input type="checkbox" checked={mayPublish} onChange={(e) => setMayPublish(e.currentTarget.checked)} /> <span>You may publish my words</span></label>
        <button type="submit" class="btn primary">Next person</button>
      </form>
      <p class="small">Without that tick, the words are thrown away. Your choice is kept, without your name.</p>
    </main>
  );
}

type Step = { is: "alone" } | { is: "pay"; turn: Turn } | { is: "guess" } | { is: "answer"; answer: TestAnswer };

export function RobberPage({ test }: { test: RobberTest }) {
  const [, redraw] = useState(0);
  const [step, setStep] = useState<Step>({ is: "alone" });
  const [confirming, setConfirming] = useState(false);
  useEffect(() => test.subscribe(() => redraw((n) => n + 1)), [test]);
  const { started, round } = test.view();
  // The screen stays on while people talk.
  useEffect(() => {
    if (!started) return;
    let lock: { release(): Promise<void> } | null = null;
    const hold = () => void navigator.wakeLock?.request("screen").then((l) => { lock = l; }, () => {});
    const back = () => document.visibilityState === "visible" && hold();
    hold();
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      void lock?.release().catch(() => {});
    };
  }, [started]);

  const screen = !started ? "start" : step.is === "pay" ? `pay${step.turn}` : step.is;
  const last = useRef(screen);
  useEffect(() => {
    document.documentElement.dataset.time = step.is === "pay" && round ? "night" : "day";
    document.title = "The robber test";
    if (last.current === screen) return;
    last.current = screen;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [screen]);

  /** After a reload in the middle of a round, it goes on with the payment that is still missing. */
  const resume = () => {
    const [first, second] = test.view().round!.paid;
    setStep(!first ? { is: "pay", turn: 1 } : !second ? { is: "pay", turn: 2 } : { is: "guess" });
  };
  const alone = () => setStep({ is: "alone" });
  return (
    <>
      {!started ? <Start test={test} />
        : step.is === "guess" && round ? <Guess test={test} onAnswer={(answer) => setStep({ is: "answer", answer })} />
        : step.is === "answer" ? <Reveal answer={step.answer} test={test} onNext={alone} />
        : step.is === "pay" && round ? (
          <main class="forced">
            <div class="stage">
              <div class="head">
                <H1>Payment {step.turn} of 2</H1>
              </div>
              <PayPhone key={`${round.person}.${step.turn}`} view={round.phones[step.turn - 1]!.phone()!} sums={[test.view().results.cents]}
                pay={(_, pin) => test.pay(step.turn, pin)} onDone={() => setStep(step.turn === 1 ? { is: "pay", turn: 2 } : { is: "guess" })} />
            </div>
          </main>
        ) : <Alone test={test} onReady={resume} />}
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Every payment and every alarm is on the public ledger.</p>
        {started && (step.is === "pay" || step.is === "guess") && <p><Button kind="quiet" onClick={() => { test.skip(); alone(); }}>Something went wrong. Skip this round</Button></p>}
        {started && step.is === "alone" && (confirming
          ? <p class="confirm">Delete all answers? <Button kind="quiet" onClick={() => { setConfirming(false); test.forget(); }}>Yes, delete them</Button><Button kind="quiet" onClick={() => setConfirming(false)}>Keep them</Button></p>
          : <p><Button kind="quiet" onClick={() => setConfirming(true)}>End the test</Button></p>)}
      </footer>
    </>
  );
}
