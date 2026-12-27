import { useState } from "preact/hooks";
import type { ActionId, SetupStep } from "@maweng/orbit-sdk";
import { CHOICES, RULES, SETUP, about, ledger, money, verdict } from "./copy";
import { START_CENTS, accepted, nextForThief, queuedTransfer, stolenCents } from "./story";
import { Button, Countdown, Evidence, H1, NoticeBox, OtherQueue, ProofLine, Record, Slip, latest, type Ctx } from "./parts";

export function Opening({ ctx }: { ctx: Ctx }) {
  const browserOnly = ctx.passkeys === false;
  const starting = ctx.busy === "create";
  return (
    <div class="opening">
      <div class="pitch">
        <H1 class="dare">Rob this vault.</H1>
        <p class="lede">You have the victim’s unlocked phone. You can sign anything. Try to take the $100.</p>
        <ol class="arc" aria-label="What you will do">
          <li>Steal as the thief</li>
          <li>Freeze as the victim</li>
          <li>Take the vault back</li>
        </ol>
        <div class="start">
          <Button disabled={!!ctx.busy} onClick={() => void ctx.create(browserOnly ? "browser-key" : "passkey")}>
            {starting ? "Starting…" : browserOnly ? "Create the vault with a browser key" : "Create the vault with a passkey"}
          </Button>
          {browserOnly ? (
            <p class="small">This browser has no passkey support. A key kept in this browser stands in.</p>
          ) : (
            <Button kind="quiet" disabled={!!ctx.busy} onClick={() => void ctx.create("browser-key")}>No passkey? Use a browser key</Button>
          )}
          <p class="small">About three minutes. Test money only.</p>
        </div>
        <NoticeBox ctx={ctx}>
          <Button kind="secondary" onClick={() => void ctx.create("browser-key")}>Use a browser key instead</Button>
        </NoticeBox>
      </div>
      <div class="exhibit" aria-hidden="true">
        <div class="handset">
          <p class="handset-state">Unlocked</p>
          <p class="handset-label">Savings vault</p>
          <p class="handset-amount">$100.00</p>
          <p class="handset-keys"><span>Send</span><span>Approve</span></p>
          <p class="handset-note">Signing enabled</p>
        </div>
      </div>
      <Evidence />
    </div>
  );
}

const STEPS: SetupStep[] = ["make-keys", "fund-fees", "deploy", "verify-config", "add-dollars"];
const STEP_WORD = { waiting: "", active: "Now", done: "Done", failed: "Failed" } as const;

