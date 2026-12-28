// Taking a vault back on a phone that has never seen it. The person is stressed, so: one step at a time.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Outcome, OwnerKind, Rescue, RescueView } from "@maweng/orbit-sdk";
import { CodeField } from "./code-field";
import { CopyButton } from "./copy-link";
import { about, money, problemText } from "./copy";
import { Button, H1 } from "./parts";
import { guardianLink, watchLink } from "./watch-link";

export type RescuePort = Pick<Rescue, "state" | "passkeysAvailable" | "look" | "makeKey" | "ask" | "forgetRequest" | "collect" | "send" | "useRecoveryCode" | "finish" | "pay">;
export type Problem = Extract<Outcome, { status: "problem" }>;

const LOOK_MS = 6_000;
export const isProblem = (value: unknown): value is Problem => !!value && typeof value === "object" && (value as { status?: string }).status === "problem";
/** The SDK writes these for the person; anything else gets the app's own words. */
export const plain = (p: Problem) => ((p.reason === "wrong-code" || p.reason === "not-ready") && /^[A-Z].{8,220}\.$/.test(p.detail) ? p.detail : problemText(p));

type Pair = readonly [0, 1] | readonly [0, 2] | readonly [1, 2];
const PAY_CENTS = 500;

export function Trouble({ text, retry }: { text: string | null; retry?: () => void }) {
  return text === null ? null : (
    <div class="problem" role="alert">
      <p>{text}</p>
      {retry && <button type="button" class="btn secondary" onClick={retry}>Try again</button>}
    </div>
  );
}

