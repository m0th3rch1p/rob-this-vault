import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { ActionId, Attempt, EngineState, OwnerKind, Proof, QueueItem } from "@rob-this-vault/sdk";
import { about, itemLabel, ledger, money, title, verdict } from "./copy";
import { PROOF, watchLink } from "./watch-link";
import type { Memory, Scene } from "./story";

export interface Notice {
  title: string;
  text: string;
  detail: string;
  retry: (() => void) | null;
}

export interface Ctx {
  state: EngineState;
  scene: Scene;
  memory: Memory & { kind?: OwnerKind };
  busy: ActionId | "create" | null;
  notice: Notice | null;
  passkeys: boolean | null;
  act: (action: ActionId, input?: { panicCode?: string }) => Promise<void>;
  create: (kind: OwnerKind) => Promise<void>;
  reset: () => Promise<void>;
  remember: (patch: Partial<Memory>) => void;
  /** The action sent to the network that has no answer yet. */
  asking: ActionId | null;
}

export function H1({ children, class: cls }: { children: ComponentChildren; class?: string }) {
  return <h1 tabIndex={-1} class={cls}>{children}</h1>;
}

/** The line above a headline. Most people come to a page from a link, so it says first what this is. */
export function Eyebrow({ children }: { children: ComponentChildren }) {
  return <p class="eyebrow"><a class="name" href="/">Rob This Vault</a> {children}</p>;
}

/** Busy buttons stay focusable (aria-disabled) so keyboard users keep their place. */
export function Button(props: {
  children: ComponentChildren;
  onClick: () => void;
  kind?: "primary" | "secondary" | "quiet";
  disabled?: boolean;
  next?: boolean;
  id?: string;
}) {
  return (
    <button
      type="button"
      id={props.id}
      class={`btn ${props.kind ?? "primary"}`}
      aria-disabled={props.disabled || undefined}
      data-next={props.next || undefined}
      onClick={() => !props.disabled && props.onClick()}
    >
      {props.children}
    </button>
  );
}

export function Bar({ ctx }: { ctx: Ctx }) {
  const vault = ctx.state.vault!;
  const thief = ["thief", "return", "matured", "lost"].includes(ctx.scene);
  const [who, where] = ctx.scene === "card" ? ["You", "your phone"] : thief ? ["Thief", "stolen phone"] : ["Victim", "borrowed laptop"];
  const status = vault.originalOwnerRevoked ? "Recovered" : vault.freeze === "none" && !vault.recovery ? "Not frozen" : "Frozen";
  return (
    <header class="bar">
      <p class="who">
        <span class="where">{where}</span> <span class="role">{who}</span>
      </p>
      <p class="balance">
        <span class="label">In the vault</span> <span class="amount">{money(vault.balanceCents)}</span>
      </p>
      <p class={`status ${status === "Frozen" ? "cold" : ""}`}>
        <span class="label">Vault</span> <span class="value">{status}</span>
      </p>
    </header>
  );
}

export function ProofLine({ proof }: { proof: Proof }) {
  if (proof.kind === "ledger") {
    return (
      <p class="proof">
        <a href={proof.url} target="_blank" rel="noreferrer">{proof.succeeded ? "See the transaction" : "See the refused transaction"}</a>{" "}
        <span class="hash">{proof.hash.slice(0, 8)}…{proof.hash.slice(-4)}</span>
      </p>
    );
  }
  return (
    <p class="proof">
      Refused by the network before the ledger (checked at ledger {ledger(proof.ledger)}). Nothing was recorded, so there is no transaction to open.
    </p>
  );
}