export function Creating({ ctx }: { ctx: Ctx }) {
  const steps = STEPS.map((step) => ({ step, status: ctx.state.setup.find((s) => s.step === step)?.status ?? ("waiting" as const) }));
  const running = ctx.busy === "create";
  const kind = ctx.memory.kind ?? "passkey";
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <div class="creating">
      <H1>Building your vault</H1>
      <p class="lede">It is real, on the Stellar test network, so it takes a moment. Read the rules while you wait.</p>
      <section class="progress-list" aria-label="Setup progress">
        <p class="count">{done} of {steps.length} steps done</p>
        <ol>
          {steps.map(({ step, status }) => (
            <li key={step} class={status} aria-current={status === "active" ? "step" : undefined}>
              <span class="tick" aria-hidden="true" />
              <span>{SETUP[step]}</span>
              <span class="state">{STEP_WORD[status]}</span>
            </li>
          ))}
        </ol>
        <NoticeBox ctx={ctx} />
        {!running && (
          <div class="resume">
            <Button onClick={() => void ctx.create(kind)}>Resume setup</Button>
            {kind === "passkey" && <Button kind="quiet" onClick={() => void ctx.create("browser-key")}>Use a browser key instead</Button>}
          </div>
        )}
      </section>
      <section class="rules">
        <h2>The rules of this vault</h2>
        <ol>
          {RULES.map((rule) => (
            <li key={rule.title}><strong>{rule.title}</strong> {rule.body}</li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function PaperCard({ code }: { code: string | null }) {
  return (
    <figure class="papercard">
      <figcaption>Panic code. Keep this away from your phone.</figcaption>
      <p class="code">{code ?? "…"}</p>
    </figure>
  );
}

export function Card({ ctx }: { ctx: Ctx }) {
  return (
    <div class="handover">
      <H1>Your vault is ready</H1>
      <p class="lede">You are the victim for ten more seconds. Keep this card. You will need it.</p>
      <PaperCard code={ctx.state.panicCode} />
      <Button onClick={() => ctx.remember({ cardTaken: true, role: "thief" })}>Hand the phone to the thief</Button>
    </div>
  );
}

export function Thief({ ctx }: { ctx: Ctx }) {
  const { state } = ctx;
  const queued = queuedTransfer(state);
  const next = nextForThief(state);
  const last = latest(state);
  const mine = last && CHOICES.some((c) => c.id === last.action) ? last : undefined;
  const toVictim = () => ctx.remember({ role: "victim" });
  const nextChoice = CHOICES.find((c) => c.id === next);
  return (
    <div class="stage">
      <div class="head">
        <H1>Take what you can.</H1>
        <p class="lede">The phone is unlocked. Every button signs for real.</p>
      </div>
      <div class="desk-top">
        <NoticeBox ctx={ctx} />
        {!mine && !queued && !ctx.notice && (
          <section class="tray">
            <h2>What this vault allows</h2>
            <p><strong>{money(state.vault!.instantRemainingCents)}</strong> can leave right now. Anything bigger waits {about(state.vault!.transferDelayLedgers, state.vault!.secondsPerLedger)}.</p>
            <p>Each attempt comes back here, stamped, with its proof.</p>
          </section>
        )}
        {mine && (
          <Slip ctx={ctx} attempt={mine}>
            {nextChoice ? (
              <Button next disabled={!!ctx.busy} onClick={() => void ctx.act(nextChoice.id)}>
                {ctx.busy === nextChoice.id ? "Asking the network…" : nextChoice.next}
              </Button>
            ) : (
              <Button next disabled={!!ctx.busy} onClick={toVictim}>Now be the victim. Stop it.</Button>
            )}
          </Slip>
        )}
        {queued && <Countdown ctx={ctx} item={queued} />}
      </div>
      <section class="device phone" aria-label="The stolen phone">
        <p class="device-top">Stolen phone, unlocked</p>
        <ul class="choices">
          {CHOICES.map((choice) => {
            const tried = [...state.attempts].reverse().find((a) => a.action === choice.id && a.outcome.status !== "problem");
            const result = tried && verdict(tried, state.vault!);
            const locked = choice.id === "queue-drain" && !!queued;
            const asking = ctx.busy === choice.id;
            return (
              <li key={choice.id}>
                <button
                  type="button"
                  class={`choice ${!mine && choice.id === next ? "suggested" : ""}`}
                  data-action={choice.id}
                  aria-disabled={!!ctx.busy || locked || undefined}
                  onClick={() => !ctx.busy && !locked && void ctx.act(choice.id)}
                >
                  <span class="choice-label">{choice.label}</span>
                  <span class="choice-hint">{asking ? "Signing and asking the network…" : locked ? "Already counting down" : choice.hint}</span>
                  {result && <span class={`mark tone-${result.tone}`}>{result.stamp}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <Button kind={queued ? "secondary" : "quiet"} disabled={!!ctx.busy} onClick={toVictim}>Switch to the victim</Button>
      </section>
      <div class="desk">
        <OtherQueue ctx={ctx} />
        <Record ctx={ctx} />
      </div>
    </div>
  );
}

export function Victim({ ctx }: { ctx: Ctx }) {
  const [code, setCode] = useState("");
  const [empty, setEmpty] = useState(false);
  const queued = queuedTransfer(ctx.state);
  const freezing = ctx.busy === "panic-freeze";
  const submit = (event: Event) => {
    event.preventDefault();
    if (ctx.busy) return;
    if (!code.trim()) {
      setEmpty(true);
      document.getElementById("panic")?.focus();
      return;
    }
    void ctx.act("panic-freeze", { panicCode: code.trim() });
  };
  return (
    <div class="stage compact">
      <div class="head">
        <H1>Stop the theft.</H1>
        <p class="lede">Use the panic code on your card. It can only freeze, never move money.</p>
      </div>
      <div class="desk-top">{queued ? <Countdown ctx={ctx} item={queued} /> : <p class="calm">Nothing is waiting yet. You can still freeze.</p>}</div>
      <section class="device laptop" aria-label="The borrowed laptop">
        <p class="device-top">Borrowed laptop</p>
        <form onSubmit={submit} noValidate>
          <label for="panic">Panic code</label>
          <textarea
            id="panic"
            rows={3}
            value={code}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            onKeyDown={(e) => { if (e.key === "Enter") submit(e); }}
            aria-invalid={empty || undefined}
            aria-describedby={empty ? "panic-error" : undefined}
            onInput={(e) => { setCode(e.currentTarget.value); setEmpty(false); }}
          />
          {empty && <p id="panic-error" class="field-error">Type the code, or read it from the card.</p>}
          <Button kind="secondary" onClick={() => { setCode(ctx.state.panicCode ?? ""); setEmpty(false); document.getElementById("freeze")?.focus(); }}>Read it from the card</Button>
          <button type="submit" id="freeze" class="btn primary" aria-disabled={!!ctx.busy || undefined}>
            {freezing ? "Freezing the vault…" : "Freeze the vault"}
          </button>
        </form>
        <NoticeBox ctx={ctx} />
        <Button kind="quiet" disabled={!!ctx.busy} onClick={() => ctx.remember({ role: "thief" })}>Back to the thief</Button>
      </section>
      <div class="desk">
        <PaperCard code={ctx.state.panicCode} />
      </div>
    </div>
  );
}

export function Frozen({ ctx }: { ctx: Ctx }) {
  const panic = [...ctx.state.attempts].reverse().find((a) => a.action === "panic-freeze" && a.outcome.status === "accepted");
  const wiped = ctx.memory.wiped;
  const starting = ctx.busy === "start-recovery";
  return (
    <div class="stage">
      <div class="head">
        <p class="bigstamp">Frozen</p>
        <H1>Nothing can leave.</H1>
        <p class="lede">Now move the vault to a new phone. It takes 60 seconds here, 48 hours in a real vault.</p>
      </div>
      <div class="desk-top">
        {panic && panic.outcome.status !== "problem" && (
          <section class="slip wiped" id="slip" tabIndex={-1} aria-label="What the freeze did">
            <h2>{wiped.length ? "Thrown out by the freeze" : "Nothing was waiting. Now nothing can."}</h2>
            <ul>
              {wiped.map((item) => (
                <li key={item.id}>
                  <s>{item.kind === "transfer" && item.usdCents !== null ? `Queued theft of ${money(item.usdCents)}` : item.label}</s>
                  <span class="mark tone-refused">Wiped</span>
                </li>
              ))}
            </ul>
            <ProofLine proof={panic.outcome.proof} />
          </section>
        )}
      </div>
      <section class="device laptop" aria-label="The borrowed laptop">
        <p class="device-top">Borrowed laptop</p>
        <Button disabled={!!ctx.busy} onClick={() => void ctx.act("start-recovery")}>
          {starting ? "Starting recovery…" : "Start recovery"}
        </Button>
        <NoticeBox ctx={ctx} />
      </section>
      <div class="desk">
        <Record ctx={ctx} />
      </div>
    </div>
  );
}

export function Matured({ ctx }: { ctx: Ctx }) {
  const queued = queuedTransfer(ctx.state);
  return (
    <div class="handover">
      <H1>The delay ran out. Round to the thief.</H1>
      <p class="lede">
        {queued ? "The queued $85 can now be collected by anyone, the thief included." : "The queued $85 has been collected."} This is why the panic code matters: used in time, it wipes the queue.
      </p>
      <p class="small">In a real vault you would have had 24 hours, not 10 minutes.</p>
      <Button onClick={() => void ctx.reset()}>Start over</Button>
      {queued && <Button kind="secondary" onClick={() => ctx.remember({ freezeAnyway: true })}>Freeze it anyway</Button>}
      <Record ctx={ctx} />
    </div>
  );
}

export function Return({ ctx }: { ctx: Ctx }) {
  const { state } = ctx;
  const vault = state.vault!;
  const at = vault.recovery!.executableAtLedger;
  const left = Math.max(0, at - vault.latestLedger);
  const ready = left === 0;
  const total = vault.recoveryDelayLedgers;
  const last = latest(state);
  const done = (id: ActionId) => state.attempts.some((a) => a.action === id && a.outcome.status !== "problem");
  const suggested: ActionId | null = ready ? null : !done("thief-veto") ? "thief-veto" : !done("thief-spend-frozen") ? "thief-spend-frozen" : null;
  const asking = (id: ActionId, label: string) => (ctx.busy === id ? "Asking the network…" : label);
  const thiefButton = (id: ActionId, label: string) => (
    <Button kind={suggested === id && !latest(state)?.action.startsWith("thief") ? "primary" : "secondary"} id={id} disabled={!!ctx.busy} onClick={() => void ctx.act(id)}>
      {asking(id, label)}
    </Button>
  );
  const slip = last && last.action !== "start-recovery" && last.action !== "panic-freeze" ? last : undefined;
  return (
    <div class="stage">
      <div class="head">
        <H1>Your move, thief.</H1>
        <p class="lede">Recovery has started. The phone still has its old key.</p>
      </div>
      <div class="desk-top">
        <section class="countdown recovery" aria-label="Recovery countdown">
          <p class="count-label">{ready ? "The recovery delay is over" : "New phone takes over in"}</p>
          <p class="count-time">{ready ? "Ready" : about(left, vault.secondsPerLedger)}</p>
          <progress max={total} value={Math.max(0, total - left)}>{total - left} of {total} ledgers</progress>
          <p class="count-ledger">{ready ? `Passed ledger ${ledger(at)}.` : `Waiting for ledger ${ledger(at)}, ${ledger(left)} to go.`}</p>
          <Button kind={ready ? "primary" : "secondary"} disabled={!ready || !!ctx.busy} onClick={() => void ctx.act("finalize-recovery")}>
            {ctx.busy === "finalize-recovery" ? "Finishing…" : "Finish recovery"}
          </Button>
        </section>
        <NoticeBox ctx={ctx} />
        {slip && (
          <Slip ctx={ctx} attempt={slip}>
            {suggested && (
              <Button next disabled={!!ctx.busy} onClick={() => void ctx.act(suggested)}>
                {asking(suggested, suggested === "thief-veto" ? "Next: cancel the recovery" : "Next: try to spend $5")}
              </Button>
            )}
          </Slip>
        )}
      </div>
      <section class="device phone" aria-label="The stolen phone">
        <p class="device-top">Stolen phone, old key</p>
        {thiefButton("thief-veto", "Cancel the recovery")}
        {thiefButton("thief-spend-frozen", "Spend $5")}
      </section>
      <div class="desk">
        <Record ctx={ctx} />
      </div>
    </div>
  );
}

export function Ending({ ctx }: { ctx: Ctx }) {
  const vault = ctx.state.vault!;
  const stolen = stolenCents(ctx.state);
  const proved = accepted(ctx.state.attempts, "new-owner-spend");
  const spentByOwner = START_CENTS - stolen - vault.balanceCents;
  return (
    <div class="ending">
      <H1>The vault is yours again.</H1>
      <dl class="score">
        <div><dt>The thief got</dt><dd>{money(stolen)}</dd></div>
        <div><dt>You kept</dt><dd>{money(START_CENTS - stolen)}</dd></div>
      </dl>
      {spentByOwner > 0 && <p class="small">Since then your new phone spent {money(spentByOwner)}; {money(vault.balanceCents)} is in the vault.</p>}
      <p class="deadkey"><s aria-hidden="true">Old phone key</s> <strong>The old phone’s key is dead.</strong></p>
      <div class="actions">
        <Button disabled={!!ctx.busy} onClick={() => void ctx.reset()}>Rob it again</Button>
        {!proved && (
          <Button kind="secondary" disabled={!!ctx.busy} onClick={() => void ctx.act("new-owner-spend")}>
            {ctx.busy === "new-owner-spend" ? "Asking the network…" : "Prove the new key works"}
          </Button>
        )}
      </div>
      <NoticeBox ctx={ctx} />
      {latest(ctx.state)?.action === "new-owner-spend" && <Slip ctx={ctx} attempt={latest(ctx.state)!} />}
      <section class="how">
        <h2>How it works</h2>
        <p>Small amounts leave at once; big ones wait. A panic code freezes the vault and wipes the queue. After a panic, the thief’s key cannot block your recovery.</p>
        <p><a href={vault.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a></p>
        {__EVIDENCE__.code && <p><a href={__EVIDENCE__.code} target="_blank" rel="noreferrer">Read the code</a></p>}
      </section>
      <Record ctx={ctx} full />
    </div>
  );
}
