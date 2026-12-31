import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { ActionId, EngineState, SetupStep } from "@rob-this-vault/sdk";
import { CodeField } from "./code-field";
import { CopyButton } from "./copy-link";
import { FORCED, LATCH, OWN, ROB, SEND, SPOT, rescueLink, watchLink } from "./watch-link";
import { CHOICES, RULES, SETUP, about, bytesOf, itemLabel, ledger, money, moneyFirst, verdict } from "./copy";
import { StolenPhone } from "./stolen-phone";
import { START_CENTS, accepted, nextForThief, queuedTransfer, stolenCents } from "./story";
import { Button, Countdown, Evidence, H1, NoticeBox, OtherQueue, ProofLine, Record, Slip, Asking, latest, type Ctx } from "./parts";

/** One payment, as each of them sees it. A drawing: the real screens are on the next page. */
function TwoPhones() {
  return (
    <div class="twophones" aria-hidden="true">
      <figure>
        <figcaption>The robber sees</figcaption>
        <div class="handset">
          <p class="handset-amount">$85</p>
          <p class="handset-state">Waiting</p>
          <p class="handset-note">It leaves in 10 min.</p>
        </div>
      </figure>
      <figure class="hers">
        <figcaption>Your sister sees</figcaption>
        <div class="handset">
          <p class="handset-amount">Help!</p>
          <p class="handset-state">I am here</p>
          <svg viewBox="0 0 120 84" aria-hidden="true"><path class="street" d="M-4 30 124 12M-4 66 124 52M28 -4 40 88M84 -4 92 88" /><path class="pin" d="M61 62c-1-9-13-14-13-25a13 13 0 0 1 26 0c0 11-12 16-13 25z" /><circle cx="61" cy="37" r="5" /></svg>
          <p class="handset-note">-1.2892, 36.8169</p>
        </div>
      </figure>
    </div>
  );
}

/** The words of others. Where each of them stands, and the originals, is in docs/WHO-NEEDS-THIS.md. */
const ASKED = [
  { stamp: "16 wallets", tone: "waiting", label: "Their users ask for such a PIN: “bad guys force the person to enter pin on the street”", url: "https://github.com/ACINQ/phoenix/issues/607" },
  { stamp: "A bank has it", tone: "frozen", label: "Its panic code “has apparently helped quite a few” customers, says a consumer journalist", url: "https://www.ewn.co.za/discovery-bank-launches-panic-code-security-feature-but-be-aware-that-misuse-could-cost-you" },
  { stamp: "The police", tone: "waiting", label: "In São Paulo they said they need the location at the moment of the payment", url: "https://www.al.sp.gov.br/spl/2023/12/Transcricao/1000539155_1000679233_Transcricao.pdf" },
  { stamp: "52 attacks", tone: "refused", label: "On people who hold crypto, in half a year. CertiK asks wallets for waits, limits and a freeze", url: "https://www.certik.com/blog/intel3d-wrench-h1-2026" },
];

