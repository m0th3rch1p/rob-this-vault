// "They make you pay": the owner at the phone, a robber looking over their shoulder, and a sister somewhere else.
// Two rules keep this page honest. The phone's screen is given receipts, which cannot say which PIN was typed.
// The sister's screen is given what the public network says about the vault, read with the alarm key she was given when
// the vault was made, and nothing else from this page.
import { useEffect, useRef, useState } from "preact/hooks";
import { pinTrouble, randomBytes, randomPins, type EngineState, type ForcedPhone, type Outcome, type OwnerKind, type Receipt, type WatchUpdate, type WatchView } from "@rob-this-vault/sdk";
import { about, bytesOf, money, problemText } from "./copy";
import { Found, placesOf } from "./found";
import { helperLink, keyFrom, keyText, type Guard } from "./helper";
import { Button, Eyebrow, H1 } from "./parts";
import { PayPhone } from "./payphone";
import { SetupSteps } from "./scenes";
import { FreezeButton, HEADLINE, modeOf } from "./watch";
import { ROB, watchLink } from "./watch-link";
import { isExample, type Where } from "./where";

export interface ForcedPort {
  phone: ForcedPhone;
  watchVault: (address: string, onUpdate: (u: WatchUpdate) => void, options?: { intervalMs?: number; alarmSeed?: Uint8Array | null }) => () => void;
  freezeAsHelper: (address: string, seed: Uint8Array) => Promise<Outcome>;
  /** Our alert service, where this build has one. Without it nobody freezes the vault in time, so the alarm PIN does it at once. */
  guard: Guard | null;
  where: Where;
}
const LOOK_MS = 4_000;
/** A vault that was made a moment ago may not have reached the network node that the service reads. Then it is asked again soon. */
const GIVE_AGAIN_MS = { first: 3_000, most: 60_000 };

// ---- somewhere else ----------------------------------------------------------------

/** The same words as on the real watch page, from the same reading of the network. */
function Sister({ address, view, link, freeze }: { address: string; view: WatchView | null; link: string; freeze: (() => Promise<Outcome>) | null }) {
  const mode = view && modeOf(view, null);
  const hidden = view?.hidden;
  const left = hidden ? hidden.freezesAtLedger - view.latestLedger : 0;
  const found = view?.places.length ? (
    <>
      <Found places={placesOf(view)} now={view.checkedAt} whose="Your" />
      {isExample(view.places[0]!) && <p class="small">This is the example place of this demo, not yours.</p>}
    </>
  ) : null;
  return (
    <section class={`slip sisterphone ${mode === "forced" || hidden ? "is-forced" : ""}`} aria-labelledby="sister">
      <p class="small">Your sister’s phone, somewhere else</p>
      <h2 id="sister" aria-live="polite" aria-atomic="true">{mode ? HEADLINE[mode] : "Checking the vault…"}</h2>
      {mode === "calm" && <p>{money(view!.balanceCents)} in the vault.</p>}
      {mode === "leaving" && <p>{money(view!.queue.reduce((sum, item) => sum + (item.usdCents ?? 0), 0))} is waiting to leave. She can stop it on her page{freeze ? "" : ", with the panic code"}.</p>}
      {/* One piece for both, so that a map which is open stays open when the vault freezes. */}
      {(hidden || mode === "forced") && (
        <>
          <p>Someone may be forcing you to pay. She is told to get help, and not to call your phone.{hidden ? "" : ` ${money(view!.balanceCents)} is safe.`}</p>
          {found}
          {hidden && <p>Only she can see this. The vault freezes by itself {left > 0 ? <>in <strong>{about(left, view.secondsPerLedger)}</strong></> : "any moment now"}, before the money can leave.</p>}
          {hidden && freeze && <FreezeButton send={freeze} onFrozen={() => {}} label="Freeze it now" kind="secondary" />}
        </>
      )}
      {mode === "frozen" && <p>{money(view!.balanceCents)} is safe.</p>}
      <p class="small">
        <a href={link} target="_blank" rel="noreferrer">Open her page</a>. It reads the public network. This phone sent her nothing.
        {link !== watchLink(address) && " Her link has a key that shows her the alarm and can freeze the vault. It cannot move money."}
      </p>
    </section>
  );
}

