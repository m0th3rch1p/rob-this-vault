import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ActionId, Attempt, EngineState, Outcome, OwnerKind, RobberyEngine } from "@rob-this-vault/sdk";
import { problemText, title, verdict } from "./copy";
import { FRESH, type Memory, type Scene, sceneFor } from "./story";
import { Bar, Footer, type Ctx, type Notice } from "./parts";
import { Card, Creating, Ending, Frozen, Lost, Matured, Opening, Return, Thief, Victim } from "./scenes";

const STORE = "orbit-web";
type Saved = Memory & { address?: string; kind?: OwnerKind };

function load(): Saved {
  try {
    return { ...FRESH, ...JSON.parse(localStorage.getItem(STORE) ?? "{}") };
  } catch {
    return { ...FRESH };
  }
}

const NIGHT: Scene[] = ["opening", "creating", "thief", "matured", "lost", "return"];
export const narrow = () => matchMedia("(max-width: 59.99rem)").matches;

export function App({ engine, banner }: { engine: RobberyEngine; banner: string | null }) {
  const [state, setState] = useState<EngineState>(() => engine.getState());
  const [saved, setSaved] = useState<Saved>(load);
  const [pending, setPending] = useState<ActionId | "create" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [said, setSaid] = useState("");
  const [passkeys, setPasskeys] = useState<boolean | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const inflight = useRef(false);
  /** The newest attempt when the running action was started: anything newer is its answer. */
  const sentAfter = useRef<string | undefined>(undefined);
  /** Set when the judge's own action produced the newest slip, so focus can follow it. */
  const followUp = useRef(false);
  const returning = useRef(engine.getState().phase === "ready" && !!load().address);

  const remember = useCallback((patch: Partial<Saved>) => {
    setSaved((old) => {
      const next = { ...old, ...patch };
      try {
        localStorage.setItem(STORE, JSON.stringify(next));
      } catch {
        /* private mode: the story still runs, it just will not survive a reload */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const stop = engine.subscribe(setState);
    setState(engine.getState());
    void engine.passkeysAvailable().then(setPasskeys, () => setPasskeys(false));
    const net = () => setOnline(navigator.onLine);
    addEventListener("online", net);
    addEventListener("offline", net);
    return () => {
      stop();
      removeEventListener("online", net);
      removeEventListener("offline", net);
    };
  }, [engine]);

  // Memory belongs to one vault; a different vault starts the story fresh.
  const address = state.vault?.address;
  const stale = !!address && !!saved.address && saved.address !== address;
  const memory: Saved = stale ? { ...FRESH, kind: saved.kind } : saved;
  useEffect(() => {
    if (address && saved.address !== address) remember(stale ? { ...FRESH, address } : { address });
  }, [address, saved.address, stale, remember]);

  const scene = sceneFor(state, memory);

  // The welcome belongs to the screen the person came back to, and leaves with it or at their next action.
  const welcomed = useRef(scene);
  if (welcomed.current !== scene) returning.current = false;
  const lastScene = useRef<Scene | null>(null);
  // Before the screen is painted: a later focus move would take the cursor from someone already typing the panic code.
  useLayoutEffect(() => {
    document.documentElement.dataset.time = NIGHT.includes(scene) ? "night" : "day";
    document.documentElement.dataset.scene = scene;
    if (lastScene.current && lastScene.current !== scene) {
      setNotice(null);
      followUp.current = false;
      scrollTo(0, 0);
      getSelection()?.removeAllRanges();
      document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
    lastScene.current = scene;
  }, [scene]);

  const attempts = state.attempts.length;
  useEffect(() => {
    if (!followUp.current) return;
    const slip = document.getElementById("slip");
    if (!slip) return;
    followUp.current = false;
    // A double click on the button would otherwise leave the whole result highlighted.
    getSelection()?.removeAllRanges();
    // On a phone the result and its next step take over the top of the screen.
    if (narrow()) scrollTo(0, 0);
    else slip.scrollIntoView({ block: "nearest" });
    (slip.querySelector<HTMLElement>("[data-next]") ?? slip).focus({ preventScroll: true });
  }, [attempts, pending]);

  useEffect(() => {
    if (notice) document.querySelector(".problem")?.scrollIntoView({ block: "nearest" });
  }, [notice]);

  const act = useCallback(
    async (action: ActionId, input?: { panicCode?: string }) => {
      if (inflight.current) return;
      inflight.current = true;
      returning.current = false;
      sentAfter.current = engine.getState().attempts.at(-1)?.id;
      setPending(action);
      setNotice(null);
      setSaid(`${title(action)}. Asking the network.`);
      const wiped = engine.getState().vault?.queue ?? [];
      let outcome: Outcome;
      try {
        outcome = await engine.attempt(action, input);
      } catch (error) {
        outcome = { status: "problem", reason: "unknown", detail: String(error), retryable: true };
      }
      if (action === "panic-freeze" && outcome.status === "accepted") remember({ wiped });
      if (action === "finalize-recovery") await engine.refresh().catch(() => {});
      const after = engine.getState();
      inflight.current = false;
      setPending(null);
      const done = action === "finalize-recovery" && after.vault?.originalOwnerRevoked;
      const badCode =
        action === "panic-freeze" && (outcome.status === "refused" || (outcome.status === "problem" && outcome.reason === "wrong-code"));
      if (done && outcome.status !== "accepted") {
        setSaid("Recovery was already finished. The new phone owns the vault.");
      } else if (badCode) {
        // The engine says what is wrong with a code (too short, a typing mistake, another vault).
        const text = outcome.status === "problem" && /^[A-Z].{8,200}\.$/.test(outcome.detail) ? outcome.detail : "That code did not freeze the vault. Check it against the card.";
        setSaid(`Not frozen. ${text}`);
        setNotice({ title: "Not frozen", text, detail: outcome.status === "refused" ? outcome.name : "", retry: null });
      } else if (outcome.status === "problem") {
        const text = problemText(outcome);
        setSaid(`App problem, not a refusal. ${text}`);
        setNotice({ title: "App problem, not a refusal", text, detail: outcome.detail, retry: outcome.retryable ? () => void act(action, input) : null });
      } else if (after.vault) {
        followUp.current = true;
        const result = verdict({ id: "", action, actor: "anyone", at: 0, outcome } as Attempt, after.vault);
        if (result) setSaid(`${result.stamp}. ${result.sentence}`);
      }
    },
    [engine, remember],
  );

  const create = useCallback(
    async (kind: OwnerKind) => {
      if (inflight.current) return;
      inflight.current = true;
      setPending("create");
      setNotice(null);
      remember({ ...FRESH, kind, address: undefined });
      setSaid("Building your vault.");
      let outcome: Outcome;
      try {
        outcome = await engine.create(kind);
      } catch (error) {
        outcome = { status: "problem", reason: "unknown", detail: String(error), retryable: true };
      }
      inflight.current = false;
      setPending(null);
      if (outcome.status === "accepted") {
        setSaid("Your vault is ready.");
      } else {
        const text = outcome.status === "problem" ? problemText(outcome) : "The network rejected this setup step.";
        setSaid(`Setup did not finish. ${text}`);
        setNotice({ title: "Setup did not finish", text: /^Nothing |\. Nothing /.test(text) ? text : `${text} Nothing you did is lost.`, detail: outcome.status === "problem" ? outcome.detail : outcome.name, retry: null });
      }
    },
    [engine, remember],
  );

  const reset = useCallback(async () => {
    if (inflight.current) return;
    await engine.reset();
    try {
      localStorage.removeItem(STORE);
    } catch {
      /* nothing stored */
    }
    setSaved({ ...FRESH });
    setNotice(null);
    setPending(null);
    returning.current = false;
    setState(engine.getState());
  }, [engine]);

  const busy = pending ?? state.busy;
  const asking = pending && pending !== "create" && state.attempts.at(-1)?.id === sentAfter.current ? pending : null;
  useEffect(() => {
    const waiting = asking && document.getElementById("asking");
    if (!waiting) return;
    if (narrow()) scrollTo(0, 0);
    else waiting.scrollIntoView({ block: "nearest" });
    waiting.focus({ preventScroll: true });
  }, [asking]);
  const ctx: Ctx = { state, scene, memory, busy, asking, notice, passkeys, act, create, reset, remember };

  return (
    <>
      {banner && <p class="devbanner">{banner}</p>}
      <a class="skip" href="#main">Skip to the story</a>
      {state.vault && scene !== "creating" && <Bar ctx={ctx} />}
      {(!online || state.connection === "offline") && <p class="net">You are offline. Nothing can be sent until the connection is back.</p>}
      {online && state.connection === "slow" && <p class="net">The test network is slow. Still waiting.</p>}
      <main id="main" tabIndex={-1}>
        {returning.current && state.vault && <p class="welcome">Welcome back. Your vault is where you left it.</p>}
        {scene === "opening" && <Opening ctx={ctx} />}
        {scene === "creating" && <Creating ctx={ctx} />}
        {scene === "card" && <Card ctx={ctx} />}
        {scene === "thief" && <Thief ctx={ctx} />}
        {(scene === "victim") && <Victim ctx={ctx} />}
        {scene === "frozen" && <Frozen ctx={ctx} />}
        {scene === "matured" && <Matured ctx={ctx} />}
        {scene === "lost" && <Lost ctx={ctx} />}
        {scene === "return" && <Return ctx={ctx} />}
        {scene === "ending" && <Ending ctx={ctx} />}
      </main>
      <Footer ctx={ctx} />
      <p class="sr" role="status" aria-live="polite">{said}</p>
    </>
  );
}
