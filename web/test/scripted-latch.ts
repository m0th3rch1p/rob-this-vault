// The latch page without a network. The money rules are those of contracts/latch: $15 a day, everything else waits, a freeze stops all.
import type { LatchAction, LatchDemo, LatchDemoState, Outcome } from "@rob-this-vault/sdk";

const HASH = "ab".repeat(32);
const yes = (): Outcome => ({ status: "accepted", proof: { kind: "ledger", hash: HASH, url: `https://example.invalid/tx/${HASH}`, succeeded: true }, sponsoredBy: "script" });
const no = (code: number, name: string): Outcome => ({ status: "refused", code, name, proof: code === 7704 ? { kind: "simulation", ledger: 6_500_000 } : { kind: "ledger", hash: HASH, url: `https://example.invalid/tx/${HASH}`, succeeded: false } });

export function createScriptedLatch({ actionMs = 300 }: { actionMs?: number } = {}): LatchDemo {
  let state: LatchDemoState = { phase: "empty", step: null, view: null, attempts: [], code: null };
  const listeners = new Set<(s: LatchDemoState) => void>();
  const set = (patch: Partial<LatchDemoState>) => {
    state = { ...state, ...patch };
    for (const tell of listeners) tell(state);
  };
  const pause = () => new Promise((done) => setTimeout(done, actionMs));
  let cents = 10_000;
  let spent = 0;
  let latched = false;
  let frozen = false;
  const look = () => set({ view: { address: `C${"A".repeat(55)}`, balanceCents: cents, atOnceCents: frozen ? 0 : latched ? Math.min(cents, 1_500 - spent) : cents, latched, frozen } });
  const pay = (amount: number): Outcome => {
    if (frozen) return no(7704, "Frozen");
    if (latched && amount > 1_500 - spent) return no(7705, "MustWait");
    if (latched) spent += amount;
    cents -= amount;
    return yes();
  };
  const play: Record<LatchAction, () => Outcome> = {
    "take-some": () => pay(3_000),
    "take-rest": () => pay(cents),
    lunch: () => pay(1_000),
    attach: () => { latched = true; return yes(); },
    freeze: () => { frozen = true; return yes(); },
    "take-off": () => no(frozen ? 7704 : 7705, "MustWait"),
    "add-key": () => no(frozen ? 7704 : 7705, "MustWait"),
  };
  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    create: async () => {
      set({ phase: "creating", step: "money", code: "7KQ2-M4XD-9TRA-0VHE-51NB-CW8J-6PYF" });
      await pause();
      set({ step: "wallet" });
      await pause();
      set({ step: "fill" });
      await pause();
      cents = 10_000;
      spent = 0;
      latched = frozen = false;
      set({ phase: "ready", step: null });
      look();
      return null;
    },
    attempt: async (action) => {
      await pause();
      const outcome = play[action]();
      set({ attempts: [...state.attempts, { id: state.attempts.length + 1, action, outcome }] });
      look();
      return outcome;
    },
    reset: () => set({ phase: "empty", step: null, view: null, attempts: [], code: null }),
  };
}