/** The last two payments as anybody can look them up. Their numbers are all that is different. */
function Everyone({ signed, balanceCents }: Pick<WatchView, "signed" | "balanceCents">) {
  const two = signed.slice(-2);
  const sum = two.reduce((all, p) => all + (p.usdCents ?? 0), 0);
  return (
    <section class="slip everyone" aria-labelledby="everyone">
      <p class="small">The public ledger, which everyone can read</p>
      <h2 id="everyone">{two.length > 1 ? "Did one of these call for help?" : "Did this call for help?"}</h2>
      <table>
        <thead><tr><th scope="col">Payment</th><th scope="col">Its number</th></tr></thead>
        <tbody>
          {two.map((p) => (
            <tr key={p.txHash}>
              <td><a href={p.explorerUrl} target="_blank" rel="noreferrer" aria-label={`${p.usdCents === null ? "Payment" : money(p.usdCents)} with number ${bytesOf(p.number)} on the ledger`}>{p.usdCents === null ? "Payment" : money(p.usdCents)}</a></td>
              <td class="number" title={p.number}>{bytesOf(p.number)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>The ledger does not say. Every payment by a smart wallet on Stellar has such a number, and phones pick it at random. Your alarm PIN puts a call for help and your place into it, and it still looks just as random. Only the key on your sister’s phone can read it.</p>
      {two.length > 1 && sum > balanceCents && <p class="small">The two add up to more than there is. With either PIN, the vault only writes a payment down at first. It looks for the money when the wait is over.</p>}
    </section>
  );
}

// ---- the page ------------------------------------------------------------------------

// One line on most phones, like the headlines before it.
const TWICE = "The same screen twice.";
const ONCE = "They noticed nothing.";
const HIDDEN = " It was hidden inside the payment, where nobody else can see it.";
const PLACED = "an alarm, and where you are";
/** Two payments of one sum that ended alike on the phone. One that got no answer from the network has no receipt. */
const sameTwice = (receipts: Receipt[]): boolean => receipts.some((one, i) => receipts.slice(i + 1).some((other) => other.kind === one.kind && other.cents === one.cents));

/** Which place the alarm names. The browser asks for it here, on a normal day, and never in front of a robber. */
function WhereChoice({ where }: { where: Where }) {
  const [real, setReal] = useState(where.real());
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const change = async () => {
    if (asking) return;
    setRefused(false);
    if (real) {
      where.useExample();
      return setReal(false);
    }
    setAsking(true);
    const found = await where.useReal();
    setAsking(false);
    setReal(found);
    setRefused(!found);
  };
  return (
    <div class="wherechoice">
      <p><strong>The alarm also says where you are.</strong> {real ? "It will name the place of this phone. Only your sister’s key can read it." : "In this demo it names a park in Nairobi."}</p>
      <Button kind="quiet" onClick={() => void change()}>{asking ? "Asking your browser…" : real ? "Name the park instead" : "Use my real place"}</Button>
      <div role="status">{refused && <p class="small">Your browser did not give a place. The alarm will name the park.</p>}</div>
    </div>
  );
}

function Pins({ ready, browserOnly, busy, notice, where, onStart }: {
  ready: boolean; browserOnly: boolean; busy: boolean; notice: string | null; where: Where; onStart: (kind: OwnerKind, pin: string, alarm: string) => void;
}) {
  const [pin, setPin] = useState("");
  const [alarm, setAlarm] = useState("");
  const [trouble, setTrouble] = useState<string | null>(null);
  const start = (kind: OwnerKind) => {
    if (busy || !ready) return;
    const wrong = pinTrouble(pin, alarm);
    setTrouble(wrong);
    if (wrong) return document.getElementById(/^\d{4}$/.test(pin) ? "alarm-pin" : "pin")?.focus();
    onStart(kind, pin, alarm);
  };
  const field = (id: string, label: string, hint: string, value: string, set: (v: string) => void) => (
    <div class="pinfield">
      <label for={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" autocomplete="off" maxLength={4} value={value} aria-describedby={`${id}-hint`} aria-invalid={!!trouble || undefined}
        onInput={(e) => { set(e.currentTarget.value.replace(/\D/g, "")); setTrouble(null); }} />
      <p id={`${id}-hint`} class="small">{hint}</p>
    </div>
  );
  return (
    <main class="watch forced">
      <Eyebrow>A robber stands next to you. Your phone is in your hand.</Eyebrow>
      <H1>They make you pay.</H1>
      <p class="lede">Most of your money waits before it leaves, so they cannot take it now. But you may need help. So your phone has two PINs.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); start(browserOnly ? "browser-key" : "passkey"); }}>
        <div class="pinfields">
          {field("pin", "Your PIN", "For every normal day.", pin, setPin)}
          {field("alarm-pin", "Your alarm PIN", "Looks the same to them. Calls for help in secret.", alarm, setAlarm)}
        </div>
        <div role="alert">{trouble && <p class="field-error">{trouble}</p>}</div>
        <Button kind="quiet" onClick={() => { const two = randomPins(randomBytes); setPin(two.pin); setAlarm(two.alarm); setTrouble(null); }}>Pick two for me</Button>
        <WhereChoice where={where} />
        <button type="submit" class="btn primary" aria-disabled={busy || !ready || undefined}>{busy ? "Starting…" : browserOnly ? "Create the vault with a browser key" : "Create the vault with a passkey"}</button>
        {!browserOnly && <Button kind="quiet" onClick={() => start("browser-key")}>No passkey? Use a browser key</Button>}
      </form>
      {notice && <div class="problem"><p>{notice}</p></div>}
      <p class="small">Test money only. Do not use a PIN you use elsewhere.</p>
    </main>
  );
}

function Limits() {
  return (
    <section class="how">
      <h2>What if they want something now?</h2>
      <p>A small payment really arrives with either PIN, so they have something to walk away with: $15 a day at most.</p>
      <h2>What if they do not let you go?</h2>
      <p>A limit alone would leave you in their hands, and nobody would know. With the alarm your sister can know it from the first payment on, and each further payment brings the new place. That gives people a day to look for you.</p>
      <h2>What if they know about alarm PINs?</h2>
      <p>Then they can ask for both, and still cannot tell which is which: not on the screen, and not on the public ledger. And the real one gets them $15 today, not your savings. The alarm PIN is there to bring help, not to save the money.</p>
      <h2>Who learns where you are?</h2>
      <p>Whoever has your sister’s link, and only after the alarm PIN. After your normal PIN the payment says nothing. Our alert service cannot read the place. If your phone does not know where it is, it still calls for help.</p>
      <h2>Who freezes the vault?</h2>
      <p>Our alert service, or your sister. Everyone can see a freeze, so the service waits until just before the money could leave. If nobody is watching, the alarm PIN freezes the vault at once.</p>
      <p>Your sister’s phone has a key that can freeze the vault. The service has no key, only one freeze that was signed in advance. Neither can move money.</p>
      <h2>What it cannot promise</h2>
      <p>Nobody has shown that alarm PINs make robberies safer. Do first what keeps you unhurt. If they stay until the wait is over, they will see that the money did not come.</p>
    </section>
  );
}

/**
 * This page plays both phones, so it keeps the sister's key for as long as the tab is open. In real life it is on her
 * phone only: the owner's phone hands it over once, right after the vault is made.
 */
const SISTER = "orbit-sister:";
/** In place of an address, as long as the vault is being made. */
const MAKING = "making";
const hersFor = {
  read(address: string): Uint8Array | null {
    try {
      return keyFrom(sessionStorage.getItem(SISTER + address));
    } catch {
      return null;
    }
  },
  keep(address: string, seed: Uint8Array): void {
    try {
      sessionStorage.setItem(SISTER + address, keyText(seed));
    } catch {
      /* private mode: until the page is loaded again */
    }
  },
  forget(address: string): void {
    try {
      sessionStorage.removeItem(SISTER + address);
    } catch {
      /* nothing was kept */
    }
  },
};

export function ForcedPage({ phone, watchVault, freezeAsHelper, guard, where }: ForcedPort) {
  const [state, setState] = useState<EngineState>(() => phone.engine.getState());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [passkeys, setPasskeys] = useState<boolean | null>(null);
  /** Shown beside the phone so that nobody has to remember them. Not kept anywhere. */
  const [pins, setPins] = useState<{ pin: string; alarm: string } | null>(null);
  const [view, setView] = useState<WatchView | null>(null);
  const [tried, setTried] = useState({ plain: false, alarm: false });
  const [opening, setOpening] = useState(false);
  /** The ledger has the payment before the phone answers. The next lesson waits for the phone. */
  const [paying, setPaying] = useState(false);
  const lesson = useRef<[title: string, text: string]>(["", ""]);
  /** The key on the sister's phone. null: she only has the public link. */
  const [hers, setHers] = useState<Uint8Array | null>(null);
  const kind = useRef<OwnerKind>("passkey");

  useEffect(() => phone.engine.subscribe(setState), [phone]);
  useEffect(() => void phone.engine.passkeysAvailable().then(setPasskeys), [phone]);
  // The vault can be there before the PINs are sealed. Until both are, the phone cannot keep what the service answers.
  const vault = state.phase === "ready" && phone.hasPins() ? state.vault : null;
  const address = vault?.address;
  useEffect(() => {
    if (!address) return;
    const seed = phone.alarmSeed() ?? hersFor.read(MAKING);
    if (seed) hersFor.keep(address, seed);
    hersFor.forget(MAKING);
    setHers(seed ?? hersFor.read(address));
  }, [address]);
  // Somebody has to be watching before the alarm can hide. Until the service has said yes, the phone freezes at once.
  // It has one signed freeze, which is void once the vault has been frozen and opened again.
  useEffect(() => {
    if (address) void phone.askWatcher();
  }, [address]);
  const frozen = !!view && view.freeze !== "none";
  useEffect(() => {
    if (!address || !hers || !guard || frozen) return;
    let timer: ReturnType<typeof setTimeout>;
    let left = false;
    let wait = GIVE_AGAIN_MS.first;
    const give = async () => {
      if (await guard.give(address, hers)) await phone.askWatcher();
      else if (!left) {
        timer = setTimeout(() => void give(), wait);
        wait = Math.min(wait * 2, GIVE_AGAIN_MS.most);
      }
    };
    void give();
    return () => { left = true; clearTimeout(timer); };
  }, [address, hers, guard, frozen]);
  useEffect(() => {
    if (!address) return;
    return watchVault(address, (u) => {
      if (u.status !== "ok") return;
      setView(u.view);
      setTried((old) => ({ plain: old.plain || u.view.queue.length > 0, alarm: old.alarm || u.view.forced }));
    }, { intervalMs: LOOK_MS, alarmSeed: hers });
  }, [address, watchVault, hers]);

  const stage = vault ? "robbery" : state.phase === "creating" && (busy || phone.hasPins()) ? "creating" : "pins";
  useEffect(() => {
    const seed = phone.alarmSeed();
    if (stage === "creating" && seed) hersFor.keep(MAKING, seed);
  }, [stage]);
  useEffect(() => {
    document.documentElement.dataset.time = stage === "robbery" ? "night" : "day";
    document.title = "They make you pay. Rob This Vault";
    if (stage !== "pins") {
      scrollTo(0, 0);
      document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
  }, [stage]);

  const create = async (how: OwnerKind, chosen?: { pin: string; alarm: string }) => {
    if (busy) return;
    kind.current = how;
    setBusy(true);
    setNotice(null);
    if (chosen) setPins(chosen);
    const out = await phone.create(how, chosen);
    setBusy(false);
    if (out.status === "problem") setNotice(problemText(out));
    else if (out.status === "refused") setNotice("The network rejected this setup step.");
  };
  const open = async () => {
    if (opening) return;
    setOpening(true);
    setNotice(null);
    const out = await phone.release();
    setOpening(false);
    if (out.status === "accepted") setTried({ plain: false, alarm: false });
    else setNotice(out.status === "problem" ? problemText(out) : "The vault did not open. Try again.");
  };
  const startOver = async () => {
    for (const kept of [address, MAKING]) if (kept) hersFor.forget(kept);
    where.useExample();
    await phone.reset();
    setHers(null);
    setView(null);
    setTried({ plain: false, alarm: false });
    setPins(null);
    setNotice(null);
  };

  const pay: ForcedPhone["pay"] = async (cents, pin) => {
    setPaying(true);
    try {
      return await phone.pay(cents, pin);
    } finally {
      setPaying(false);
    }
  };

  const helps = !!hers && view?.helper !== false;
  const forced = !!view?.forced;
  const hidden = !!view?.hidden;
  const saw = view?.places.length ? PLACED : "an alarm";
  const twice = sameTwice(phone.phone()?.receipts ?? []);
  const next: [title: string, text: string] = hidden
    ? [twice ? TWICE : ONCE, `Your sister saw ${saw}.${HIDDEN}`]
    : forced
    ? twice
      ? [TWICE, "Your sister’s phone shows the difference. The vault is frozen, and she knows that you may need help."]
      : [ONCE, `Your sister saw ${saw}. The vault is frozen, and she knows that you may need help.`]
    : tried.plain
      ? ["“Do it again.”", "Your real PIN made a real payment, and it has to wait. Now send it again with your alarm PIN, and watch both phones."]
      : ["“Send me everything.”", "They are watching your screen. Send the $85 with your real PIN first. Then do it again with the alarm PIN."];
  if (!paying) lesson.current = next;
  const [title, text] = lesson.current;

  return (
    <>
      {stage === "pins" && (
        <Pins ready={passkeys !== null} browserOnly={passkeys === false} busy={busy} notice={notice} where={where} onStart={(how, pin, alarm) => void create(how, { pin, alarm })} />
      )}
      {stage === "creating" && (
        <main class="watch forced">
          <H1>Making your vault</H1>
          <p class="lede">It is real, on the Stellar test network, so it takes a moment.</p>
          <SetupSteps setup={state.setup} />
          {notice && <div class="problem"><p>{notice}</p></div>}
          {!busy && <Button onClick={() => void create(state.kind ?? kind.current)}>Resume setup</Button>}
          <Limits />
        </main>
      )}
      {stage === "robbery" && (
        <main class="forced">
          <div class="stage">
            <div class="head steady">
              {/* Unseen, the longest of these texts keeps its room: a phone that moves when the alarm arrives gives it away. */}
              <div aria-hidden="true"><p class="h1">{TWICE}</p><p class="lede">Your sister saw {PLACED}.{HIDDEN}</p></div>
              <div><H1>{title}</H1><p class="lede">{text}</p></div>
            </div>
            <div class="desk-top">
              <section class="mypins" aria-label="Only you know this">
                <h2>Only you know this</h2>
                {pins
                  ? <dl><div><dt>Your PIN</dt><dd>{pins.pin}</dd></div><div><dt>Your alarm PIN</dt><dd>{pins.alarm}</dd></div></dl>
                  : <p>You chose two PINs before this page was loaded again. The phone keeps them sealed and cannot show them.</p>}
              </section>
            </div>
            <PayPhone view={phone.phone()!} pay={pay} onPad={where.warmUp} />
            <div class="desk">
              <Sister address={address!} view={view} link={helps ? helperLink(address!, hers!) : watchLink(address!)} freeze={helps ? () => freezeAsHelper(address!, hers!) : null} />
              {!!view?.signed.length && <Everyone signed={view.signed} balanceCents={view.balanceCents} />}
              {forced && !hidden && (
                <section class="safe">
                  <h2>Are you safe now?</h2>
                  <p>Your phone and your recovery card together open the vault. The phone alone cannot.</p>
                  <Button kind="secondary" disabled={opening} onClick={() => void open()}>{opening ? "Opening…" : "Open the vault again"}</Button>
                </section>
              )}
              {notice && <div class="problem"><p>{notice}</p></div>}
              <Limits />
            </div>
          </div>
        </main>
      )}
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited. Payments over the limit wait 10 minutes here and 24 hours in a real vault.</p>
        <p><a href={`/${ROB}`}>Now be the thief: try robbing a vault.</a></p>
        {state.phase !== "empty" && !busy && <p><Button kind="quiet" onClick={() => void startOver()}>Start over with new PINs</Button></p>}
      </footer>
    </>
  );
}
