// "How much could a thief take from your wallet?" Public data only; this page never asks for a secret.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Holding, Outcome, WalletCheck } from "@maweng/orbit-sdk";
import { money, problemText } from "./copy";
import { H1 } from "./parts";
import { CHECK, LATCH } from "./watch-link";

export interface CheckPort {
  checkWallet: (address: string) => Promise<WalletCheck | Extract<Outcome, { status: "problem" }>>;
  looksSecret: (text: string) => boolean;
}

const SHOWN = 4;
const { survey } = __EVIDENCE__;
/** Rounded down, so that it never shows more than is there. */
export const amount = ({ units, code }: Holding) => {
  const whole = (units / 10_000_000n).toLocaleString("en-US");
  const cents = String((units % 10_000_000n) / 100_000n).padStart(2, "0");
  return units < 100_000n ? `less than 0.01 ${code}` : `${whole}${cents === "00" ? "" : `.${cents}`} ${code}`;
};
const wait = (seconds: number) => (seconds >= 7200 ? `${Math.round(seconds / 3600)} hours` : `${Math.round(seconds / 60)} minutes`);

function words({ verdict: v, holdings, smart }: WalletCheck): { title: string; text: string; bad: boolean } {
  if (v.kind === "vault") {
    return v.frozen
      ? { title: "Nothing. It is frozen.", text: "This is a vault from this app, and its panic code was used.", bad: false }
      : { title: `At most ${money(v.atOnceCents)} at once.`, text: `This is a vault from this app. Anything bigger waits ${wait(v.delaySeconds)}, and a panic code stops it.`, bad: false };
  }
  if (v.kind === "latched") {
    return v.frozen
      ? { title: "Nothing. It is frozen.", text: "This wallet has a latch, and someone used it to stop everything.", bad: false }
      : { title: `At most ${money(v.atOnceCents)} at once.`, text: `This wallet has a latch. Anything else waits ${wait(v.delaySeconds)}, and a paper code stops it.`, bad: false };
  }
  if (v.kind === "own-rules") return { title: "Part of it cannot be seen.", text: "This is a smart account with a rule that only its makers can explain. The ledger shows that the rule is there, not what it lets a thief do. Ask them the three questions below.", bad: false };
  if (v.kind === "contract") return { title: "We cannot tell.", text: "This is a contract with its own rules. Ask who made it the three questions below.", bad: false };
  if (v.kind === "locked") return { title: "Nothing.", text: "The keys on this account are not enough to send money, even together.", bad: false };
  if (v.kind === "several-keys") return { title: "Nothing, with one key.", text: `Sending takes ${v.needed} of its ${v.keys} keys. That helps only if they are not all on the same phone, which nobody can see from here.`, bad: false };
  return holdings.length
    ? { title: "Everything. At once.", text: `${smart ? "This is a smart account, but its rules do not change that. " : ""}${v.keys > 1 ? `It has ${v.keys} keys, and one of them can send all this alone, with no limit and no wait.` : "One key can send all this, with no limit and no wait."}`, bad: true }
    : { title: "Everything you put in.", text: `It is empty now. ${smart ? "It is a smart account, but its rules let one" : "One"} key ${smart ? "" : "can "}send whatever arrives, with no limit and no wait.`, bad: true };
}

export function CheckPage({ first, port }: { first: string; port: CheckPort }) {
  const [text, setText] = useState(first);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<WalletCheck | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const turn = useRef(0);

  const check = async (typed: string) => {
    const mine = ++turn.current;
    setFound(null);
    if (port.looksSecret(typed)) {
      setText("");
      history.replaceState(null, "", CHECK);
      return setNotice("That looks like a secret key or a recovery phrase. We removed it and sent it nowhere. Never type it on a website. This page needs only your public address, which starts with G or C.");
    }
    if (!typed.trim()) return setNotice("Paste a Stellar address first.");
    setNotice(null);
    setBusy(true);
    const result = await port.checkWallet(typed);
    if (mine !== turn.current) return;
    setBusy(false);
    if ("verdict" in result) {
      setFound(result);
      history.replaceState(null, "", CHECK + result.address);
    } else setNotice(result.reason === "not-ready" || result.reason === "rpc" ? result.detail : problemText(result));
  };

  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "How much could a thief take?";
    if (first) void check(first);
  }, []);

  const say = found && words(found);
  const rest = found ? found.holdings.length - SHOWN : 0;
  return (
    <>
      <main class="watch rescue check" aria-busy={busy}>
        <p class="eyebrow">Your phone is stolen while it is unlocked. The thief can sign.</p>
        <H1>How much could a thief take from your wallet?</H1>
        <form noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) void check(text); }}>
          <label for="address">Your public Stellar address</label>
          <textarea id="address" rows={2} value={text} spellcheck={false} autocapitalize="characters" autocomplete="off" aria-describedby="address-help"
            onInput={(e) => { setText(e.currentTarget.value); setNotice(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!busy) void check(text); } }} />
          <p id="address-help" class="small">It starts with G or C. We only read the public ledger. Never paste a secret key.</p>
          <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Reading the ledger…" : "Check it"}</button>
        </form>
        <div role="status">
          {notice && <div class="problem"><p>{notice}</p></div>}
          {found && say && (
            <section class={`answer ${say.bad ? "is-bad" : ""}`}>
              <h2>{say.title}</h2>
              <p>{say.text}</p>
              {found.holdings.length > 0 && (
                <>
                  <h3>{say.bad ? "What could leave" : "What is in it"}</h3>
                  <ul>{found.holdings.slice(0, SHOWN).map((h) => <li key={`${h.code}${h.issuer}`}>{amount(h)}</li>)}</ul>
                  {rest > 0 && <p class="small">and {rest} more {rest === 1 ? "asset" : "assets"}</p>}
                </>
              )}
              <p class="small">
                Read from Stellar {found.network} just now. {found.poolShares && "Pool shares are not counted. "}
                {(found.verdict.kind === "one-key" || found.verdict.kind === "several-keys") && "Money inside other apps is not counted. "}
                <a href={found.explorerUrl} target="_blank" rel="noreferrer">See it on the network explorer</a>
              </p>
            </section>
          )}
        </div>
        {found && found.verdict.kind !== "vault" && found.verdict.kind !== "latched" && (
          <section class="three">
            {say?.bad && survey && (
              <p class="lede">You are not alone. We read {survey.readable} smart accounts set up on Stellar mainnet in the week before {new Date(survey.date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. In {survey.oneKey} of them, one key can send everything at once.</p>
            )}
            <h2>Three questions for any wallet</h2>
            <ol class="steps">
              <li>Is there a limit on what one unlocked phone can send?</li>
              <li>Does a big payment wait, and can someone see it waiting?</li>
              <li>Can you stop it without the phone, and get the money back?</li>
            </ol>
            {say?.bad && found.smart && <p class="lede"><a href={LATCH}>There is a fix for a wallet like this one, with one signature. Try it on testnet.</a></p>}
            <p><a href="/">See a vault that answers yes to all three. Try to rob it.</a></p>
          </section>
        )}
      </main>
      <footer class="honesty">
        <p>This page reads public data and gives no financial advice. Our vault is unaudited and runs on testnet only: do not move real money into it.</p>
        <p><a href="/">What is this? Try robbing a vault.</a></p>
      </footer>
    </>
  );
}
