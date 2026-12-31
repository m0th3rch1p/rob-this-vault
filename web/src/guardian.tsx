// What a guardian sees. The danger is not a wrong click but a good liar, so the call comes before the code.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Guardian, GuardianView } from "@rob-this-vault/sdk";
import { CodeField } from "./code-field";
import { CopyButton } from "./copy-link";
import { about, money } from "./copy";
import { Eyebrow, H1 } from "./parts";
import { Honesty, Trouble, isProblem, plain, type Problem } from "./rescue";

export type GuardianPort = Pick<Guardian, "look" | "approve">;

export function GuardianPage({ guardian }: { guardian: GuardianPort }) {
  const [view, setView] = useState<GuardianView | null>(null);
  const [lost, setLost] = useState<Problem | null>(null);
  const [match, setMatch] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<{ note: string; delivered: boolean } | null>(null);
  const inflight = useRef(false);

  const look = useCallback(async () => {
    setLost(null);
    const seen = await guardian.look();
    if (isProblem(seen)) setLost(seen);
    else setView(seen);
  }, [guardian]);
  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "A friend needs your help";
    void look();
  }, [look]);

  const approve = async (event: Event) => {
    event.preventDefault();
    if (inflight.current) return;
    if (!match) return setNotice("Call them first, and tick the box when the numbers are the same.");
    inflight.current = true;
    setBusy(true);
    setNotice(null);
    const out = await guardian.approve(code);
    inflight.current = false;
    setBusy(false);
    if (isProblem(out)) setNotice(plain(out));
    else if (out.status === "approved") {
      setCode("");
      setDone(out);
      document.querySelector<HTMLElement>("h1")?.focus();
    }
  };

  return (
    <>
      <main class="watch rescue" aria-busy={busy}>
        <Eyebrow>Someone wants to move a vault to a new phone, and needs your yes.</Eyebrow>
        {done ? (
          <>
            <H1>You said yes.</H1>
            {done.delivered ? <p class="lede">Your approval is on its way. You can close this page.</p> : (
              <>
                <p class="lede">It could not be delivered by itself. Copy it, and send it to your friend.</p>
                <CopyButton text={done.note} label="Copy the approval" done="Approval copied" kind="primary" />
              </>
            )}
            <p class="small">Your code was used on this phone only. Put the card back.</p>
          </>
        ) : !view ? (
          <>
            <H1>{lost ? "Nothing to approve." : "Checking the request."}</H1>
            {lost && <Trouble text={plain(lost)} {...(lost.retryable ? { retry: () => void look() } : {})} />}
          </>
        ) : (
          <>
            <H1>Is it really your friend?</H1>
            <p class="lede">A thief can send this link too. Call your friend. Do not trust a message.</p>
            <form class="slip" onSubmit={(e) => void approve(e)} noValidate>
              <p>Ask them to read you the number on their screen. It must be:</p>
              <p class="checknumber">{view.check}</p>
              <label class="tick-line"><input type="checkbox" checked={match} onChange={(e) => { setMatch(e.currentTarget.checked); setNotice(null); }} /> I know the voice, and the number is the same</label>
              <CodeField label="Your guardian code" value={code} onChange={(v) => { setCode(v); setNotice(null); }} missing={false} onEnter={(e) => void approve(e)} />
              <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Signing…" : "Approve"}</button>
              <Trouble text={notice} />
            </form>
            <p class="small">For guardians {view.pair[0] + 1} and {view.pair[1] + 1}. The vault holds {money(view.balanceCents)}. After both say yes, it moves in {about(view.recoveryDelayLedgers, view.secondsPerLedger)}. <a href={view.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a></p>
          </>
        )}
      </main>
      <Honesty />
    </>
  );
}
