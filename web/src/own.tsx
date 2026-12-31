// "Keep your wallet": the wallet app somebody has already, unchanged, opens savings that wait and can call for help.
// As on the page with the vault, the phone's screen is given receipts, which cannot say which PIN was typed, and the
// sister's screen reads the public network with her key and nothing else.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Call, Heard, Held, LatchStep, SavingsPhone, SavingsState } from "@rob-this-vault/sdk";
import { problemText } from "./copy";
import { Found } from "./found";
import { Keep, useHeld, type HeldPort } from "./held";
import { helperLink, keyFrom, keyText } from "./helper";
import { Button, Eyebrow, H1 } from "./parts";
import { PayPhone } from "./payphone";
import { PinForm } from "./pins";
import type { AppId, PracticeWallet, WalletApps } from "./wallet-apps";
import { FORCED, watchLink } from "./watch-link";
import { isExample, type Where } from "./where";

export interface OwnPort extends HeldPort {
  phone: SavingsPhone;
  apps: WalletApps;
  where: Where;
  listenForCalls: (address: string, alarmKey: Uint8Array, onUpdate: (u: Heard) => void) => () => void;
}

const STEPS: Array<[LatchStep, string]> = [["money", "Getting test money"], ["wallet", "Making the savings"], ["fill", "Putting $100 in"]];
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
/** This page plays both phones, so it keeps the sister's key for as long as the tab is open. In real life it is on her phone only. */
const SISTER = "orbit-sister:savings";

/** Stands in for the window of a wallet extension. It is told what those are told, and shows no more than they can. */
export function PracticeWindow({ wallet }: { wallet: PracticeWallet }) {
  const [asked, setAsked] = useState(() => wallet.asked());
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => wallet.subscribe(() => setAsked(wallet.asked())), [wallet]);
  useEffect(() => {
    if (asked && box.current && !box.current.open) box.current.showModal();
  }, [asked]);
  if (!asked) return null;
  return (
    <dialog ref={box} class="practicewallet" aria-labelledby="practice" onCancel={(e) => { e.preventDefault(); asked.answer(false); }}>
      <p class="small">Practice wallet</p>
      <h2 id="practice">{asked.what === "connect" ? "Show this website your account?" : asked.what === "pay" ? "Confirm the payment" : "Confirm the signature"}</h2>
      <dl>
        <div><dt>Website</dt><dd>{location.host}</dd></div>
        <div><dt>Account</dt><dd>{short(asked.owner)}</dd></div>
        {asked.pays && <div><dt>Pays</dt><dd>{asked.pays.sum}</dd></div>}
        {asked.pays && <div><dt>To</dt><dd class="raw">{short(asked.pays.to)}</dd></div>}
        {asked.code && <div><dt>Asks for</dt><dd>__check_auth</dd></div>}
        {asked.code && <div><dt>Code</dt><dd class="raw">{asked.code.slice(0, 16)}…</dd></div>}
      </dl>
      <div class="foundbuttons">
        <Button kind="secondary" onClick={() => asked.answer(false)}>Reject</Button>
        <Button onClick={() => asked.answer(true)}>Confirm</Button>
      </div>
      <p class="small">This page plays the wallet. A real one opens a window of its own, with the same few facts in it.</p>
    </dialog>
  );
}

function Start({ apps, where, busy, notice, onStart }: { apps: WalletApps; where: Where; busy: boolean; notice: string | null; onStart: (app: AppId, pin: string, alarm: string) => void }) {
  const [installed, setInstalled] = useState(false);
  useEffect(() => void apps.installed().then(setInstalled), [apps]);
  return (
    <>
      <Eyebrow>For the wallet app you already have</Eyebrow>
      <H1>Keep your wallet. Give your savings an alarm.</H1>
      <p class="lede">Your wallet app stays as it is, without an update. It opens savings next to your usual money. From those, $15 a day leaves at once and the rest waits a day. You get two PINs, and one of them calls for help in secret.</p>
      <PinForm<AppId> where={where} enter={installed ? "installed" : "practice"} ready={!busy} onStart={onStart}>
        {(start) => (
          <>
            <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Asking your wallet…" : installed ? "Use the wallet in this browser" : "Use a practice wallet"}</button>
            {installed && <Button kind="quiet" onClick={() => start("practice")}>Use a practice wallet instead</Button>}
          </>
        )}
      </PinForm>
      <div role="alert">{notice && <div class="problem"><p>{notice}</p></div>}</div>
      {installed
        ? <p class="small">Set it to Test Net first. This page can ask it to sign and nothing else, and you confirm each time.</p>
        : <p class="small">No wallet answers in this browser, so the page plays one. With <a href="https://varialwallet.com/" target="_blank" rel="noreferrer">Varial</a> (formerly Freighter) installed and set to Test Net, it uses that.</p>}
      <p class="small">Test money only. Do not use a PIN you use elsewhere.</p>
    </>
  );
}

