// "Pay from the wallet you have": a real payment from the person's own account, on the network that their wallet is set to.
// Other pages play a robbery and show both sides. This one is meant for use, so nothing on it ever says that an alarm went out.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Order, SendPhone, SendState, Sent } from "@rob-this-vault/sdk";
import { problemText } from "./copy";
import { CopyButton } from "./copy-link";
import { helperLink } from "./helper";
import { PracticeWindow } from "./own";
import { Button, Eyebrow, H1 } from "./parts";
import { PinPad } from "./payphone";
import { PhoneWindow } from "./phone-window";
import { PinForm } from "./pins";
import type { AppId, PracticeWallet, WalletApps } from "./wallet-apps";
import { FORCED, OWN } from "./watch-link";
import type { Where } from "./where";

export interface SendPort { phone: SendPhone; apps: WalletApps; where: Where }

const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const NETWORK = { mainnet: "Stellar’s main network, with real money", testnet: "Stellar’s test network, with test money" } as const;

function Start({ apps, where, busy, notice, onStart }: { apps: WalletApps; where: Where; busy: boolean; notice: string | null; onStart: (app: AppId, pin: string, alarm: string) => void }) {
  const [installed, setInstalled] = useState(false);
  useEffect(() => void apps.installed().then(setInstalled), [apps]);
  const { offered, onThisPhone } = apps.phone;
  // The likeliest first. Without a wallet at hand, that is the one that the page plays.
  const ways = ([installed && "installed", offered && onThisPhone && "phone", "practice", offered && !onThisPhone && "phone"] as const).filter((way) => way !== false);
  const label: Record<AppId, string> = { installed: "Use the wallet in this browser", phone: onThisPhone ? "Use my wallet app" : "Use the wallet app on my phone", practice: "Use a practice wallet" };
  return (
    <>
      <Eyebrow>For real payments, on Stellar’s main network too</Eyebrow>
      <H1>Pay from the wallet you have. One of two PINs calls for help.</H1>
      <p class="lede">You keep your wallet and your account. This page asks for a PIN before it asks your wallet to sign. After your alarm PIN, the same payment also carries a hidden call for help, and your sister sees it on her phone.</p>
      <PinForm<AppId> where={where} demo={false} enter={ways[0]!} ready={!busy} onStart={onStart}>
        {(start) => (
          <>
            <button type="submit" class="btn primary" aria-disabled={busy || undefined}>{busy ? "Asking your wallet…" : label[ways[0]!]}</button>
            {ways.slice(1).map((way) => <Button key={way} kind="quiet" onClick={() => start(way)}>{label[way]}</Button>)}
          </>
        )}
      </PinForm>
      <div role="alert">{notice && <div class="problem"><p>{notice}</p></div>}</div>
      <p class="small">If your wallet is set to Main Net, the payments are real. Set it to Test Net to try this with test money. The practice wallet always uses test money{installed ? "." : <>. For the others you need <a href="https://varialwallet.com/" target="_blank" rel="noreferrer">Varial</a> (formerly Freighter), in this browser{offered ? " or on your phone" : " on a computer"}.</>}</p>
    </>
  );
}

type Screen = { is: "form" } | { is: "pin"; wrong: boolean } | { is: "wallet" } | { is: "sent"; sent: Sent } | { is: "problem"; text: string };