/** The first page tells one story: the payment that calls for help, what keeps the money there, and your own wallet. */
export function Opening({ ctx }: { ctx: Ctx }) {
  const browserOnly = ctx.passkeys === false;
  const starting = ctx.busy === "create";
  const { code, spot, census, ordinary, alarm, open } = __EVIDENCE__;
  // Links to the game come from other pages, before this one is drawn.
  useEffect(() => {
    if (location.hash !== ROB) return;
    const game = document.querySelector(ROB)!;
    game.scrollIntoView();
    game.querySelector("h2")!.focus({ preventScroll: true });
  }, []);
  const game = (
    <>
      <ol class="arc" aria-label="What you will do">
        <li>Steal as the thief</li>
        <li>Freeze as the victim</li>
        <li>Take the vault back</li>
      </ol>
      <div class="start">
        <Button kind="secondary" disabled={!!ctx.busy} onClick={() => void ctx.create(browserOnly ? "browser-key" : "passkey")}>
          {starting ? "Starting…" : browserOnly ? "Create the vault with a browser key" : "Create the vault with a passkey"}
        </Button>
        {browserOnly ? (
          <p class="small">This browser has no passkey support. A key kept in this browser stands in.</p>
        ) : (
          <Button kind="quiet" disabled={!!ctx.busy} onClick={() => void ctx.create("browser-key")}>No passkey? Use a browser key</Button>
        )}
        <p class="small">{open ? "" : "About five minutes. "}Test money only.</p>
      </div>
      <NoticeBox ctx={ctx}>
        <Button kind="secondary" onClick={() => void ctx.create("browser-key")}>Use a browser key instead</Button>
      </NoticeBox>
    </>
  );
  return (
    <div class="opening">
      <section class="hero">
        <div>
          <p class="eyebrow"><strong class="name">Rob This Vault</strong> A savings wallet with a second PIN, on Stellar{open ? ". Unaudited." : "’s test network."}</p>
          <H1 class="dare">They make you pay. <span>The payment calls for help.</span></H1>
          <p class="lede">You type your alarm PIN. The robber sees a normal payment, and so does everyone who looks it up. Your sister’s phone sees an alarm, and where you are. The savings wait for a day. In that time she locks them, or our alert service does.</p>
          <div class="ways">
            <a class="btn primary" href={FORCED}>Pay with a robber watching</a>
            <p class="small">Two minutes. Test money only.</p>
            {spot && <a class="btn secondary" href={SPOT}>Try to spot the alarm</a>}
            {spot && <p class="small">Two real payments, 20 seconds.</p>}
          </div>
        </div>
        <TwoPhones />
      </section>
      <section class="how trick">
        <div>
          <h2>How can a payment call for help?</h2>
          <p>Every payment by a smart wallet on Stellar carries a random number. After the alarm PIN it only looks random. It says “help” and where the phone is, in a code that only your sister’s key can read.</p>
          {spot && <p>We made {spot.rounds} payments on the test network, about half of them with the alarm PIN. With the keys, all were told apart. A program without them compared {spot.details} things about each, from its fee to its last byte, and {spot.right > spot.high ? `was right ${spot.right} times` : "found nothing"}.</p>}
        </div>
        {alarm && (
          <dl class="slip reading">
            <div><dt>What everyone reads</dt><dd class="raw">{bytesOf(alarm.number)}</dd></div>
            <div><dt>What the key reads</dt><dd><strong>Help!</strong> I am at {alarm.place}</dd></div>
            <div><dt>Where it is</dt><dd><a href={alarm.url} target="_blank" rel="noreferrer">In this payment</a>, on Stellar’s main network. An ordinary smart wallet made it. We had put the phone at {alarm.name}.</dd></div>
          </dl>
        )}
      </section>
      <section class="yours">
        <h2>A bank already gives this to its customers</h2>
        <p>With the <a href="https://www.discovery.co.za/bank/blog-security-code-and-panic-code-keep-you-safer" target="_blank" rel="noreferrer">panic code</a> of South Africa’s Discovery Bank, the app “behaves as normal” while the bank gets “your live location”. A wallet has no bank behind it, and everyone can look up its payments. So here the alarm is inside the payment.</p>
        <ul class="highlights">
          {ASKED.map((item) => (
            <li key={item.url}>
              <a href={item.url} target="_blank" rel="noreferrer"><span class={`mark tone-${item.tone}`}>{item.stamp}</span> <span>{item.label}</span></a>
            </li>
          ))}
        </ul>
        {code && <p class="small"><a href={`${code}/blob/main/docs/WHO-NEEDS-THIS.md`} target="_blank" rel="noreferrer">All sources, and what we do not know</a></p>}
      </section>
      <section class={open ? "robit real" : "robit"} id="rob">
        <div class="pitch">
          <h2 class="dare" tabIndex={-1}>Rob this vault.</h2>
          <p class="lede">An alarm does not hold the money. The vault does. You have the victim’s unlocked phone, and you can sign anything. {open ? "Take what you can." : "Try to take the $100."}</p>
          {!open && game}
        </div>
        {open ? <StolenPhone open={open} /> : (
          <div class="exhibit" aria-hidden="true">
            <div class="handset">
              <p class="handset-state">Unlocked</p>
              <p class="handset-label">Savings vault</p>
              <p class="handset-amount">$100.00</p>
              <p class="handset-note">Anyone holding this phone can sign.</p>
            </div>
          </div>
        )}
        {open && (
          <div>
            <h3>The whole robbery, in five minutes</h3>
            <p>That one is frozen. This one is not: make a vault of your own on the test network, with $100 in it, and see how far a thief gets.</p>
            {game}
          </div>
        )}
      </section>
      <section class="yours">
        <h2>And the wallet you already have?</h2>
        {census && <p>There are {ledger(census.wallets)} smart wallets on Stellar’s main network{census.asleep * 2 > census.wallets && ", most of them unused so far"}.{census.alarm && <> The hidden alarm works in {Math.floor((100 * census.alarm) / census.wallets)} of 100 as they are: we tried it in the programs that they run.</>}{ordinary && <> It works without a contract, too: <a href={ordinary} target="_blank" rel="noreferrer">this payment</a> by an ordinary account calls for help.</>} But an alarm calls for help and does not hold the money. In all but {census.readable - census.oneKey} of the {ledger(census.readable)} that we could read, one key can send everything at once.</p>}
        <nav class="doors" aria-label="For your own wallet">
          <a class="choice" href={SEND}><span class="choice-label">Pay from it, with an alarm PIN</span><span class="choice-hint">For real payments too, on Stellar’s main network. Your wallet stays as it is.</span></a>
          <a class="choice" href={OWN}><span class="choice-label">Use it for savings that wait</span><span class="choice-hint">With test money for now. A payment waits for a day, and your sister can stop it.</span></a>
          <a class="choice" href={LATCH}><span class="choice-label">Protect a smart wallet</span><span class="choice-hint">Adds a daily limit, a wait and a freeze. Your money stays where it is.</span></a>
          <a class="choice" href="#check"><span class="choice-label">Check your own wallet</span><span class="choice-hint">How much could a thief take from it?</span></a>
        </nav>
      </section>
      <Evidence />
    </div>
  );
}