function Sister({ address, alarmKey, calls, held, port, onFrozen }: { address: string; alarmKey: Uint8Array | null; calls: Call[] | null; held: Held | null; port: HeldPort; onFrozen: () => void }) {
  const called = !!calls?.length;
  const places = (calls ?? []).flatMap(({ at, place }) => (place ? [{ ...place, at }] : []));
  return (
    <section class={`slip sisterphone ${called && !held?.frozen ? "is-forced" : ""}`} aria-labelledby="sister">
      <p class="small">Your sister’s phone, somewhere else</p>
      <h2 id="sister" aria-live="polite" aria-atomic="true">{held?.frozen ? "The wallet is frozen." : called ? "A payment calls for help." : calls ? "No call for help." : "Checking the wallet…"}</h2>
      {called && !held?.frozen && <p>Someone may be forcing you to pay. She is told to get help, and not to call your phone.</p>}
      {called && <Found places={places} now={Date.now()} whose="Your" />}
      {places[0] && isExample(places[0]) && <p class="small">This is the example place of this demo, not yours.</p>}
      {held && <Keep held={held} called={called} kind="secondary" freeze={() => port.freezeHeld(address, alarmKey!)} onFrozen={onFrozen} />}
      {alarmKey && (
        <p class="small">
          <a href={helperLink(address, alarmKey)} target="_blank" rel="noreferrer">Open her page</a>. It reads the public network. This phone sent her nothing. The key in her link shows her the alarm and can freeze the savings. It cannot move money.
        </p>
      )}
    </section>
  );
}

function Words() {
  const { code } = __EVIDENCE__;
  return (
    <section class="how">
      <h2>Does my wallet have to add something?</h2>
      <p>No. The page prepares the payment and your wallet signs it, as it does for any website. We ran it with Varial, built from its makers’ code without a change.{code && <> <a href={`${code}/tree/main/examples/varial`} target="_blank" rel="noreferrer">See the pictures and the payments</a>.</>}</p>
      <h2>What does the robber see?</h2>
      <p>The same screens after both PINs, here and in your wallet. Your wallet shows a code instead of the sum, so look at the sum on this page before you confirm.</p>
      <h2>What if they take my wallet app and use another website?</h2>
      <p>Then no alarm goes out. But the limit and the wait are in the savings, not on this page: $15 a day at most, whatever they use. The rest waits a day, where your sister can see it and stop it.</p>
      <h2>And the usual money in my wallet?</h2>
      <p>It is not protected. Whoever holds your unlocked wallet can take all of it at once, so keep little there.</p>
      <h2>Who can freeze the savings?</h2>
      <p>Your sister with her link, or anyone with your paper code. Neither can move money. Nothing here freezes by itself: if nobody stops it in that day, the payment leaves. A <a href={FORCED}>vault of ours</a> can be frozen by our alert service too.</p>
      <h2>How do frozen savings open again?</h2>
      <p>With your wallet and one of two helpers you choose. If your wallet is gone, the two helpers can give the savings a new key. This page is for trying it: it names two helpers and throws their keys away, so what is frozen here stays frozen.</p>
      <h2>What it cannot promise</h2>
      <p>Nobody has shown that alarm PINs make robberies safer. Do first what keeps you unhurt. It is new and nobody has audited it, so this page only makes savings on testnet.</p>
    </section>
  );
}

