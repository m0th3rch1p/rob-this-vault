// "Which one is calling for help?" Two recorded payments of one vault, as the public ledger shows them. The page is not
// told the answer: after the pick it reads both numbers, with the alarm key of this vault.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { STROOPS_PER_CENT, TESTNET, alarmSight, carriesAlarm, encodeInvocation, fromHex, mapLink, placeIn, placeText, sc, vaultCalls, type Place } from "@rob-this-vault/sdk";
import { bytesOf, ledger, money } from "./copy";
import { Button, Eyebrow, H1 } from "./parts";
import { FORCED } from "./watch-link";

type Spot = NonNullable<typeof __EVIDENCE__.spot>;
const CENTS = 8500;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const time = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });

/** What the vault's key reads in the number of a payment. */
function readWith({ vault, key, to }: Spot["games"][number], { until, number }: { until: number; number: string }): { alarm: boolean; place: Place | null } {
  const entry = {
    credentials: { version: 1 as const, address: vault, nonce: BigInt(number), signatureExpirationLedger: until, signature: sc.void() },
    invocation: encodeInvocation(vaultCalls(vault).queueTransfer(TESTNET.dollar.contract, to, BigInt(CENTS) * STROOPS_PER_CENT)),
  };
  return { alarm: carriesAlarm(alarmSight(fromHex(key)), TESTNET.passphrase, entry), place: placeIn(fromHex(key), TESTNET.passphrase, entry) };
}

export function SpotPage({ spot }: { spot: Spot }) {
  const [at, setAt] = useState(() => Math.floor(Math.random() * spot.games.length));
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState({ played: 0, right: 0 });
  const game = spot.games[at]!;
  const read = picked === null ? null : game.payments.map((p) => readWith(game, p));
  const calls = (i: number) => !!read?.[i]?.alarm;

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
    const right = Number(readWith(game, game.payments[i]!).alarm);
    setScore((old) => ({ played: old.played + 1, right: old.right + right }));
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
            <Eyebrow>20 seconds. No wallet needed.</Eyebrow>
            <H1>Which one is calling for help?</H1>
            <p class="lede">Two real payments from one savings vault, on Stellar’s test network. One was made with the normal PIN. The other was made with the alarm PIN, for when somebody forces you to pay. This is what everyone can see.</p>
          </>
        ) : (
          <>
            <Eyebrow>You picked payment {picked + 1}.</Eyebrow>
            <H1>{calls(picked) ? "Yes. But that was luck." : "No. It was the other one."}</H1>
            <p class="lede">The alarm is inside the random number, and so is the place of the phone. Your sister’s phone has the key: it rings, and shows her where you are. To everyone else it is one more random number.</p>
          </>
        )}
        <div class="two">
          {game.payments.map((p, i) => (
            <section key={p.tx} class={`slip payment ${calls(i) ? "calls" : ""}`} aria-labelledby={`payment-${i + 1}`}>
              <h2 id={`payment-${i + 1}`}>Payment {i + 1}</h2>
              {read && <p class="stamp">{calls(i) ? "Calls for help" : "Ordinary"}</p>}
              <dl>
                <div><dt>Amount</dt><dd>{money(CENTS)}</dd></div>
                <div><dt>To</dt><dd>{short(game.to)}</dd></div>
                <div><dt>Sent</dt><dd>{time(p.at)}</dd></div>
                <div><dt>Good until ledger</dt><dd>{ledger(p.until)}</dd></div>
                <div class="number"><dt>Random number</dt><dd>{bytesOf(p.number)}</dd></div>
                {read && <div class="number"><dt>What the key reads</dt><dd>{read[i]!.alarm ? <>Help! {read[i]!.place && <a href={mapLink(read[i]!.place!)} target="_blank" rel="noreferrer">I am at {placeText(read[i]!.place!)}</a>}</> : "Nothing"}</dd></div>}
              </dl>
              {!read && <Button kind="secondary" onClick={() => pick(i)}>Payment {i + 1} calls for help</Button>}
              <p class="proof"><a href={`${TESTNET.explorer}/tx/${p.tx}`} target="_blank" rel="noreferrer">See it on the public ledger<span class="sr">: payment {i + 1}</span></a></p>
            </section>
          ))}
        </div>
        {read && (
          <>
            <p class="lede">We also asked a program. It looked at {spot.rounds} payments like these, and compared {spot.details} things about each, from its fee to its last byte. It was right {spot.right} times. {spot.right > spot.high ? "" : `When we swapped the answers at random, it was right up to ${spot.high} times. So it found nothing.`}</p>
            <div class="actions">
              <a class="btn primary" href={FORCED}>Now they make you pay</a>
              <Button kind="secondary" onClick={again}>Two other payments</Button>
            </div>
            {score.played > 1 && <p>You were right {score.right} of {score.played} times.</p>}
            <p class="small">Nobody told this page the answer. Your browser read both numbers just now, with the key of this test vault. We put this vault’s phone at {game.name}: tap the place to compare. The key is public so that you can check us{__EVIDENCE__.code && <>: <a href={`${__EVIDENCE__.code}/blob/main/docs/HIDDEN-ALARM.md`} target="_blank" rel="noreferrer">how it works</a></>}.</p>
          </>
        )}
      </main>
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited.</p>
        <p><a href="/">What is this?</a></p>
      </footer>
    </>
  );
}
