// "Which one is calling for help?" Two recorded payments of one vault, as the public ledger shows them. The page is not
// told the answer: after the pick it works out both numbers again, with the key that shows the alarms of this vault.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { STROOPS_PER_CENT, TESTNET, encodeInvocation, fromHex, hiddenNonce, vaultCalls } from "@maweng/orbit-sdk";
import { bytesOf, ledger, money } from "./copy";
import { Button, H1 } from "./parts";
import { FORCED } from "./watch-link";

type Spot = NonNullable<typeof __EVIDENCE__.spot>;
const CENTS = 8500;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const time = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });

/** The number that the phone picks for the same payment after the alarm PIN. */
export const alarmNumber = ({ vault, sight, to }: Spot["games"][number], until: number): bigint => hiddenNonce(fromHex(sight), TESTNET.passphrase, {
  address: vault, expirationLedger: until,
  invocation: encodeInvocation(vaultCalls(vault).queueTransfer(TESTNET.dollar.contract, to, BigInt(CENTS) * STROOPS_PER_CENT)),
});

export function SpotPage({ spot }: { spot: Spot }) {
  const [at, setAt] = useState(() => Math.floor(Math.random() * spot.games.length));
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState({ played: 0, right: 0 });
  const game = spot.games[at]!;
  const worked = picked === null ? null : game.payments.map((p) => alarmNumber(game, p.until));
  const calls = (i: number) => worked?.[i] === BigInt(game.payments[i]!.number);

  const screen = `${at}.${picked}`;
  const last = useRef(screen);
  // Before the new screen is painted, so that it never shows half way down.
  useLayoutEffect(() => {
    document.documentElement.dataset.time = "night";
    document.title = "Which one is calling for help?";
    if (last.current === screen) return;
    last.current = screen;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [screen]);

  const pick = (i: number) => {
    setPicked(i);
    setScore(({ played, right }) => ({ played: played + 1, right: right + Number(alarmNumber(game, game.payments[i]!.until) === BigInt(game.payments[i]!.number)) }));
  };
  const again = () => {
    setAt((at + 1) % spot.games.length);
    setPicked(null);
  };

  return (
    <>
      <main class="spot">
        {picked === null ? (
          <>
            <p class="eyebrow">20 seconds. No wallet needed.</p>
            <H1>Which one is calling for help?</H1>
            <p class="lede">Two real payments from one savings vault, on Stellar’s test network. One was made with the normal PIN. The other was made with the alarm PIN, for when somebody forces you to pay. This is what everyone can see.</p>
          </>
        ) : (
          <>
            <p class="eyebrow">You picked payment {picked + 1}.</p>
            <H1>{calls(picked) ? "Yes. But that was luck." : "No. It was the other one."}</H1>
            <p class="lede">The alarm is the random number. The phone worked it out from the payment and a secret key. Your sister’s phone has the same key, gets the same number, and rings. To everyone else it is one more random number.</p>
          </>
        )}
        <div class="two">
          {game.payments.map((p, i) => (
            <section key={p.tx} class={`slip payment ${calls(i) ? "calls" : ""}`} aria-labelledby={`payment-${i + 1}`}>
              <h2 id={`payment-${i + 1}`}>Payment {i + 1}</h2>
              {worked && <p class="stamp">{calls(i) ? "Calls for help" : "Ordinary"}</p>}
              <dl>
                <div><dt>Amount</dt><dd>{money(CENTS)}</dd></div>
                <div><dt>To</dt><dd>{short(game.to)}</dd></div>
                <div><dt>Sent</dt><dd>{time(p.at)}</dd></div>
                <div><dt>Good until ledger</dt><dd>{ledger(p.until)}</dd></div>
                <div class="number"><dt>Random number</dt><dd>{bytesOf(p.number)}</dd></div>
                {worked && <div class="number"><dt>What the key gives</dt><dd>{bytesOf(worked[i]!)}</dd></div>}
              </dl>
              {!worked && <Button kind="secondary" onClick={() => pick(i)}>Payment {i + 1} calls for help</Button>}
              <p class="proof"><a href={`${TESTNET.explorer}/tx/${p.tx}`} target="_blank" rel="noreferrer">See it on the public ledger<span class="sr">: payment {i + 1}</span></a></p>
            </section>
          ))}
        </div>
        {worked && (
          <>
            <p class="lede">We also asked a program. It looked at {spot.rounds} payments like these, and at {spot.details} details of each. It was right {spot.right} times. A coin is right about {spot.rounds / 2} times.</p>
            <div class="actions">
              <a class="btn primary" href={FORCED}>Now they make you pay</a>
              <Button kind="secondary" onClick={again}>Two other payments</Button>
            </div>
            {score.played > 1 && <p>You were right {score.right} of {score.played} times.</p>}
            <p class="small">Nobody told this page the answer. Your browser worked out both numbers just now, with the key of this test vault. We made that key public so that you can check us{__EVIDENCE__.code && <>: <a href={`${__EVIDENCE__.code}/blob/main/docs/HIDDEN-ALARM.md`} target="_blank" rel="noreferrer">how it works</a></>}.</p>
          </>
        )}
      </main>
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited.</p>
        <p><a href="/">What is this? Try robbing a vault.</a></p>
      </footer>
    </>
  );
}
