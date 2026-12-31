/**
 * The latch, for the person whose link has the alarm key. A wallet with the latch has written an announced payment down
 * and nothing more, so whoever hears the call for help can still stop it. The alarm key is one of the wallet's codes for
 * that: it freezes, and it can do nothing else.
 */
import type { VaultSigner } from "./auth";
import { toHex } from "./bytes";
import type { TestnetChain } from "./chain";
import type { Outcome } from "./engine-types";
import { latchCodeSigner, latchOn } from "./latch";
import { TESTNET } from "./network";
import { keylessChain } from "./watch";

/** The public half goes into the latch's settings, after the paper code. */
export const alarmCode = (alarmKey: Uint8Array): VaultSigner => latchCodeSigner(alarmKey);

export interface Held {
  frozen: boolean;
  /** How long until the first announced payment can leave. null: none waits. 0: it can leave now. */
  leavesInSeconds: number | null;
  /** This alarm key freezes the wallet. Whoever has none can still use the paper code. */
  freezes: boolean;
}

// The latch asks nothing about the wallet's own program, so its release does not matter here.
const on = (chain: TestnetChain, address: string) =>
  latchOn(chain, TESTNET.contracts.latch, { address, library: 8, verifiers: { p256: TESTNET.contracts.p256Verifier, webauthn: TESTNET.contracts.webauthnVerifier } });
const publicChain = (fetchFn?: typeof fetch) => keylessChain(fetchFn ?? ((input, init) => globalThis.fetch(input, init)));

/** null: a wallet without our latch, or an ordinary account. What it sends is gone at once. On testnet. */
export async function heldOn(chain: TestnetChain, address: string, alarmKey: Uint8Array | null): Promise<Held | null> {
  if (!address.startsWith("C")) return null;
  const [state, ledger] = await Promise.all([on(chain, address).state(), chain.latestLedger()]);
  if (!state) return null;
  const alive = state.waiting.filter((one) => one.expiresAtLedger >= ledger);
  const first = Math.min(...alive.map((one) => one.readyAtLedger));
  return {
    frozen: state.frozenBy !== null,
    leavesInSeconds: alive.length ? Math.max(0, first - ledger) * TESTNET.ledgerSeconds : null,
    freezes: alarmKey !== null && state.settings.codes.some((code) => toHex(code) === toHex(alarmCode(alarmKey).publicKey)),
  };
}

/** With the alarm key, or with the code from the paper. */
export const freezeHeldOn = (chain: TestnetChain, address: string, key: Uint8Array | string): Promise<Outcome> => on(chain, address).freeze(typeof key === "string" ? key : alarmCode(key));

export const readHeld = (address: string, alarmKey: Uint8Array | null, options: { fetch?: typeof fetch } = {}): Promise<Held | null> => heldOn(publicChain(options.fetch), address, alarmKey);
export const freezeHeld = (address: string, key: Uint8Array | string, options: { fetch?: typeof fetch } = {}): Promise<Outcome> => freezeHeldOn(publicChain(options.fetch), address, key);