/** What somebody who stands beside you sees. It is told nothing about which PIN it was. */
function Phone({ phone, state, onGoOn, onPad }: { phone: SendPhone; state: SendState; onGoOn: () => void; onPad: () => void }) {
  const [order, setOrder] = useState<Order>({ to: "", amount: "", coin: "XLM" });
  const [screen, setScreen] = useState<Screen>({ is: "form" });
  const [looking, setLooking] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (screen.is === "sent" || screen.is === "problem") last.current?.focus({ preventScroll: true });
  }, [screen.is]);
  const change = (part: Partial<Order>) => { setOrder((now) => ({ ...now, ...part })); setWrong(null); };
  const goOn = async () => {
    if (looking) return;
    setLooking(true);
    onGoOn();
    const out = await phone.check(order);
    setLooking(false);
    if (out?.status === "problem") return setWrong(problemText(out));
    onPad();
    setScreen({ is: "pin", wrong: false });
  };
  const send = async (pin: string) => {
    setScreen({ is: "wallet" });
    const out = await phone.pay(order, pin);
    if (out.status === "wrong-pin") setScreen({ is: "pin", wrong: true });
    else if (out.status === "problem") setScreen({ is: "problem", text: problemText(out) });
    else setScreen({ is: "sent", sent: out.sent });
  };
  const sum = `${order.amount.trim()} ${order.coin}`;
  return (
    <section class="device phone payphone" aria-label="Your payment">
      <p class="device-top">From {short(state.owner!)}</p>
      {screen.is === "pin" ? (
        <PinPad key={String(screen.wrong)} sum={sum} wrong={screen.wrong} onDone={(pin) => void send(pin)} onBack={() => setScreen({ is: "form" })} />
      ) : screen.is === "wallet" ? (
        <div class="pay-one" role="status">
          <p class="pay-sum">{sum}</p>
          <p class="pay-note">Look at your wallet. Check the sum and the address there, and confirm.</p>
        </div>
      ) : screen.is === "sent" ? (
        <div class="pay-one" ref={last} tabIndex={-1}>
          <p class="pay-sum">{sum}</p>
          <p class="pay-state">Sent</p>
          <p class="pay-note">To {short(screen.sent.to)}. <a href={screen.sent.url} target="_blank" rel="noreferrer">See it on the ledger</a>.</p>
          <Button kind="secondary" onClick={() => { setOrder({ to: "", amount: "", coin: order.coin }); setScreen({ is: "form" }); }}>Done</Button>
        </div>
      ) : screen.is === "problem" ? (
        <div class="pay-one" ref={last} tabIndex={-1}>
          <p class="pay-sum">{sum}</p>
          <p class="pay-note">{screen.text}</p>
          <Button kind="secondary" onClick={() => setScreen({ is: "form" })}>Back</Button>
        </div>
      ) : (
        <form class="sendform" noValidate onSubmit={(e) => { e.preventDefault(); void goOn(); }}>
          <div>
            <label for="to">To</label>
            <textarea id="to" rows={3} value={order.to} spellcheck={false} autocapitalize="characters" autocomplete="off" aria-describedby="to-help" onInput={(e) => change({ to: e.currentTarget.value })}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void goOn(); } }} />
            <p id="to-help" class="small">An address that begins with G. Not an exchange: they need a memo.</p>
            <Button kind="quiet" onClick={() => change({ to: state.owner!, amount: order.amount || "1" })}>To yourself, to try it</Button>
          </div>
          <div class="two">
            <div>
              <label for="amount">Sum</label>
              <input id="amount" type="text" inputMode="decimal" autocomplete="off" value={order.amount} onInput={(e) => change({ amount: e.currentTarget.value })} />
            </div>
            <div>
              <label for="coin">Coin</label>
              <select id="coin" value={order.coin} onChange={(e) => change({ coin: e.currentTarget.value as Order["coin"] })}>
                <option>XLM</option>
                <option>USDC</option>
              </select>
            </div>
          </div>
          <div role="alert">{wrong && <p class="field-error">{wrong}</p>}</div>
          <button type="submit" class="btn primary" aria-disabled={looking || undefined}>{looking ? "Looking…" : "Go on"}</button>
        </form>
      )}
    </section>
  );
}

/** Shown right after the PINs were chosen, on a normal day, and never again. */
function HandOver({ link, onDone }: { link: string; onDone: () => void }) {
  return (
    <section class="slip sisterphone" aria-labelledby="give">
      <h2 id="give">Give this link to your sister</h2>
      <p>Or to anybody you trust. Her page shows which of your payments calls for help, and it can send her an alert when it is closed. It cannot spend anything.</p>
      <div class="foundbuttons">
        <CopyButton text={link} label="Copy the link" done="Link copied" />
        <a class="btn quiet" href={link} target="_blank" rel="noreferrer">Open her page</a>
      </div>
      <p><strong>From now on, always pay from this page.</strong> When your wallet signs something and nobody typed a PIN, her page shows that too. Then she asks you whether it was you.</p>
      <p class="small">Try it once together: pay yourself 1 XLM with your alarm PIN. It costs at most 0.01 XLM. This page will not tell you that the alarm went out. Hers will.</p>
      <Button kind="quiet" onClick={onDone}>She has it. Hide it here</Button>
    </section>
  );
}

