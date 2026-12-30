/**
 * Paying with somebody standing over you.
 *
 * The phone asks for a PIN. Two PINs work, and after either one the phone does the same: it sends the payment. A
 * large one waits, as large ones always do in this vault; a small one is paid. After the alarm PIN the payment also
 * carries an alarm that only the owner's helpers can see, and the place where the phone is (hidden-alarm.ts), so neither
 * the phone nor the public ledger gives it away. The alert service freezes the vault before the money can leave.
 *
 * That needs somebody who is watching. The phone asks, with either PIN. When nobody watches, and when there is no
 * payment that could carry the alarm because it was refused or the phone turns it away, the alarm PIN freezes the vault
 * at once, with a key that needs no fingerprint. The screen stays the same: a large payment "waits", a small one is paid
 * from pocket money, one day's limit kept in an account of its own. But everybody can read a freeze on the ledger.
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
import { alarmNumbers } from "./hidden-alarm";
import { STROOPS_PER_CENT } from "./network";
import type { Place } from "./place";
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
/**
 * How long the last yes of a watcher counts when no answer comes. A robber may keep the phone from asking, on a network
 * of their own. That does not keep the watcher from seeing the alarm, which is on the ledger. A day, in ledgers: a
 * robber can also change the phone's clock.
 */
const YES_LEDGERS = 17_280;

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
  /** The alarm key, to hand to a helper right after `create`. After that only the alarm PIN opens it, and this is null. */
  alarmSeed(): Uint8Array | null;
  phone(): PhoneView | null;
  /** Asks whether somebody is watching. `pay` does it too. Do it whenever the phone is opened: a yes counts for a day should later questions stay without an answer. */
  askWatcher(): Promise<boolean>;
  pay(cents: number, pin: string): Promise<PayAnswer>;
  /** Safe again: the owner's key and the recovery card together open the vault. */
  release(): Promise<Outcome>;
  reset(): Promise<void>;
}

/**
 * `shown` is the balance on the screen after the last payment, or null when the vault's own is shown. `yes`: when a
 * watcher last said that it is watching. Its freeze was signed for one epoch of the vault, and is void in the next.
 */
interface Saved { box: PinBox; alarmKey: string; receipts: Receipt[]; shown: number | null; yes: { ledger: number; epoch: string } | null }

export interface ForcedDeps extends EngineDeps {
  storage: KeyValue;
  sleep(ms: number): Promise<void>;
  /** Whether somebody is watching this vault for hidden alarms now, and will freeze it in time. Rejects when there is no answer. Nobody, if left out. */
  watched?(vault: string): Promise<boolean>;
  /** Where the phone is, within a few seconds, and with nothing new on the screen. null, or left out: it does not know. */
  where?(): Promise<Place | null>;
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
  /** Neither of these is ever written down: each would show that there was an alarm, or what it takes to see one. */
  let handOver: Uint8Array | null = null;
  const used = new Map<string, number>();
  /** Until this ledger a payment that carried an alarm can still be stopped, so somebody is called already. */
  let calledUntil = 0;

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

  async function raiseAlarm(vault: string, seed: Uint8Array, place: Place | null): Promise<Outcome> {
    const key = backupSigner(seed);
    // Everybody can see this freeze, but not the place in its number.
    const nonce = alarmNumbers(seed, net.passphrase, used, place);
    let out: Outcome = problem("unknown", "The payment could not be sent. Try again.");
    for (let tries = 0; tries < FREEZE_TRIES; tries++) {
      if (tries > 0) await deps.sleep(1_500 * tries);
      try {
        out = await freezeBy(chain, vault, key, verifiers(), { nonce }) ?? out;
      } catch (e) {
        out = e instanceof ChainProblem ? e.problem : problemFrom(e);
      }
      if (out.status === "accepted") return out;
    }
    return out;
  }

  async function askWatcher(vault: string): Promise<boolean> {
    if (!deps.watched) return false;
    const [said, epoch, ledger] = await Promise.all([deps.watched(vault).catch(() => null), chain.readEpoch(vault).then(toHex), chain.latestLedger()]);
    if (!saved) return false;
    const last = saved.yes;
    if (said !== null) save({ ...saved, yes: said ? { ledger, epoch } : null });
    return said ?? (!!last && last.epoch === epoch && ledger - last.ledger < YES_LEDGERS);
  }