const STEPS: SetupStep[] = ["make-keys", "fund-fees", "deploy", "verify-config", "add-dollars"];
const STEP_WORD = { waiting: "", active: "Now", done: "Done", failed: "Failed" } as const;

/** How far a vault is on its way to the network. */
export function SetupSteps({ setup, children }: { setup: EngineState["setup"]; children?: ComponentChildren }) {
  const steps = STEPS.map((step) => ({ step, status: setup.find((s) => s.step === step)?.status ?? ("waiting" as const) }));
  const done = steps.filter((s) => s.status === "done").length;
  return (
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
      {children}
    </section>
  );
}

export function Creating({ ctx }: { ctx: Ctx }) {
  const running = ctx.busy === "create";
  const kind = ctx.state.kind ?? ctx.memory.kind ?? "passkey";
  return (
    <div class="creating">
      <H1>Building your vault</H1>
      <p class="lede">It is real, on the Stellar test network, so it takes a moment. Read the rules while you wait.</p>
      <SetupSteps setup={ctx.state.setup}>
        <NoticeBox ctx={ctx} />
        {!running && (
          <div class="resume">
            <Button onClick={() => void ctx.create(kind)}>Resume setup</Button>
            {kind === "passkey" && <Button kind="quiet" onClick={() => void ctx.create("browser-key")}>Use a browser key instead</Button>}
          </div>
        )}
      </SetupSteps>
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

/** The card is also where the owner asks someone to keep an eye on the vault. */
function Share({ address }: { address: string }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const link = watchLink(address);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };
  return (
    <div class="share">
      <Button kind="quiet" onClick={() => void copy()}>{copied === "yes" ? "Watch link copied" : "Someone you trust can get alerts about this vault. Copy link"}</Button>
      {copied === "no" && <a href={link} target="_blank" rel="noreferrer" class="break">{link}</a>}
      <p class="sr" role="status">{copied === "yes" ? "Watch link copied." : ""}</p>
    </div>
  );
}

function PaperCard({ ctx }: { ctx: Ctx }) {
  const groups = ctx.state.panicCode?.split("-") ?? [];
  return (
    <figure class="papercard">
      <figcaption>
        <strong>Panic code</strong>
        <span>Keep it in a drawer, or give it to your sister. Not on your phone.</span>
      </figcaption>
      <p class="code">
        {groups.map((group, i) => (
          <><span key={i}>{group}</span> </>
        ))}
      </p>
      <p class="card-foot">Freezes the vault. Cannot move money.</p>
      {ctx.state.vault && <Share address={ctx.state.vault.address} />}
      <p class="card-vault">Vault {ctx.state.vault?.address}</p>
    </figure>
  );
}

/** In real life these cards are in five different places. The demo keeps them together, so it says so. */
function Helpers({ ctx }: { ctx: Ctx }) {
  const codes = ctx.state.helperCodes;
  const address = ctx.state.vault?.address;
  if (!codes || !address) return null;
  return (
    <details class="helpers">
      <summary>Do it with real people and a second phone</summary>
      <p class="small">The recovery works from a phone that has never seen this vault. Give each friend one guardian code. In real life these codes would never be on your phone.</p>
      <ol>
        {codes.guardians.map((code, i) => (
          <li key={code}>
            <span><strong>Guardian {i + 1}</strong> <span class="helper-code">{code}</span></span>
            <CopyButton text={code} label="Copy" done="Copied" kind="quiet" />
          </li>
        ))}
        <li>
          <span><strong>Recovery code</strong>, works alone <span class="helper-code">{codes.recovery}</span></span>
          <CopyButton text={codes.recovery} label="Copy" done="Copied" kind="quiet" />
        </li>
      </ol>
      <p class="small">Then open this link on the new phone:</p>
      <CopyButton text={rescueLink(address)} label="Copy the new-phone link" done="New-phone link copied" />
      <p class="small"><a href={rescueLink(address)} target="_blank" rel="noreferrer">Or open it here, in a new tab</a></p>
    </details>
  );
}

export function Card({ ctx }: { ctx: Ctx }) {
  return (
    <div class="handover">
      <H1>Your vault is ready</H1>
      <p class="lede">You are still the victim. Keep this card: you will need it.</p>
      <PaperCard ctx={ctx} />
      <Button onClick={() => ctx.remember({ cardTaken: true, role: "thief" })}>Hand the phone to the thief</Button>
      <Helpers ctx={ctx} />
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
  const otherAttempts = () => {
    const untried = CHOICES.find((c) => !state.attempts.some((a) => a.action === c.id)) ?? CHOICES[0]!;
    document.querySelector(".device")?.scrollIntoView({ block: "start" });
    document.querySelector<HTMLElement>(`[data-action="${untried.id}"]`)?.focus({ preventScroll: true });
  };
  const nextChoice = CHOICES.find((c) => c.id === next);
  return (
    <div class={`stage ${mine || ctx.asking ? "has-result" : ""}`}>
      <div class="head">
        <H1>Take what you can.</H1>
        <p class="lede">The phone is unlocked. Every button signs for real.</p>
      </div>
      <div class="desk-top">
        <NoticeBox ctx={ctx} />
        {ctx.asking && <Asking action={ctx.asking} />}
        {!mine && !queued && !ctx.notice && !ctx.asking && (
          <section class="tray">
            <h2>What this vault allows</h2>
            <p><strong>{money(state.vault!.instantRemainingCents)}</strong> can leave right now. Anything bigger waits {about(state.vault!.transferDelayLedgers, state.vault!.secondsPerLedger)}.</p>
            <p>Each attempt comes back here, stamped, with its proof.</p>
          </section>
        )}
        {mine && !ctx.asking && (
          <Slip ctx={ctx} attempt={mine}>
            {nextChoice ? (
              <Button next disabled={!!ctx.busy} onClick={() => void ctx.act(nextChoice.id)}>
                {ctx.busy === nextChoice.id ? "Asking the network…" : nextChoice.next}
              </Button>
            ) : (
              <Button next disabled={!!ctx.busy} onClick={toVictim}>Now be the victim. Stop it.</Button>
            )}
            <Button kind="quiet" id="others" onClick={otherAttempts}>Other attempts</Button>
          </Slip>
        )}
        {queued && <Countdown ctx={ctx} item={queued} share />}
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
      <div class="desk-top">
        {queued ? <Countdown ctx={ctx} item={queued} /> : <OtherQueue ctx={ctx} />}
        {ctx.state.vault!.queue.length === 0 && <p class="calm">Nothing is waiting yet. You can still freeze.</p>}
      </div>
      <section class="device laptop" aria-label="The borrowed laptop">
        <p class="device-top">Borrowed laptop</p>
        <form onSubmit={submit} noValidate>
          <CodeField value={code} missing={empty} onEnter={submit} onChange={(v) => { setCode(v); setEmpty(false); }} />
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
        {queued && <OtherQueue ctx={ctx} />}
        <PaperCard ctx={ctx} />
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
        {!panic && <p class="calm">The freeze came from another page: someone used the panic code.</p>}
        {panic && panic.outcome.status !== "problem" && (
          <section class="slip wiped" id="slip" tabIndex={-1} aria-label="What the freeze did">
            <h2>{wiped.length ? "Thrown out by the freeze" : "Nothing was waiting. Now nothing can."}</h2>
            <ul>
              {moneyFirst(wiped).map((item) => (
                <li key={item.id}>
                  <s>{item.kind === "transfer" && item.usdCents !== null ? `Queued theft of ${money(item.usdCents)}` : itemLabel(item.label)}</s>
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
        <Helpers ctx={ctx} />
      </section>
      <div class="desk">
        <Record ctx={ctx} />
      </div>
    </div>
  );
}

export function Matured({ ctx }: { ctx: Ctx }) {
  const collecting = ctx.busy === "collect-drain";
  return (
    <div class="handover">
      <H1>The delay ran out.</H1>
      <p class="lede">The $85 the thief queued can now be collected. Nothing stopped it in time.</p>
      <NoticeBox ctx={ctx} />
      <Button disabled={!!ctx.busy} onClick={() => void ctx.act("collect-drain")}>{collecting ? "Asking the network…" : "Collect the $85"}</Button>
      <Button kind="secondary" disabled={!!ctx.busy} onClick={() => ctx.remember({ freezeAnyway: true })}>Freeze it first, as the victim</Button>
      <Record ctx={ctx} />
    </div>
  );
}

export function Lost({ ctx }: { ctx: Ctx }) {
  const vault = ctx.state.vault!;
  const collect = [...ctx.state.attempts].reverse().find((a) => a.action === "collect-drain" && a.outcome.status === "accepted");
  return (
    <div class="ending">
      <section class="poster lost">
        <H1>The thief won this round.</H1>
        <dl class="score">
          <div><dt>The thief got</dt><dd>{money(stolenCents(ctx.state))}</dd></div>
          <div><dt>Left in the vault</dt><dd>{money(vault.balanceCents)}</dd></div>
        </dl>
        <p class="contrast">The panic code would have thrown that payment away. It was not used before the delay ran out.</p>
        <p class="fine">In a real vault there are 24 hours to use it, not 10 minutes. Rob This Vault, Stellar testnet, test dollars, unaudited.</p>
      </section>
      {collect && collect.outcome.status !== "problem" && <ProofLine proof={collect.outcome.proof} />}
      <div class="actions">
        <Button disabled={!!ctx.busy} onClick={() => void ctx.reset()}>Start over</Button>
      </div>
      <Record ctx={ctx} full />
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
  const suggested: ActionId | null = ready ? "finalize-recovery" : !done("thief-veto") ? "thief-veto" : !done("thief-spend-frozen") ? "thief-spend-frozen" : null;
  const asking = (id: ActionId, label: string) => (ctx.busy === id ? "Asking the network…" : label);
  const NEXT: Partial<Record<ActionId, string>> = {
    "thief-veto": "Next: cancel the recovery", "thief-spend-frozen": "Next: try to spend $5", "finalize-recovery": "Finish recovery now",
  };
  const thiefButton = (id: ActionId, label: string) => (
    <Button kind="secondary" id={id} disabled={!!ctx.busy} onClick={() => void ctx.act(id)}>
      {asking(id, label)}
    </Button>
  );
  return (
    <div class="stage has-result">
      <div class="head">
        <H1>Your move, thief.</H1>
        <p class="lede">Recovery has started. The phone still has its old key.</p>
      </div>
      <div class="desk-top">
        <NoticeBox ctx={ctx} />
        {ctx.asking && ctx.asking !== "finalize-recovery" && <Asking action={ctx.asking} />}
        {last && !ctx.asking && (
          <div class="result-slot">
            <Slip ctx={ctx} attempt={last}>
              {suggested ? (
                <Button next disabled={!!ctx.busy} onClick={() => void ctx.act(suggested)}>{asking(suggested, NEXT[suggested]!)}</Button>
              ) : (
                <p class="wait">Now wait for the ledger: {ledger(left)} to go.</p>
              )}
            </Slip>
          </div>
        )}
        <section class="countdown recovery" aria-label="Recovery countdown">
          <p class="count-label">{ready ? "The recovery delay is over" : "New phone takes over in"}</p>
          <p class="count-time">{ready ? "Ready" : about(left, vault.secondsPerLedger)}</p>
          <progress max={total} value={Math.max(0, total - left)}>{total - left} of {total} ledgers</progress>
          <p class="count-ledger">{ready ? `Passed ledger ${ledger(at)}.` : `Waiting for ledger ${ledger(at)}, ${ledger(left)} to go.`}</p>
          <Button kind="secondary" disabled={!ready || !!ctx.busy} onClick={() => void ctx.act("finalize-recovery")}>
            {asking("finalize-recovery", "Finish recovery")}
          </Button>
        </section>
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
  // Moved by another phone: the new key is there, not here.
  const elsewhere = !accepted(ctx.state.attempts, "start-recovery");
  const spentByOwner = START_CENTS - stolen - vault.balanceCents;
  return (
    <div class="ending">
      <section class="poster">
        <H1>The vault is yours again.</H1>
        <p>The thief had the unlocked phone and could sign anything.</p>
        <dl class="score">
          <div><dt>The thief got</dt><dd>{money(stolen)}</dd></div>
          <div><dt>You kept</dt><dd>{money(START_CENTS - stolen)}</dd></div>
        </dl>
        <p class="contrast">With an ordinary single-key wallet, that phone could have sent <em>all $100</em>.</p>
        <p class="deadstamp">The old phone’s key is dead.</p>
        <p class="fine">Rob This Vault. Stellar testnet, test dollars, unaudited.</p>
      </section>
      {spentByOwner > 0 && <p class="small">Since then your new phone spent {money(spentByOwner)}; {money(vault.balanceCents)} is in the vault.</p>}
      <div class="actions">
        <Button disabled={!!ctx.busy} onClick={() => { history.replaceState(null, "", ROB); void ctx.reset(); }}>Rob it again</Button>
        {!proved && !elsewhere && (
          <Button kind="secondary" disabled={!!ctx.busy} onClick={() => void ctx.act("new-owner-spend")}>
            {ctx.busy === "new-owner-spend" ? "Asking the network…" : "Prove the new key works"}
          </Button>
        )}
      </div>
      <NoticeBox ctx={ctx} />
      {latest(ctx.state)?.action === "new-owner-spend" && <Slip ctx={ctx} attempt={latest(ctx.state)!} />}
      <section class="how">
        <h2>What if they force you?</h2>
        <p><a href="#forced" target="_blank" rel="noreferrer">Pay with a robber watching.</a> Two PINs give the same screen. One of them calls for help.</p>
        <h2>And your own wallet?</h2>
        <p><a href="#check" target="_blank" rel="noreferrer">See how much a thief could take from it.</a> It needs only the public address.</p>
        <h2>How it works</h2>
        <p>Small amounts leave at once; big ones wait. A panic code freezes the vault and wipes the queue. After a panic, the thief’s key cannot block your recovery.</p>
        <p>The panic code and the recovery keys are post-quantum. A quantum computer that could forge the phone’s key would be one more thief: small amounts at once, the rest waits, and your panic code still stops it.</p>
        <p><a href={vault.explorerUrl} target="_blank" rel="noreferrer">This vault on the network explorer</a></p>
        {__EVIDENCE__.code && <p><a href={__EVIDENCE__.code} target="_blank" rel="noreferrer">Read the code</a></p>}
      </section>
      <Record ctx={ctx} full />
    </div>
  );
}