/** For whoever tries this with the practice wallet: the way around the PIN, and what her page makes of it. */
function AroundIt({ wallet }: { wallet: PracticeWallet }) {
  const [state, setState] = useState<"ready" | "sending" | "failed" | { url: string }>("ready");
  const pay = async () => {
    if (state === "sending") return;
    setState("sending");
    setState(await wallet.payByItself().then((url) => ({ url }), () => "failed" as const));
  };
  return (
    <section class="slip" aria-labelledby="around">
      <h2 id="around">“Not on that page. Open your wallet and pay there.”</h2>
      <p>Then nobody types a PIN. Try it: this is the practice wallet by itself. It pays 1 XLM of test money.</p>
      <Button kind="secondary" disabled={state === "sending"} onClick={() => void pay()}>{state === "sending" ? "Paying…" : "Pay without a PIN"}</Button>
      <div role="status">
        {typeof state === "object" && <p><strong>Paid.</strong> <a href={state.url} target="_blank" rel="noreferrer">See it on the ledger</a>. In a few seconds your sister’s page says “Used without a PIN”.</p>}
        {state === "failed" && <p class="field-error">The test network did not take it. Try again.</p>}
      </div>
    </section>
  );
}

function Words() {
  const { code } = __EVIDENCE__;
  return (
    <section class="how">
      <h2>What does it do for me in a robbery?</h2>
      <p>Somebody gets to know at once that you are forced to pay, and where you are if you allowed that. The robber sees an ordinary payment, here, in your wallet and on the ledger.</p>
      <h2>Does it save the money?</h2>
      <p>No. From an ordinary account everything leaves at once, with either PIN. Keep little there. <a href={OWN}>Savings that wait a day</a> can be stopped, and so can <a href={FORCED}>our vault</a>, but both are new and unaudited and run with test money only.</p>
      <h2>Is it safe to use this page?</h2>
      <p>This page never sees your wallet’s key and holds no money. It makes one payment, and your wallet shows you the address and the sum before you sign: open “Transaction details” there. If your wallet gave back anything else, it would not be sent. We have made four small payments of real money with it, between two accounts of ours. Nobody outside has checked this page. {code && <a href={`${code}/blob/main/sdk/src/send.ts`} target="_blank" rel="noreferrer">Read how it works</a>}</p>
      <h2>What if they make me pay another way?</h2>
      <p>In the wallet itself there is no PIN of ours to type. So a few seconds later her page says “Used without a PIN”. It cannot know whether that was you, so she has to ask. She also sees it when somebody has your phone or your secret words and pays without you.</p>
      <h2>Can they tell that I have an alarm?</h2>
      <p>Your payments come from an address with a number in it, with either PIN. Somebody who knows this project can see that you use this page. Which PIN you typed, nobody can see but your sister.</p>
      <h2>What it cannot promise</h2>
      <p>Nobody has shown that alarm PINs make robberies safer. Do first what keeps you unhurt.</p>
    </section>
  );
}

export function SendPage({ phone, apps, where }: SendPort) {
  const [state, setState] = useState<SendState>(() => phone.getState());
  const [seed, setSeed] = useState<Uint8Array | null>(() => phone.alarmSeed());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const there = !!state.owner;
  useEffect(() => {
    document.documentElement.dataset.time = "day";
    document.title = "Pay from the wallet you have. Rob This Vault";
    if (!there) return;
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [there]);
  const start = async (app: AppId, pin: string, alarm: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const out = await phone.create({ app, ...(await apps.open(app)), pin, alarm });
      if (out?.status === "problem") setNotice(problemText(out));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Something broke on our side.");
    }
    setState(phone.getState());
    setSeed(phone.alarmSeed());
    setBusy(false);
  };
  return (
    <>
      <main class="watch forced latch send">
        {there ? (
          <>
            <H1>Pay from your wallet</H1>
            <p class="lede">On {NETWORK[state.where!]}. Type either of your two PINs, then confirm in your wallet.</p>
            {seed && <HandOver link={helperLink(state.owner!, seed)} onDone={() => { phone.forgetSeed(); setSeed(null); }} />}
            <Phone phone={phone} state={state} onGoOn={() => apps.prepare(state.app, state.owner!, state.where!)} onPad={where.warmUp} />
            {state.app === "practice" && <AroundIt wallet={apps.practice} />}
          </>
        ) : <Start apps={apps} where={where} busy={busy} notice={notice} onStart={(...how) => void start(...how)} />}
        <Words />
      </main>
      <PracticeWindow wallet={apps.practice} />
      <PhoneWindow phone={apps.phone} />
      <footer class="honesty">
        <p>No contract of ours, no custody. This page is unaudited.</p>
        <p><a href="/">What is this?</a></p>
        {there && !busy && <p><Button kind="quiet" onClick={() => { phone.reset(); where.useExample(); setSeed(null); setState(phone.getState()); }}>Forget these PINs and start over</Button></p>}
      </footer>
    </>
  );
}
