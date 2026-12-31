// "Put a latch on it": a wallet of another make, before and after one signature. Everything here happens on testnet.
import { useEffect, useRef, useState } from "preact/hooks";
import type { LatchAction, LatchDemo, LatchDemoState, LatchStep, LatchView, Outcome } from "@rob-this-vault/sdk";
import { ledger, money, problemText } from "./copy";
import { Button, Eyebrow, H1, ProofLine } from "./parts";
import { CHECK } from "./watch-link";

const { census, latch } = __EVIDENCE__;
const STEPS: Array<[LatchStep, string]> = [["money", "Getting test money"], ["wallet", "Making the wallet"], ["fill", "Putting $100 in it"]];
const TITLES: Record<LatchAction, string> = {
  "take-some": "Take $30", attach: "Add the latch", "take-rest": "Take the rest", "take-off": "Take the latch off", "add-key": "Add a key of your own", lunch: "Spend $10", freeze: "Paper code",
};
const DONE: Partial<Record<LatchAction, [string, string]>> = {
  "take-some": ["Paid", "One key, no questions. The rest could have gone too."],
  attach: ["On", "One signature. Same address, same key, same app."],
  lunch: ["Paid", "Small payments still work, up to $15 a day."],
  freeze: ["Frozen", "Nothing leaves now. A friend and the owner open it again together, or two friends give it a new key."],
};
const REFUSED: Partial<Record<LatchAction, string>> = {
  "take-rest": "More than $15 a day has to be announced first. Then it waits a day, where everyone can see it.",
  "take-off": "Taking the latch off has to wait a day too.",
  "add-key": "A new key has to wait a day too.",
  lunch: "Today’s $15 is used up.",
};

function said(action: LatchAction, outcome: Outcome): [string, string] {
  if (outcome.status === "accepted") return DONE[action] ?? ["Went through", "The wallet allowed it."];
  if (outcome.status === "refused" && outcome.code === 7704) return ["Refused", "Frozen means frozen. Not even $1."];
  return ["Refused", REFUSED[action] ?? "The latch does not allow this."];
}

/** The same question as the wallet check asks, about this wallet. */
function Verdict({ view }: { view: LatchView }) {
  const bad = !view.latched;
  return (
    <section class={`answer ${bad ? "is-bad" : ""}`} aria-labelledby="verdict">
      <p>{money(view.balanceCents)} in the wallet. How much could a thief take now?</p>
      <h2 id="verdict" aria-live="polite" aria-atomic="true">{bad ? "Everything. At once." : view.frozen ? "Nothing. It is frozen." : `At most ${money(view.atOnceCents)} at once.`}</h2>
      <p class="small">
        <a href={`${CHECK}${view.address}`} target="_blank" rel="noreferrer">Ask our wallet check</a>. It knows only the address.
      </p>
    </section>
  );
}

type Tried = LatchDemoState["attempts"][number];
function Result({ action, outcome }: Tried) {
  const [stamp, text] = said(action, outcome);
  return (
    <>
      <h3>{TITLES[action]} <span class={outcome.status === "refused" ? "no" : "yes"}>{stamp}</span></h3>
      <p>{text}</p>
      {outcome.status !== "problem" && <ProofLine proof={outcome.proof} />}
    </>
  );
}
/** The newest answer stands right above the buttons, where the person is looking. */
const Latest = ({ attempts }: { attempts: Tried[] }) => <div class="tries latest" role="status">{attempts.length > 0 && <Result {...attempts.at(-1)!} />}</div>;
const Earlier = ({ attempts }: { attempts: Tried[] }) => (attempts.length < 2 ? null : (
  <section>
    <h2>Before that</h2>
    <ol class="tries" reversed>{attempts.slice(0, -1).reverse().map((a) => <li key={a.id}><Result {...a} /></li>)}</ol>
  </section>
));

function Words() {
  return (
    <section class="how">
      <h2>Which wallets is it for?</h2>
      <p>Smart wallets built with OpenZeppelin’s account library. {latch && `We copied ${latch.oneKey} real ones from the main network and robbed the copies, with $100 and a key of ours in each. From ${latch.held} of them the key took everything without the latch, and only the daily $15 with it. ${latch.held < latch.oneKey ? "The rest lack a function it needs. " : ""}A wallet that carries another policy takes two signatures instead of one.`}</p>
      <h2>Can the thief just remove it?</h2>
      <p>No. Taking it off, adding a key, changing the wallet’s code: each has to be announced and then waits a day. A paper code stops it in that day, from any phone.</p>
      <h2>Who else gets power over my wallet?</h2>
      <p>Only people you choose. You name two or three. Two of them together can give the wallet a new key when your phone is gone, after a wait of two days. None of them can send money. But one of them, together with your wallet’s key, can change these rules at once, so choose people who would not help a thief. The latch itself cannot send money either: it only says no. It has no owner, no fee, and no way to change its code.</p>
      <h2>What it does not cover</h2>
      <p>Tokens other than the one with the limit always wait. An app you allowed to spend before you added it still can. If your wallet has several rules, each one needs the latch. It is new and nobody has audited it, so this page only makes wallets on testnet.</p>
    </section>
  );
}