export function Details({ attempt }: { attempt: Attempt }) {
  const outcome = attempt.outcome;
  if (outcome.status === "problem") return null;
  return (
    <details class="tech">
      <summary>Technical details</summary>
      <dl>
        <dt>Attempt</dt>
        <dd>{attempt.action}</dd>
        {outcome.status === "refused" && (
          <>
            <dt>Contract error</dt>
            <dd>#{outcome.code} {outcome.name}</dd>
          </>
        )}
        {outcome.status === "accepted" && (
          <>
            <dt>Fees paid by</dt>
            <dd class="break">{outcome.sponsoredBy}</dd>
          </>
        )}
        {outcome.proof.kind === "ledger" && (
          <>
            <dt>Transaction</dt>
            <dd class="break">{outcome.proof.hash}</dd>
          </>
        )}
      </dl>
    </details>
  );
}

export const latest = (state: EngineState) => [...state.attempts].reverse().find((a) => a.outcome.status !== "problem");

/** What is being tried right now, until the network has answered. */
export function Asking({ action }: { action: ActionId }) {
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    const since = Date.now();
    const timer = setInterval(() => setWaited(Math.round((Date.now() - since) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section class="slip asking" id="asking" data-asking={action} tabIndex={-1} aria-labelledby="asking-title">
      <h2 id="asking-title">{title(action)}</h2>
      <p class="stamp">Asking…</p>
      <p class="meaning">Signed. Waiting for the network to say yes or no.</p>
      <p class="waited">Usually a few seconds. <span aria-hidden="true">{waited} s so far.</span></p>
    </section>
  );
}

/** The physical result of one attempt: what was tried, the stamp, what it means, the proof. */
export function Slip({ ctx, attempt, children }: { ctx: Ctx; attempt: Attempt; children?: ComponentChildren }) {
  const result = verdict(attempt, ctx.state.vault!);
  if (!result || attempt.outcome.status === "problem") return null;
  return (
    <section class={`slip result tone-${result.tone}`} id="slip" data-attempt={attempt.action} tabIndex={-1} aria-labelledby="slip-title" key={attempt.id}>
      <h2 id="slip-title">{title(attempt.action)}</h2>
      <p class="stamp">{result.stamp}</p>
      <p class="meaning">{result.sentence}</p>
      {children}
      <ProofLine proof={attempt.outcome.proof} />
      <Details attempt={attempt} />
    </section>
  );
}

export function NoticeBox({ ctx, children }: { ctx: Ctx; children?: ComponentChildren }) {
  const notice = ctx.notice;
  if (!notice) return null;
  return (
    <div class="problem">
      <h2>{notice.title}</h2>
      <p>{notice.text}</p>
      {notice.retry && <Button kind="secondary" onClick={notice.retry}>Try again</Button>}
      {children}
      {notice.detail && (
        <details class="tech">
          <summary>Technical details</summary>
          <p class="break">{notice.detail}</p>
        </details>
      )}
    </div>
  );
}

/** The queued theft, counting down in real ledgers. */
export function Countdown({ ctx, item, share }: { ctx: Ctx; item: QueueItem; share?: boolean }) {
  const vault = ctx.state.vault!;
  const left = Math.max(0, item.executableAtLedger - vault.latestLedger);
  const total = vault.transferDelayLedgers;
  return (
    <section class="countdown" aria-label="Queued theft">
      <p class="count-label">{item.usdCents === null ? itemLabel(item.label) : `${money(item.usdCents)} is counting down`}</p>
      <p class="count-time">{about(left, vault.secondsPerLedger)}</p>
      <progress max={total} value={Math.max(0, total - left)}>{total - left} of {total} ledgers</progress>
      <p class="count-ledger">Leaves at ledger {ledger(item.executableAtLedger)}. {ledger(left)} to go.</p>
      {share && <p><a class="sister" href={watchLink(vault.address)} target="_blank" rel="noreferrer">What your sister sees (opens a new tab)</a></p>}
    </section>
  );
}

export function OtherQueue({ ctx }: { ctx: Ctx }) {
  const vault = ctx.state.vault!;
  const items = vault.queue.filter((item) => item.kind === "change");
  if (!items.length) return null;
  return (
    <section class="pending">
      <h2>{vault.queue.length > items.length ? "Also waiting" : "Waiting"}</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span>{itemLabel(item.label)}</span>
            <span class="when">in {about(Math.max(0, item.executableAtLedger - vault.latestLedger), vault.secondsPerLedger)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Record({ ctx, full }: { ctx: Ctx; full?: boolean }) {
  const list = ctx.state.attempts.filter((a) => a.outcome.status !== "problem");
  if (!list.length) return null;
  return (
    <section class="record">
      <h2>{full ? "Everything that happened" : "So far"}</h2>
      <ol>
        {(full ? list : [...list].reverse()).map((attempt) => {
          const outcome = attempt.outcome;
          if (outcome.status === "problem") return null;
          const result = verdict(attempt, ctx.state.vault!);
          const stamp = attempt.action === "panic-freeze" && outcome.status === "refused" ? "No effect" : result?.stamp;
          return (
            <li key={attempt.id}>
              <span class="what">{title(attempt.action)}</span>
              <span class={`mark tone-${result?.tone}`}>{stamp}</span>
              {outcome.proof.kind === "ledger" ? (
                <a href={outcome.proof.url} target="_blank" rel="noreferrer" aria-label={`Transaction for ${title(attempt.action)}`}>Transaction</a>
              ) : (
                <span class="quiet">No transaction: stopped before the ledger</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function Evidence() {
  const { code, links, highlights, robberies, spot, latch, open } = __EVIDENCE__;
  return (
    <section class="evidence">
      <h2>{highlights.length ? `It has already happened on ${open ? "Stellar’s main network" : "the test network"}` : "Check it yourself"}</h2>
      {highlights.length > 0 && (
        <ul class="highlights">
          {highlights.map((item) => (
            <li key={item.url}>
              <a href={item.url} target="_blank" rel="noreferrer">
                <span class={`mark tone-${item.tone}`}>{item.stamp}</span> <span>{item.label}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {highlights.length > 0 && (
        <div class="ways">
          <a class="btn secondary" href={PROOF}>Check all of it in your browser</a>
          <p class="small">Half a minute. It asks Stellar’s own servers.</p>
        </div>
      )}
      {code && robberies && spot && latch && (
        <p>{open ? "On the test network we robbed" : "We also robbed"} {robberies} vaults by script, searched {spot.rounds} payments for the hidden alarm, and robbed copies of {latch.held} real wallets from mainnet. <a href={`${code}#how-it-is-tested`} target="_blank" rel="noreferrer">How it is tested</a></p>
      )}
      {links.length || code ? (
        <ul class="links">
          {links.map((link) => (
            <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.label}</a></li>
          ))}
          {code && <li><a href={code} target="_blank" rel="noreferrer">Source code</a></li>}
        </ul>
      ) : (
        !highlights.length && <p>Every attempt you make ends with a link to the public test network explorer.</p>
      )}
    </section>
  );
}

export function Footer({ ctx }: { ctx: Ctx }) {
  const [confirming, setConfirming] = useState(false);
  const { code, production } = __EVIDENCE__;
  return (
    <footer class="honesty">
      <p>Unaudited. A vault that you make here is on Stellar testnet, with test dollars and short waits: 10 minutes and 60 seconds. In a real vault they are 24 and 48 hours.{production && <> <a href={production} target="_blank" rel="noreferrer">See one with real delays</a>.</>}</p>
      <p>Test keys are stored in this browser.</p>
      {code && <p><a href={code} target="_blank" rel="noreferrer">Source code</a></p>}
      {ctx.state.phase !== "empty" && ctx.scene !== "ending" && (
        confirming ? (
          <p class="confirm">
            Forget this vault and its keys?{" "}
            <Button kind="quiet" onClick={() => { setConfirming(false); void ctx.reset(); }}>Yes, start over</Button>
            <Button kind="quiet" onClick={() => setConfirming(false)}>Keep it</Button>
          </p>
        ) : (
          <p><Button kind="quiet" disabled={!!ctx.busy} onClick={() => setConfirming(true)}>Start over</Button></p>
        )
      )}
    </footer>
  );
}