const TWICE = "The same screen twice.";
export function OwnPage(port: OwnPort) {
  const { phone, apps, where } = port;
  const [state, setState] = useState<SavingsState>(() => phone.getState());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Shown beside the phone so that nobody has to remember them. Not kept anywhere. */
  const [pins, setPins] = useState<{ pin: string; alarm: string } | null>(null);
  const [hers, setHers] = useState<Uint8Array | null>(null);
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [checkedAt, setCheckedAt] = useState(0);
  const [paying, setPaying] = useState(false);
  const lesson = useRef<[title: string, text: string]>(["", ""]);
  useEffect(() => phone.subscribe(setState), [phone]);

  const { address, view, phase } = state;
  const stage = phase === "ready" && view ? "robbery" : phase === "creating" ? "creating" : "start";
  useEffect(() => {
    if (!address) return;
    try {
      const seed = phone.alarmSeed();
      if (seed) sessionStorage.setItem(SISTER, `${address}/${keyText(seed)}`);
      const [whose, text] = (sessionStorage.getItem(SISTER) ?? "").split("/");
      setHers(seed ?? (whose === address ? keyFrom(text) : null));
    } catch {
      setHers(phone.alarmSeed());
    }
  }, [address]);
  useEffect(() => {
    if (stage !== "robbery" || !hers) return;
    return port.listenForCalls(address!, hers, (u) => {
      if (u.status !== "ok") return;
      setCalls(u.calls);
      setCheckedAt(u.checkedAt);
    });
  }, [stage, address, hers]);
  useEffect(() => {
    document.documentElement.dataset.time = stage === "robbery" ? "night" : "day";
    document.title = "An alarm for the wallet you have. Rob This Vault";
    if (stage === "start") return;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [stage]);

  const hold = async (work: () => ReturnType<SavingsPhone["create"]>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const out = await work();
      if (out?.status === "problem") setNotice(problemText(out));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Something broke on our side.");
    }
    setBusy(false);
  };
  useEffect(() => {
    // Here before: pick up the same savings.
    if (phone.getState().phase === "creating") void hold(() => phone.create());
  }, []);
  const start = (app: AppId, pin: string, alarm: string) => hold(async () => {
    const owner = await apps.connect(app);
    setPins({ pin, alarm });
    return phone.create({ app, owner, pin, alarm });
  });
  const pay: SavingsPhone["pay"] = async (cents, pin) => {
    setPaying(true);
    try {
      return await phone.pay(cents, pin);
    } finally {
      setPaying(false);
    }
  };
  const startOver = () => {
    phone.reset();
    where.useExample();
    setPins(null);
    setCalls(null);
    setNotice(null);
  };

  const receipts = view?.receipts ?? [];
  // She may freeze it here or on a phone of her own.
  const [held, look] = useHeld(port, address ?? "", hers, stage === "robbery" ? `${checkedAt} ${receipts.length}` : null);
  const over = !!held?.frozen || state.frozen;
  useEffect(() => {
    if (over) void phone.refresh();
  }, [over]);
  const twice = receipts.some((one, i) => receipts.slice(i + 1).some((other) => other.kind === one.kind && other.cents === one.cents));
  const next: [title: string, text: string] = over
    ? ["The savings are still there.", "Your sister threw the payment out before it could leave. Your wallet app never changed."]
    : calls?.length
      ? [twice ? TWICE : "They noticed nothing.", `Your sister saw an alarm${calls[0]!.place ? ", and where you are" : ""}. It was hidden inside the payment, where nobody else can see it. Now be your sister, and freeze the savings.`]
      : receipts.length
        ? ["“Do it again.”", "Your real PIN made a real payment, and it has to wait. Now send it again with your alarm PIN, and watch both phones."]
        : ["“Send me everything.”", "They are watching your screen. Send the $85 with your real PIN first, and confirm in your wallet. Then do it again with the alarm PIN."];
  if (!paying) lesson.current = next;
  const [title, text] = lesson.current;

  return (
    <>
      {stage !== "robbery" && (
        <main class="watch forced latch">
          {stage === "start" ? <Start apps={apps} where={where} busy={busy} notice={notice} onStart={(...how) => void start(...how)} /> : (
            <>
              <H1>Making your savings</H1>
              <p class="lede">They are real, on the Stellar test network, so it takes about half a minute. The only key is the account in your wallet app, {short(state.owner!)}.</p>
              <ol class="making" role="status">
                {STEPS.map(([id, label]) => <li key={id} aria-current={state.step === id ? "step" : undefined}>{label}{state.step === id && "…"}</li>)}
              </ol>
              {notice && <div class="problem"><p>{notice}</p></div>}
              {!busy && <Button onClick={() => void hold(() => phone.create())}>Go on</Button>}
            </>
          )}
          <Words />
        </main>
      )}
      {stage === "robbery" && (
        <main class="forced">
          <div class="stage">
            <div class="head steady">
              {/* Unseen, the longest of these texts keeps its room: a phone that moves when the alarm arrives gives it away. */}
              <div aria-hidden="true"><p class="h1">The savings are still there.</p><p class="lede">Your sister saw an alarm, and where you are. It was hidden inside the payment, where nobody else can see it. Now be your sister, and freeze the savings.</p></div>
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
            <PayPhone view={view!} pay={pay} onPad={where.warmUp} />
            <div class="desk">
              <Sister address={address!} alarmKey={hers} calls={calls} held={held} port={port} onFrozen={look} />
              <section class="safe">
                <h2>On paper, at home</h2>
                <p class="code">{state.paper}</p>
                <p class="small">Your paper code freezes the savings too, in case your sister does not look. Anyone can <a href={watchLink(address!)} target="_blank" rel="noreferrer">type it here</a>, on any phone.</p>
              </section>
              <Words />
            </div>
          </div>
        </main>
      )}
      <PracticeWindow wallet={apps.practice} />
      <footer class="honesty">
        <p>Stellar testnet. Test dollars. Unaudited.</p>
        <p><a href="/">What is this?</a></p>
        {phase !== "empty" && !busy && <p><Button kind="quiet" onClick={startOver}>Start over with new savings</Button></p>}
      </footer>
    </>
  );
}
