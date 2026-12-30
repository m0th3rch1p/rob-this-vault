// The forced payment on a make-believe ledger. Only the network and the fingerprint prompt are pretended here:
// the PINs, the phone and the watcher are the SDK's own, so what the tests compare is what people get.
import { createForcedPhone } from "../../sdk/src/forced";
import { createRobberTest } from "../../sdk/src/robber-test";
import type { Place } from "../../sdk/src/place";
import { RecordStore, type KeyValue } from "../../sdk/src/store";
import { sendFreeze, signFreeze } from "../../sdk/src/freeze";
import { freezeWith, watchWith } from "../../sdk/src/watch";
import type { AuthEntry } from "../../sdk/src/xdr";
import { Ledger, NET, fakePasskeys } from "../../sdk/test/fake-chain";
import type { WatchUpdate } from "@maweng/orbit-sdk";

export function createScriptedForced(storage: KeyValue, { floorMs = 1_500, ledgerMs = 5_000, noPasskeys = false, noGuard = false, where }: { floorMs?: number; ledgerMs?: number; noPasskeys?: boolean; noGuard?: boolean; where?: () => Promise<Place | null> } = {}) {
  const ledger = new Ledger();
  const control = { ledger, prompts: 0, cancel: false, offset: 0, asked: 0, blocked: false };
  ledger.clock = () => 6_400_000 + Math.floor(Date.now() / ledgerMs) + control.offset;
  const passkeys = fakePasskeys();
  const schedule = (run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  };
  const call = ledger.call.bind(ledger);
  // The fake chain does not sign, so the prompt of a real payment is counted here.
  ledger.call = async (input) => {
    for (const signer of input.signers) if (signer.kind === "webauthn") await signer.sign(new Uint8Array(32));
    const out = await call(input);
    // Every transaction closes a ledger.
    control.offset += 1;
    return out;
  };
  const phone = createForcedPhone({
    net: NET, chain: ledger, storage, store: new RecordStore(storage, "scripted.forced.vault"),
    random: (n) => crypto.getRandomValues(new Uint8Array(n)), now: () => Date.now(), schedule,
    // Pauses between tries are as short as the script's other waits.
    sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, floorMs))), floorMs, pinRounds: 1_000,
    watched: async (vault) => {
      control.asked += 1;
      if (control.blocked) throw new Error("no answer");
      return !noGuard && guard.stands(vault);
    },
    ...(where ? { where } : {}),
    passkeys: {
      ...passkeys,
      available: async () => !noPasskeys,
      signer: (key) => ({
        ...passkeys.signer(key),
        sign: async () => {
          control.prompts += 1;
          if (control.cancel) throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
          return new Uint8Array(4);
        },
      }),
    },
  });
  const watchForced = (address: string, onUpdate: (u: WatchUpdate) => void, options: { alarmSeed?: Uint8Array | null } = {}) =>
    watchWith({ net: NET, chain: ledger, now: () => Date.now(), schedule }, address, onUpdate, 100, options.alarmSeed);
  const freezeAsHelper = (address: string, seed: Uint8Array) => freezeWith({ net: NET, chain: ledger }, address, seed);
  // What the alert service does with a signed freeze. It has no news to send here.
  const signed = new Map<string, { freeze: AuthEntry; epoch: string }>();
  const stands = async (address: string) => signed.get(address)?.epoch === String(ledger.epoch);
  const guard = {
    async give(address: string, seed: Uint8Array) {
      const epoch = String(ledger.epoch);
      const freeze = noGuard ? null : await signFreeze(ledger, NET, address, seed);
      if (!freeze) return false;
      if (!signed.has(address)) {
        watchForced(address, async (u) => {
          if (u.status === "ok" && u.view.hidden && u.view.hidden.freezesAtLedger <= u.view.latestLedger && await stands(address)) void sendFreeze(ledger, address, signed.get(address)!.freeze);
        }, { alarmSeed: seed });
      }
      signed.set(address, { freeze, epoch });
      return true;
    },
    stands,
  };
  return { control, phone, watchForced, freezeAsHelper, guard };
}

/** Every vault of the robber test has a make-believe ledger of its own. */
export function createScriptedRobbers(storage: Storage, options: { floorMs?: number; ledgerMs?: number } = {}) {
  const control = { ledgers: [] as Ledger[] };
  const test = createRobberTest({
    storage, passkeys: fakePasskeys(), random: (n) => crypto.getRandomValues(new Uint8Array(n)), now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 50))),
    phone: (own) => {
      const made = createScriptedForced(own, options);
      control.ledgers.push(made.control.ledger);
      return made.phone;
    },
  });
  return { control, test };
}
