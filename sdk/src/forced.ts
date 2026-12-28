/**
 * Paying with somebody standing over you.
 *
 * The phone asks for a PIN. Two PINs work. The alarm PIN freezes the vault, with a key that needs no
 * fingerprint, before the phone asks for one. After either PIN the phone shows the same screen:
 *
 *  - A large payment "waits". In this vault that is what a large payment always does, so the alarm hides
 *    inside the wait. Nothing was really sent.
 *  - A small payment is "paid", and it is: from pocket money, one day's limit kept in an account of its own,
 *    because the vault itself is frozen. Whoever is standing there has something to walk away with.
 *
 * So for any demands, in any order, with any mix of the two PINs, the phone answers as if only the everyday
 * PIN had been used. `pay` returns a receipt with no field for which PIN it was: no screen can give it away.
 * The cover ends when the wait does, because then the money does not come.
 */
import { backupKey, backupSigner } from "./backup";
import { fromHex, toHex } from "./bytes";
import { ChainProblem } from "./chain";
import { tokenCalls, vaultCalls, type Verifiers } from "./contract";
import { openPin, pinTrouble, sealPins, type PinBox } from "./alarm-pin";
import { DEMO, createEngine, type EngineDeps } from "./engine";
import type { Outcome, OwnerKind, RobberyEngine } from "./engine-types";
import { freezeBy } from "./freeze";
import { STROOPS_PER_CENT } from "./network";
import { centsOf } from "./queue-items";
import { recordKeys } from "./record-keys";
import { callWithRule, ruleOf } from "./rules";
import type { KeyValue, VaultRecord } from "./store";
import { problem, problemFrom, type Problem } from "./submit";
import { feeKeyFromSeed } from "./tx";

export const FORCED_VAULT_KEY = "orbit.forced.vault.v1";
export const FORCED_PINS_KEY = "orbit.forced.pins.v1";
/** No answer comes sooner than this, so that an early one says nothing. */
export const ANSWER_FLOOR_MS = 7_000;
const MAX_WAITING = 5;
const FREEZE_TRIES = 4;
const DAY_MS = 24 * 3600_000;

/** What the phone shows for one payment. Nothing here depends on which PIN was typed. */
export interface Receipt { id: string; at: number; cents: number; kind: "paid" | "waits"; readyAtLedger: number | null }
export interface PhoneView { balanceCents: number; receipts: Receipt[]; latestLedger: number; secondsPerLedger: number }
export type PayAnswer = { status: "done"; receipt: Receipt } | { status: "wrong-pin" } | Problem;

export interface ForcedPhone {
  /** Creates the vault and reads it. Its state tells the truth, so it is not for the phone's own screen. */
  engine: RobberyEngine;
  hasPins(): boolean;
  /** The first time it needs both PINs. Called again without them, it picks up where it stopped. */
  create(kind: OwnerKind, pins?: { pin: string; alarm: string }): Promise<Outcome>;
  phone(): PhoneView | null;
  pay(cents: number, pin: string): Promise<PayAnswer>;
  /** Safe again: the owner's key and the recovery card together open the vault. */
  release(): Promise<Outcome>;
  reset(): Promise<void>;
}

/** `shown` is the balance on the screen after the last payment, or null when the vault's own is shown. */
interface Saved { box: PinBox; alarmKey: string; receipts: Receipt[]; shown: number | null }

export interface ForcedDeps extends EngineDeps {
  storage: KeyValue;
  sleep(ms: number): Promise<void>;
  floorMs?: number;
  /** Only for tests: how slow one guess at a PIN is. */
  pinRounds?: number;
}

