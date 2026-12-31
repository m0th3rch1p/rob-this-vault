// "Check it yourself": every claim that `./demo.sh verify` checks, looked up on the public ledger by the reader's own browser.
import { useEffect, useState } from "preact/hooks";
import type { Part } from "../../scripts/checks";
import { Button, Eyebrow, H1 } from "./parts";

interface Found { claim: string; holds: boolean; detail: string; url?: string }
interface Asked extends Part { state: "asking" | "done" | "stuck"; found: Found[] }

const { code } = __EVIDENCE__;

export function ProofPage({ load }: { load: () => Promise<Part[]> }) {
  const [parts, setParts] = useState<Asked[]>([]);
  const [lost, setLost] = useState(false);

  const change = (i: number, patch: (old: Asked) => Partial<Asked>) => setParts((all) => all.map((one, at) => (at === i ? { ...one, ...patch(one) } : one)));
  const ask = async ({ run }: Part, i: number) => {
    change(i, () => ({ state: "asking", found: [] }));
    try {
      await run((claim, holds, detail = "", url) => change(i, ({ found }) => ({ found: [...found, { claim, holds, detail, url }] })));
      change(i, () => ({ state: "done" }));
    } catch {
      change(i, () => ({ state: "stuck" }));
    }
  };
  const start = async () => {
    setLost(false);
    try {
      const all = await load();
      setParts(all.map((part) => ({ ...part, state: "asking", found: [] })));
      // They do not depend on each other. The checks themselves see to it that no server is asked too much at once.
      all.forEach((part, i) => void ask(part, i));
    } catch {
      setLost(true);
    }
  };
  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "Check it yourself";
    void start();
  }, []);

  const found = parts.flatMap((part) => part.found);
  const holds = found.filter((one) => one.holds).length;
  const wrong = found.length - holds;
  const count = (state: Asked["state"]) => parts.filter((part) => part.state === state).length;
  const asking = !lost && (!parts.length || count("asking") > 0);
  const stuck = !asking && count("stuck") > 0;
  const titles = [...new Set(parts.map((part) => part.about))];
  const half = Math.ceil(titles.length / 2);
  return (
    <>
      <main class="watch proof-page" aria-busy={asking}>
        <Eyebrow>Half a minute. Nothing to install.</Eyebrow>
        <H1>Check it yourself</H1>
        <p class="lede">What we claim is on Stellar’s public ledger. Your browser now asks Stellar’s own servers about it, claim by claim. It sends no payment and needs no key of yours.</p>
        {parts.length > 0 && (
          <div class="tally">
            <p><strong>{asking || stuck ? holds : `${holds} of ${found.length}`}</strong> claims hold{(asking || stuck) && " so far"}</p>
            <progress max={parts.length} value={count("done")} aria-label="Asked so far" />
          </div>
        )}
        <div role="status">
          {asking ? <p>Asking Stellar’s servers…</p>
            : wrong ? <div class="problem"><p>{wrong} {wrong === 1 ? "claim does" : "claims do"} not hold. {wrong === 1 ? "It is" : "They are"} marked below.</p></div>
            : !stuck && !lost && <p>Everything we claim here is on the ledger.</p>}
          {stuck && <div class="problem"><p>For the rest there was no answer from Stellar’s servers.</p></div>}
          {lost && <div class="problem"><p>The list of claims did not load.</p></div>}
        </div>
        {stuck && <Button kind="secondary" onClick={() => { for (const [i, part] of parts.entries()) if (part.state === "stuck") void ask(part, i); }}>Ask again</Button>}
        {lost && <Button kind="secondary" onClick={() => void start()}>Try again</Button>}
        <div class="sides">
          {[titles.slice(0, half), titles.slice(half)].map((side, i) => (
            <div key={i}>{side.map((about) => <Claims key={about} about={about} parts={parts.filter((part) => part.about === about)} />)}</div>
          ))}
        </div>
        <section class="three">
          <h2>You do not have to trust this page</h2>
          <p>We wrote it, so it could lie to you. Lines with a link open an explorer that is not ours. {code
            ? <>And <a href={`${code}/blob/main/scripts/checks.ts`} target="_blank" rel="noreferrer">the program that checks</a> is short: read it, or run the same in a terminal with <code>./demo.sh verify</code>.</>
            : "In a terminal, ./demo.sh verify does the same."}</p>
        </section>
      </main>
      <footer class="honesty">
        <p>Unaudited. Do not put real money in it.</p>
        <p><a href="/">What is this?</a></p>
      </footer>
    </>
  );
}

function Claims({ about, parts }: { about: string; parts: Asked[] }) {
  const waiting = parts.some((part) => part.state === "asking");
  return (
    <section class="progress-list claims">
      <h2>{about}</h2>
      <ul>
        {parts.flatMap((part) => part.found).map(({ claim, holds, detail, url }) => (
          <li key={claim} class={holds ? "done" : "failed"}>
            <span class="tick" aria-hidden="true" />
            <div>
              <p>{holds ? <span class="sr">Holds: </span> : <strong class="tone-refused">Does not hold: </strong>}{claim}</p>
              {detail && <p class="small">{detail}</p>}
            </div>
            {url && <a class="state" href={url} target="_blank" rel="noreferrer" aria-label={`See it: ${claim}`}>See it</a>}
          </li>
        ))}
        {waiting && <li class="active"><span class="tick" aria-hidden="true" /><div><p>Asking…</p></div></li>}
        {!waiting && parts.some((part) => part.state === "stuck") && <li><span class="tick" aria-hidden="true" /><div><p>No answer</p></div></li>}
      </ul>
    </section>
  );
}