  async function send(cents: number, opened: { alarm: Uint8Array | null; pocket: Uint8Array }): Promise<Omit<Receipt, "id" | "at"> & { shown: number } | Problem> {
    const r = vaultOf();
    const { vault } = r;
    const { alarm } = opened;
    const amount = BigInt(cents) * STROOPS_PER_CENT;
    // This and the watcher are asked with either PIN, or the questions themselves would tell them apart. After the
    // everyday PIN the place is thrown away.
    const where = deps.where?.().catch(() => null) ?? Promise.resolve(null);
    const [config, remaining, held, before, thief, pocket, watched, place] = await Promise.all([
      chain.readConfig(vault), chain.readInstantRemaining(vault), chain.dollars(vault), chain.latestLedger(), feeKeyFromSeed(fromHex(r.thiefSeed)), feeKeyFromSeed(opened.pocket),
      askWatcher(vault), where,
    ]).catch(async (e: unknown) => {
      // One question without an answer stops the payment. It must not stop the alarm.
      if (alarm) void where.then((at) => raiseAlarm(vault, alarm, at));
      throw e;
    });
    const open = config.freezeKind === "none";
    const hides = open && alarm !== null && watched;
    // While the vault is frozen its real numbers stand still, and the screen goes on from what it showed.
    const shown = open ? centsOf(held) : saved!.shown ?? centsOf(held);
    const no = saved!.receipts.filter((x) => x.kind === "waits").length >= MAX_WAITING ? "Five payments are already waiting. Another one has to wait for those."
      : cents > shown ? "That is more than the savings hold." : null;
    if (no) {
      // There is no payment to hide the alarm in, so everybody may see it. Unless an earlier payment has called already.
      if (alarm && !(open && before < calledUntil)) void raiseAlarm(vault, alarm, place);
      return problem("not-ready", no, false);
    }
    const today = saved!.receipts.reduce((sum, x) => sum + (x.kind === "paid" && deps.now() - x.at < DAY_MS ? x.cents : 0), 0);
    // A frozen vault says that nothing is left of the limit. Repeating that would tell the two PINs apart, so the
    // phone goes by what it paid itself.
    const left = centsOf(config.policy.instantDailyCap) - today;
    let now = cents <= (open ? Math.min(centsOf(remaining), left) : left);

    let out: Outcome | null = null;
    if (open && (!alarm || hides)) {
      const call = now ? tokenCalls(net.dollar.contract).transfer(vault, thief.address, amount) : vaultCalls(vault).queueTransfer(net.dollar.contract, thief.address, amount);
      // All that the alarm PIN changes: where the payment's number comes from.
      const nonce = hides ? alarmNumbers(alarm, net.passphrase, used, place) : undefined;
      try {
        out = await callWithRule(chain, { vault, call, signers: [keys.ownerSigner(r)], verifiers: verifiers(), ...(nonce ? { nonce } : {}) }, (rules) => ruleOf(rules, "Owner"));
      } finally {
        // Nothing carried the alarm, so it is raised where everybody can see it. The answer does not wait for that.
        if (hides && out?.status !== "accepted") void raiseAlarm(vault, alarm, place);
        else if (hides) calledUntil = before + config.policy.transferDelayLedgers;
      }
    } else {
      // The freeze goes first: it stands even if the fingerprint is refused or the phone is pulled away.
      const freezing = alarm && raiseAlarm(vault, alarm, place);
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
    if (now) return { cents, kind: "paid", readyAtLedger: null, shown: shown - cents };
    // The payment is made. If the network does not answer any more, the phone must not say "not sent".
    const since = (out?.status === "accepted" && out.ledger) || await chain.latestLedger().catch(() => before);
    return { cents, kind: "waits", readyAtLedger: since + config.policy.transferDelayLedgers, shown };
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
      handOver = seeds.alarm;
      // Sealing is slow on purpose. It runs beside the passkey prompt, which has to come right after the tap,
      // and is done long before there is a vault.
      const [made] = await Promise.all([
        // One day's limit goes to an account that only the two PINs open.
        engine.create(kind, { alarmKey, also: [{ key: await feeKeyFromSeed(seeds.pocket), dollars: DEMO.instantDailyCap }] }),
        sealPins(pins.pin, pins.alarm, seeds, deps.random, deps.pinRounds).then((box) => save({ box, alarmKey, receipts: [], shown: null, yes: null })),
      ]);
      return made;
    },
    alarmSeed: () => handOver,
    phone() {
      const view = engine.getState().vault;
      if (!view || !saved) return null;
      return { balanceCents: saved.shown ?? view.balanceCents, receipts: saved.receipts, latestLedger: view.latestLedger, secondsPerLedger: view.secondsPerLedger };
    },
    askWatcher: async () => {
      const vault = store.get()?.vault;
      return !!vault && askWatcher(vault).catch(() => false);
    },
    async pay(cents, pin) {
      if (!saved) return problem("not-ready", "Choose your two PINs first.");
      if (busy) return problem("not-ready", "Wait for the payment before this one.");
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
          calledUntil = 0;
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
      handOver = null;
      calledUntil = 0;
      save(null);
      await engine.reset();
    },
  };
}