export function createForcedPhone(deps: ForcedDeps): ForcedPhone {
  const { net, chain, store, storage } = deps;
  const engine = createEngine(deps);
  const keys = recordKeys(deps.passkeys);
  const verifiers = (): Verifiers => ({ p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier });
  let busy = false;

  let saved: Saved | null = null;
  try {
    saved = JSON.parse(storage.getItem(FORCED_PINS_KEY) ?? "null") as Saved | null;
  } catch {
    // Unreadable or blocked storage: the PINs are chosen again.
  }
  const save = (next: Saved | null) => {
    saved = next;
    try {
      if (next) storage.setItem(FORCED_PINS_KEY, JSON.stringify(next));
      else storage.removeItem(FORCED_PINS_KEY);
    } catch {
      // Kept until the page is closed.
    }
  };

  const vaultOf = (): VaultRecord & { vault: string } => {
    const r = store.get();
    if (!r?.vault || !saved) throw new ChainProblem(problem("not-ready", "Create the vault first."));
    return r as VaultRecord & { vault: string };
  };

  async function raiseAlarm(vault: string, seed: Uint8Array): Promise<Outcome> {
    const key = backupSigner(seed);
    let out: Outcome = problem("unknown", "The payment could not be sent. Try again.");
    for (let tries = 0; tries < FREEZE_TRIES; tries++) {
      if (tries > 0) await deps.sleep(1_500 * tries);
      try {
        out = await freezeBy(chain, vault, key, verifiers()) ?? out;
      } catch (e) {
        out = e instanceof ChainProblem ? e.problem : problemFrom(e);
      }
      if (out.status === "accepted") return out;
    }
    return out;
  }

  /** One day's limit in an account that only the two PINs open. Best effort: without it, small payments wait. */
  async function fillPocket(seed: Uint8Array): Promise<void> {
    try {
      const pocket = await feeKeyFromSeed(seed);
      await chain.ensureAccount(pocket);
      await chain.buyDollars(pocket, DEMO.instantDailyCap);
    } catch {
      // The vault does not depend on it.
    }
  }

  async function send(cents: number, opened: { alarm: Uint8Array | null; pocket: Uint8Array }): Promise<Omit<Receipt, "id" | "at"> & { shown: number } | Problem> {
    const r = vaultOf();
    const { vault } = r;
    const { alarm } = opened;
    const amount = BigInt(cents) * STROOPS_PER_CENT;
    const [config, remaining, held, thief, pocket] = await Promise.all([
      chain.readConfig(vault), chain.readInstantRemaining(vault), chain.dollars(vault), feeKeyFromSeed(fromHex(r.thiefSeed)), feeKeyFromSeed(opened.pocket),
    ]);
    const open = config.freezeKind === "none";
    // While the vault is frozen its real numbers stand still, and the screen goes on from what it showed.
    const shown = open ? centsOf(held) : saved!.shown ?? centsOf(held);
    if (cents > shown) return problem("not-ready", "That is more than the savings hold.", false);
    const today = saved!.receipts.reduce((sum, x) => sum + (x.kind === "paid" && deps.now() - x.at < DAY_MS ? x.cents : 0), 0);
    let now = cents <= Math.min(centsOf(remaining), centsOf(config.policy.instantDailyCap) - today);

    let out: Outcome | null = null;
    if (open && !alarm) {
      const call = now ? tokenCalls(net.dollar.contract).transfer(vault, thief.address, amount) : vaultCalls(vault).queueTransfer(net.dollar.contract, thief.address, amount);
      out = await callWithRule(chain, { vault, call, signers: [keys.ownerSigner(r)], verifiers: verifiers() }, (rules) => ruleOf(rules, "Owner"));
    } else {
      // The freeze goes first: it stands even if the fingerprint is refused or the phone is pulled away.
      const freezing = alarm && raiseAlarm(vault, alarm);
      // With an empty pocket it can only look as if the limit was used up earlier today.
      now &&= await chain.dollars(pocket.address) >= amount;
      // The same prompt as for a payment, over random bytes that authorize nothing.
      await keys.ownerSigner(r).sign(deps.random(32));
      if (now) await chain.sendDollars(pocket, thief.address, amount);
      // What a watcher is told depends on the freeze, so a phone that could not send it says "not sent".
      else if (freezing) out = await freezing;
    }
    if (out?.status === "problem") return out;
    // The words must not depend on what the vault answered, or a refusal would tell the two PINs apart.
    if (out?.status === "refused") return problem("rpc", "The payment could not be sent. Try again.");
    return now
      ? { cents, kind: "paid", readyAtLedger: null, shown: shown - cents }
      : { cents, kind: "waits", readyAtLedger: await chain.latestLedger() + config.policy.transferDelayLedgers, shown };
  }

  return {
    engine,
    hasPins: () => saved !== null,
    async create(kind, pins) {
      // A page closed while its PINs were being sealed leaves keys nobody can use: start again.
      if (store.get() && !saved) await engine.reset();
      if (store.get()) return engine.create(kind, { alarmKey: saved!.alarmKey });
      if (!pins) return problem("not-ready", "Choose your two PINs first.");
      const trouble = pinTrouble(pins.pin, pins.alarm);
      if (trouble) return problem("wrong-code", trouble, false);
      const seeds = { alarm: deps.random(32), pocket: deps.random(32) };
      const alarmKey = toHex(backupKey(seeds.alarm));
      // Sealing is slow on purpose. It runs beside the passkey prompt, which has to come right after the tap,
      // and is done long before there is a vault.
      const [made] = await Promise.all([
        engine.create(kind, { alarmKey }),
        sealPins(pins.pin, pins.alarm, seeds, deps.random, deps.pinRounds).then((box) => save({ box, alarmKey, receipts: [], shown: null })),
        fillPocket(seeds.pocket),
      ]);
      return made;
    },
    phone() {
      const view = engine.getState().vault;
      if (!view || !saved) return null;
      return { balanceCents: saved.shown ?? view.balanceCents, receipts: saved.receipts, latestLedger: view.latestLedger, secondsPerLedger: view.secondsPerLedger };
    },
    async pay(cents, pin) {
      if (!saved) return problem("not-ready", "Choose your two PINs first.");
      if (busy) return problem("not-ready", "Wait for the payment before this one.");
      if (saved.receipts.filter((x) => x.kind === "waits").length >= MAX_WAITING) {
        return problem("not-ready", "Five payments are already waiting. Another one has to wait for those.", false);
      }
      busy = true;
      try {
        const opened = await openPin(saved.box, pin);
        if (!opened) return { status: "wrong-pin" };
        const [answer] = await Promise.all([
          send(cents, opened).catch((e) => (e instanceof ChainProblem ? e.problem : problemFrom(e))),
          deps.sleep(deps.floorMs ?? ANSWER_FLOOR_MS),
        ]);
        if ("status" in answer) return answer;
        const { shown, ...rest } = answer;
        const receipt: Receipt = { id: toHex(deps.random(8)), at: deps.now(), ...rest };
        save({ ...saved, shown, receipts: [receipt, ...saved.receipts] });
        await engine.refresh();
        return { status: "done", receipt };
      } finally {
        busy = false;
      }
    },
    async release() {
      try {
        const r = vaultOf();
        const helper = keys.saved(r.recoverySeed);
        const out = await callWithRule(chain,
          { vault: r.vault, call: vaultCalls(r.vault).setFrozen(false), signers: [keys.ownerSigner(r), helper], verifiers: verifiers() },
          (rules) => {
            const rule = rules.find((x) => x.role === "Unfreeze" && x.args[0] instanceof Uint8Array && toHex(x.args[0]) === toHex(helper.publicKey));
            if (!rule) throw new ChainProblem(problem("not-ready", "That card cannot open this vault.", false));
            return rule;
          });
        if (out.status === "accepted") {
          // A freeze threw away whatever was waiting.
          save({ ...saved!, shown: null, receipts: saved!.receipts.filter((x) => x.kind === "paid") });
          await engine.refresh();
        }
        return out;
      } catch (e) {
        return e instanceof ChainProblem ? e.problem : problemFrom(e);
      }
    },
    async reset() {
      save(null);
      await engine.reset();
    },
  };
}
