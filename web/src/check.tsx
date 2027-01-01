// "How much could a thief take from your wallet?" Public data only; this page never asks for a secret.
import { useEffect, useRef, useState } from "preact/hooks";
import { amount, explain, type Outcome, type WalletCheck } from "@rob-this-vault/sdk";
import { ledger, problemText } from "./copy";
import { EXAMPLES } from "./examples";
import { Button, Eyebrow, H1 } from "./parts";
import { CHECK, LATCH, ROB, SEND } from "./watch-link";

export interface CheckPort {
  checkWallet: (address: string, where?: { only: "testnet" }) => Promise<WalletCheck | Extract<Outcome, { status: "problem" }>>;
  looksSecret: (text: string) => boolean;
}

const SHOWN = 4;
const { census } = __EVIDENCE__;
export function CheckPage({ first, port }: { first: string; port: CheckPort }) {
  const [text, setText] = useState(first);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<WalletCheck | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const turn = useRef(0);

  const check = async (typed: string, where?: { only: "testnet" }) => {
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
    const result = await port.checkWallet(typed, where);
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

  const say = found && explain(found);
  const rest = found ? found.holdings.length - SHOWN : 0;
  return (
    <>
      <main class="watch rescue check" aria-busy={busy}>
        <Eyebrow>Your phone is stolen while it is unlocked. The thief can sign.</Eyebrow>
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
        <section class="examples" aria-labelledby="examples">
          <h2 id="examples">Or look at one of our test wallets</h2>
          {EXAMPLES.filter((e) => e.address !== found?.address).map((e) => (
            <Button key={e.address} kind="quiet" onClick={() => { setText(e.address); void check(e.address, { only: "testnet" }); }}>{e.name}</Button>
          ))}
        </section>
        {found && found.verdict.kind !== "vault" && found.verdict.kind !== "latched" && (
          <section class="three">
            {say?.bad && census && (
              <p class="lede">You are not alone. On {new Date(census.date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} we counted all {ledger(census.wallets)} smart wallets on Stellar’s main network, and could read the rules of {ledger(census.readable)}. In all but {census.readable - census.oneKey} of those, one key can send everything at once.</p>
            )}
            <h2>Three questions for any wallet</h2>
            <ol class="steps">
              <li>Is there a limit on what one unlocked phone can send?</li>
              <li>Does a big payment wait, and can someone see it waiting?</li>
              <li>Can you stop it without the phone, and get the money back?</li>
            </ol>
            {say?.fix && <p class="lede"><a href={LATCH}>{say.fix} Try it on testnet.</a></p>}
            {found.address.startsWith("G") && <p class="lede"><a href={SEND}>Pay from this account with an alarm PIN.</a> It does not hold the money back, but somebody gets to know, even when nobody typed a PIN.</p>}
            <p><a href={`/${ROB}`}>See a vault that answers yes to all three. Try to rob it.</a></p>
          </section>
        )}
      </main>
      <footer class="honesty">
        <p>This page reads public data and gives no financial advice. Our vault is unaudited: do not move real money into it.</p>
        <p><a href="/">What is this?</a></p>
      </footer>
    </>
  );
}
