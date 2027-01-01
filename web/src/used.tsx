// What an ordinary account signed while nobody typed a PIN: for the helper, who can ask whether that was the owner.
import { useEffect, useState } from "preact/hooks";
import type { Heard, Use } from "@rob-this-vault/sdk";
import { Button } from "./parts";

const EVERY = "orbit-every:";
const SEEN = "orbit-seen:";
const SHOWN = 5;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: it lasts as long as the page is open */
  }
}

export interface Used {
  /** Nobody has said yet who that was. */
  news: Use[];
  before: Use[];
  /** Whether this helper wants to be told. */
  every: boolean;
  setEvery(on: boolean): void;
  wasOwner(): void;
}

/**
 * `heard`: the last answer. What was there when this browser first read the whole list is no news: it can be from before
 * there was a PIN at all. Both times are the ledger's, so a wrong clock here changes nothing.
 */
export function useUsed(address: string, heard: Extract<Heard, { status: "ok" }> | null): Used {
  const [every, setEvery] = useState(() => read(EVERY + address) !== "no");
  const [seen, setSeen] = useState<number | null>(() => (read(SEEN + address) === null ? null : Number(read(SEEN + address))));
  const uses = heard?.withoutPin ?? [];
  const all = () => {
    const last = uses[0]?.at ?? 0;
    keep(SEEN + address, String(last));
    setSeen(last);
  };
  useEffect(() => {
    if (seen === null && heard && !heard.behind) all();
  }, [heard]);
  const isNews = ({ at }: Use) => every && seen !== null && at > seen;
  return {
    news: uses.filter(isNews), before: uses.filter((use) => !isNews(use)), every, wasOwner: all,
    setEvery(on) {
      keep(EVERY + address, on ? "yes" : "no");
      setEvery(on);
    },
  };
}

const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const Uses = ({ uses }: { uses: Use[] }) => (
  <ul class="heard">
    {uses.slice(0, SHOWN).map(({ hash, url, at }) => <li key={hash}>{when(at)}: <a href={url} target="_blank" rel="noreferrer">what was signed</a></li>)}
    {uses.length > SHOWN && <li>And {uses.length - SHOWN} more before that.</li>}
  </ul>
);

export const WasIt = ({ news, wasOwner }: Used) => (
  <section class="leaving">
    <p class="ask">Was it the owner?</p>
    <p>This wallet signed something, and nobody had typed a PIN for it. It can be the owner, who used the wallet itself. It can also be somebody who has their phone, or their secret words.</p>
    <ol class="advice">
      <li><strong>Call the owner about something ordinary.</strong> Say nothing about the wallet: somebody may be listening.</li>
      <li>If they do not answer, or something is wrong, think where they could be. Call someone who is near, or the police.</li>
    </ol>
    <Uses uses={news} />
    <Button kind="secondary" onClick={wasOwner}>It was the owner</Button>
  </section>
);