export function RescuePage({ address, rescue }: { address: string; rescue: RescuePort }) {
  const [state, setState] = useState(rescue.state);
  const [view, setView] = useState<RescueView | null>(null);
  const [lost, setLost] = useState<Problem | null>(null);
  const [passkeys, setPasskeys] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [helpers, setHelpers] = useState<number[]>([0, 1]);
  const [code, setCode] = useState("");
  const [pasted, setPasted] = useState("");
  const [paid, setPaid] = useState<string | null>(null);
  const inflight = useRef(false);
  const waiting = !!state.request && !view?.recovery && !view?.owned;

  const look = useCallback(async () => {
    const seen = await rescue.look();
    if (isProblem(seen)) setLost(seen);
    else {
      setView(seen);
      setLost(null);
    }
  }, [rescue]);

  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "Take a vault back";
    void rescue.passkeysAvailable().then(setPasskeys);
  }, [rescue]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const round = async () => {
      if (!inflight.current && !document.hidden) {
        await look();
        if (waiting && !stopped) {
          const got = await rescue.collect();
          // A broken connection is not worth a message every few seconds; an ended request is.
          if (isProblem(got) && got.reason === "not-ready") setNotice(plain(got));
          if (!stopped) setState(rescue.state());
        }
      }
      if (!stopped) timer = setTimeout(() => void round(), LOOK_MS);
    };
    void round();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [look, rescue, waiting]);

  /** One thing at a time, and every failure in words. Resolves to whether it worked. */
  const run = async (name: string, work: () => Promise<Outcome | Problem | null>): Promise<Outcome | null | false> => {
    if (inflight.current) return false;
    inflight.current = true;
    setBusy(name);
    setNotice(null);
    let out: Outcome | null;
    try {
      out = await work();
    } catch (error) {
      out = { status: "problem", reason: "unknown", detail: String(error), retryable: true };
    }
    inflight.current = false;
    setBusy(null);
    setState(rescue.state());
    if (out?.status === "problem") setNotice(plain(out));
    else if (out?.status === "refused") setNotice(out.code === 112 ? "A recovery is already waiting on this vault." : `The vault said no (${out.name}). Nothing has changed.`);
    else {
      await look();
      return out;
    }
    void look();
    return false;
  };

  const makeKey = (kind: OwnerKind) => void run("key", () => rescue.makeKey(kind));
  const stage = !view ? "loading" : view.owned ? "owned" : view.recovery?.mine ? "moving" : view.recovery ? "other" : !state.hasKey ? "key" : state.request ? "waiting" : "helpers";
  const h1 = useRef(stage);
  useEffect(() => {
    if (h1.current !== stage && h1.current !== "loading") document.querySelector<HTMLElement>("h1")?.focus();
    h1.current = stage;
  }, [stage]);

  const left = view?.recovery ? view.recovery.executableAtLedger - view.latestLedger : 0;
  const delay = view && about(view.recoveryDelayLedgers, view.secondsPerLedger);

  return (
    <>
      <main class={`watch rescue ${stage === "owned" ? "is-cold" : ""}`} aria-busy={!!busy}>
        <p class="eyebrow">{stage === "owned" ? "This phone’s key owns the vault." : "This phone has never seen the vault. It needs no file from the old one."}</p>

        {stage === "loading" && (
          <>
            <H1>{lost ? "Cannot see the vault." : "Looking for the vault."}</H1>
            {lost && <Trouble text={plain(lost)} {...(lost.retryable ? { retry: () => void look() } : {})} />}
          </>
        )}

        {view && view.freeze !== "panic" && (stage === "key" || stage === "helpers" || stage === "waiting") && (
          <p class="stale">Not frozen yet. Until it is, the old phone can cancel this. <a href={watchLink(address)} target="_blank" rel="noreferrer">Freeze it first with the panic code.</a></p>
        )}

        {stage === "key" && (
          <>
            <H1>Take the vault back.</H1>
            <p class="lede">First, this phone makes a new key. It stays here. Then people you trust say yes.</p>
            {passkeys && <Button disabled={!!busy} onClick={() => makeKey("passkey")}>{busy === "key" ? "Making the key…" : "Make a passkey on this phone"}</Button>}
            <Button kind={passkeys ? "quiet" : "primary"} disabled={!!busy} onClick={() => makeKey("browser-key")}>{passkeys ? "No passkey? Use a browser key" : busy === "key" ? "Making the key…" : "Make a key in this browser"}</Button>
          </>
        )}

        {stage === "helpers" && (
          <>
            <H1>Who can help?</H1>
            <p class="lede">Choose the two guardians you can reach now.</p>
            <fieldset class="pick">
              <legend class="sr">Two guardians</legend>
              {[0, 1, 2].map((n) => (
                <label key={n}>
                  <input type="checkbox" checked={helpers.includes(n)} onChange={(e) => setHelpers(e.currentTarget.checked ? [...helpers, n].sort() : helpers.filter((h) => h !== n))} />
                  Guardian {n + 1}
                </label>
              ))}
            </fieldset>
            <Button disabled={!!busy || helpers.length !== 2} onClick={() => void run("ask", () => rescue.ask(helpers as unknown as Pair))}>
              {busy === "ask" ? "Preparing the request…" : helpers.length === 2 ? "Prepare the request" : "Choose two"}
            </Button>
            <details>
              <summary>I have the recovery code instead</summary>
              <form class="slip" noValidate onSubmit={(e) => { e.preventDefault(); void run("code", () => rescue.useRecoveryCode(code)); }}>
                <CodeField label="Recovery code" value={code} onChange={setCode} missing={false} onEnter={(e) => { e.preventDefault(); void run("code", () => rescue.useRecoveryCode(code)); }} />
                <button type="submit" class="btn secondary" aria-disabled={!!busy || undefined}>{busy === "code" ? "Starting…" : "Start with this code"}</button>
              </form>
            </details>
          </>
        )}

        {stage === "waiting" && state.request && (
          <>
            <H1>{state.approved.length === 2 ? "Both said yes." : "Ask your guardians."}</H1>
            {state.approved.length < 2 && (
              <>
                <ol class="steps">
                  <li>
                    <p>Send this link to guardians {state.request.pair[0] + 1} and {state.request.pair[1] + 1}.</p>
                    <CopyButton text={guardianLink(state.request.link)} label="Copy the guardian link" done="Guardian link copied" kind="primary" />
                  </li>
                  <li>
                    <p>Call them, and read them this number. It proves that the link is yours.</p>
                    <p class="checknumber">{state.request.check}</p>
                  </li>
                </ol>
              </>
            )}
            <ul class="answers" aria-live="polite">
              {state.request.pair.map((n) => {
                const yes = state.approved.includes(n);
                return <li key={n}><span>Guardian {n + 1}</span> <span class={`mark ${yes ? "tone-accepted" : ""}`}>{yes ? "Approved" : "Waiting"}</span></li>;
              })}
            </ul>
            {state.approved.length === 2 ? (
              <Button disabled={!!busy} onClick={() => void run("send", rescue.send)}>{busy === "send" ? "Asking the network…" : "Start moving the vault"}</Button>
            ) : (
              <details>
                <summary>Did a guardian send you a long text?</summary>
                <form noValidate onSubmit={(e) => {
                  e.preventDefault();
                  const before = state.approved.length;
                  void run("paste", async () => {
                    const got = await rescue.collect(pasted);
                    if (isProblem(got)) return got;
                    setPasted("");
                    return got.length > before ? null : { status: "problem", reason: "wrong-code", detail: "That text is not a new approval of this request.", retryable: false };
                  });
                }}>
                  <label for="approval">Approval</label>
                  <textarea id="approval" rows={2} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
                  <button type="submit" class="btn secondary" aria-disabled={!!busy || undefined}>Use this approval</button>
                </form>
              </details>
            )}
            <button type="button" class="btn quiet" onClick={() => { rescue.forgetRequest(); setState(rescue.state()); setNotice(null); }}>Choose other guardians</button>
          </>
        )}

        {stage === "other" && (
          <>
            <H1>Someone is already moving this vault.</H1>
            <p class="lede">A recovery to another key is waiting. If it is not yours, call your guardians now.</p>
          </>
        )}

        {stage === "moving" && (
          <>
            <H1>{left < 0 ? "Ready to finish." : "The vault is moving here."}</H1>
            <p class="lede">{left < 0 ? "The wait is over. Take it." : "The wait gives a real owner time to object. After a panic, the stolen phone alone cannot."}</p>
            {left >= 0 && <p class="count-time">{about(left + 1, view!.secondsPerLedger)}</p>}
            <Button disabled={!!busy || left >= 0} onClick={() => void run("finish", rescue.finish)}>{busy === "finish" ? "Asking the network…" : "Finish"}</Button>
          </>
        )}

        {stage === "owned" && (
          <>
            <H1>The vault is yours again.</H1>
            <p class="lede">{money(view!.balanceCents)} is in it. The old phone’s key is dead.</p>
            {paid === null ? (
              <Button kind="secondary" disabled={!!busy} onClick={() => void run("pay", () => rescue.pay(PAY_CENTS)).then((out) => out && out.status === "accepted" && setPaid(out.proof.kind === "ledger" ? out.proof.url : ""))}>
                {busy === "pay" ? "Asking the network…" : "Prove it: pay $5 with the new key"}
              </Button>
            ) : (
              <p role="status"><strong>Paid $5 with this phone’s key.</strong> {paid && <a href={paid} target="_blank" rel="noreferrer">See the transaction</a>}</p>
            )}
          </>
        )}

        <Trouble text={notice} />
        {view && <p class="small">{stage !== "owned" && stage !== "moving" && <>{money(view.balanceCents)} is in the vault. Moving takes {delay}. </>}<a href={view.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a></p>}
      </main>
      <Honesty />
    </>
  );
}

export function Honesty() {
  return (
    <footer class="honesty">
      <p>Stellar testnet. Test dollars. Unaudited. Demo delays are short; in a real vault this takes 48 hours.</p>
      <p><a href="/">What is this? Try robbing a vault.</a></p>
    </footer>
  );
}
