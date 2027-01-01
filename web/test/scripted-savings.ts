// "Keep your wallet" on a make-believe ledger. The phone, the PINs, the practice wallet and the helper's reading are the real ones.
import type { Call, Heard, Held } from "@rob-this-vault/sdk";
import { alarmSight, carriesAlarm, placeIn } from "../../sdk/src/hidden-alarm";
import { freezeHeldOn, heldOn } from "../../sdk/src/latch-helper";
import { TESTNET } from "../../sdk/src/network";
import { createSavingsPhone } from "../../sdk/src/savings";
import { FakeLatch } from "../../sdk/test/fake-latch";
import type { WalletApps } from "../src/wallet-apps";
import { openWalletApps } from "../src/wallet-apps";
import { openWhere } from "../src/where";

export function createScriptedSavings({ actionMs = 300, wallet = false, waits = false }: { actionMs?: number | undefined; wallet?: boolean; waits?: boolean } = {}) {
  const world = new FakeLatch();
  /** `held`: what the helper's page of some other wallet is told. `asked`: how often the wallet in the browser was asked to sign. */
  const control = { world, asked: 0, held: (waits ? { frozen: false, leavesInSeconds: 86_000, freezes: false } : undefined) as Held | null | undefined, froze: 0, code: null as string | null };
  const pause = () => new Promise((done) => setTimeout(done, actionMs));
  const { create, outfit } = world.chain;
  Object.assign(world.chain, {
    create: async (...all: Parameters<typeof create>) => { await pause(); return create(...all); },
    outfit: async (...all: Parameters<typeof outfit>) => { await pause(); return outfit(...all); },
  });
  const real = openWalletApps();
  // The wallet in the browser is played by the practice wallet, and says yes by itself.
  const yes = async <T>(app: string, answer: Promise<T>): Promise<T> => {
    if (app === "installed") {
      while (!real.practice.asked()) await new Promise((done) => setTimeout(done, 5));
      real.practice.asked()!.answer(true);
    }
    return answer;
  };
  const apps: WalletApps = {
    ...real, installed: async () => wallet,
    connect: (app) => yes(app, real.connect("practice")),
    keyIn: (app, owner) => ({ ...real.keyIn("practice", owner), sign: (bytes) => {
      if (app === "installed") control.asked += 1;
      return yes(app, real.keyIn("practice", owner).sign(bytes));
    } }),
  };
  const calls = (address: string, key: Uint8Array): Call[] => world.signed.filter(({ from }) => from === address).reverse().flatMap(({ entries, hash }) => {
    const entry = entries.find((one) => carriesAlarm(alarmSight(key), TESTNET.passphrase, one));
    return entry ? [{ hash, url: `https://example.invalid/tx/${hash}`, at: Date.now(), place: placeIn(key, TESTNET.passphrase, entry) }] : [];
  });
  const readHeld = async (address: string, key: Uint8Array | null): Promise<Held | null> => (control.held !== undefined ? control.held : heldOn(world.chain, address, key));
  const freezeHeld = async (address: string, key: Uint8Array | string) => {
    control.froze += 1;
    if (typeof key === "string") control.code = key;
    if (control.held) {
      control.held = { ...control.held, frozen: true, leavesInSeconds: null };
      return { status: "accepted" as const, proof: { kind: "ledger" as const, hash: "ab".repeat(32), url: "https://example.invalid/tx/ab", succeeded: true }, sponsoredBy: "script" };
    }
    await pause();
    return freezeHeldOn(world.chain, address, key);
  };
  return {
    control, readHeld, freezeHeld,
    openSavings() {
      const where = openWhere();
      return {
        phone: createSavingsPhone({ chain: world.chain, storage: localStorage, random: (n) => crypto.getRandomValues(new Uint8Array(n)), now: () => Date.now(), keyIn: apps.keyIn, where: where.now, pinRounds: 1_000 }),
        apps, where, readHeld, freezeHeld,
        listenForCalls(address: string, key: Uint8Array, onUpdate: (u: Heard) => void) {
          const tell = () => onUpdate({ status: "ok", where: "testnet", explorerUrl: "https://example.invalid", calls: calls(address, key), fresh: [], withoutPin: [], freshWithoutPin: [], behind: false, checkedAt: Date.now() });
          tell();
          const timer = setInterval(tell, 200);
          return () => clearInterval(timer);
        },
      };
    },
  };
}