export function LatchPage({ demo }: { demo: LatchDemo }) {
  const [state, setState] = useState(() => demo.getState());
  const [busy, setBusy] = useState<LatchAction | "create" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const turn = useRef(false);
  useEffect(() => demo.subscribe(setState), [demo]);

  const hold = async (what: LatchAction | "create", work: () => Promise<Outcome | null>) => {
    if (turn.current) return;
    turn.current = true;
    setBusy(what);
    setNotice(null);
    const out = await work();
    turn.current = false;
    setBusy(null);
    if (out?.status === "problem") setNotice(problemText(out));
  };
  const create = () => hold("create", () => demo.create());
  const act = (action: LatchAction) => hold(action, () => demo.attempt(action));

  const { view, phase } = state;
  const stage = phase === "ready" && view ? (view.frozen ? "frozen" : view.latched ? "after" : "before") : phase === "creating" ? "creating" : "start";
  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "Put a latch on the wallet you have";
    // Here before: pick up the same wallet.
    if (demo.getState().phase === "creating") void create();
  }, []);
  useEffect(() => {
    if (stage === "start") return;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [stage]);

  const tried = (action: LatchAction) => state.attempts.some((a) => a.action === action);
  const choice = (action: LatchAction, label: string, hint: string) => (
    <button type="button" class="choice" aria-disabled={busy !== null || undefined} onClick={() => void act(action)}>
      <span class="choice-label">{busy === action ? "Asking the network…" : label}</span>
      <span class="choice-hint">{hint}</span>
    </button>
  );

  return (
    <>
      <main class="watch rescue check latch" aria-busy={busy !== null}>
        {stage === "start" && (
          <>
            <Eyebrow>For a wallet you already have</Eyebrow>
            <H1>One signature, and the key can no longer empty it.</H1>
            <p class="lede">{census ? `In all but ${census.readable - census.oneKey} of the ${ledger(census.readable)} smart wallets that we could read on Stellar’s main network, one key can send everything at once.` : "In many smart wallets on Stellar, one key can send everything at once."} The latch gives such a wallet a daily limit, a wait and a paper code. It keeps its address, its key and its app.</p>
            <Button onClick={() => void create()} disabled={busy !== null}>Make a wallet to try it on</Button>
            <p class="small">Test money only. It takes about half a minute.</p>
          </>
        )}
        {stage === "creating" && (
          <>
            <H1>Making an ordinary wallet</H1>
            <p class="lede">It runs the same code as real wallets on mainnet, byte for byte. One key, no limit.</p>
            <ol class="making" role="status">
              {STEPS.map(([id, label]) => <li key={id} aria-current={state.step === id ? "step" : undefined}>{label}{state.step === id && "…"}</li>)}
            </ol>
            {!busy && <Button onClick={() => void create()}>Go on</Button>}
          </>
        )}
        {stage === "before" && (
          <>
            <H1>{tried("take-some") ? "That was easy." : "Someone has your unlocked phone."}</H1>
            <Verdict view={view!} />
            <Latest attempts={state.attempts} />
            {!tried("take-some") ? (
              <><p>You are the thief. Try it.</p><div class="choices">{choice("take-some", "Take $30", "Send it to yourself")}</div></>
            ) : (
              <><p>Now you are the owner. Give this wallet a latch: $15 a day at once, everything else waits a day.</p>
                <Button disabled={busy !== null} onClick={() => void act("attach")}>{busy === "attach" ? "Asking the network…" : "Add the latch"}</Button></>
            )}
          </>
        )}
        {stage === "after" && (
          <>
            <H1>Same wallet. Same key. Now try.</H1>
            <Verdict view={view!} />
            <Latest attempts={state.attempts} />
            <p>You are the thief again, with the same key as before.</p>
            <div class="choices">
              {choice("take-rest", `Take the other ${money(view!.balanceCents)}`, "Taking $30 was easy")}
              {choice("take-off", "Take the latch off", "Then empty it")}
              {choice("add-key", "Add a key of your own", "And use that one")}
              {choice("lunch", "Spend $10", "Something small")}
            </div>
            <section class="safe">
              <h2>Or be the owner, without the phone</h2>
              <p>This is on a piece of paper at home. Anyone can type it, on any phone.</p>
              <p class="code">{state.code}</p>
              <Button kind="secondary" disabled={busy !== null} onClick={() => void act("freeze")}>{busy === "freeze" ? "Asking the network…" : "Use the paper code"}</Button>
            </section>
          </>
        )}
        {stage === "frozen" && (
          <>
            <H1>It is over for the thief.</H1>
            <Verdict view={view!} />
            <Latest attempts={state.attempts} />
            <div class="choices">{choice("lunch", "Spend $10 as the thief", "The key still signs")}</div>
          </>
        )}
        <div role="alert">{notice && <div class="problem"><p>{notice}</p></div>}</div>
        {stage !== "start" && stage !== "creating" && <Earlier attempts={state.attempts} />}
        {stage !== "creating" && <Words />}
      </main>
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited. {latch && <a href={latch.url} target="_blank" rel="noreferrer">See the latch on the network explorer</a>}</p>
        <p><a href={CHECK.slice(0, -1)}>How much could a thief take from your own wallet?</a></p>
        <p><a href="/">What is this?</a></p>
        {phase !== "empty" && !busy && <p><Button kind="quiet" onClick={() => { demo.reset(); setNotice(null); }}>Start over with a new wallet</Button></p>}
      </footer>
    </>
  );
}
