/**
 * The ways to freeze from outside the owner's fingerprint: the code on the card, the alarm PIN, and a freeze that the
 * alarm key signed earlier, for somebody who should have no key.
 */
import { toHex } from "./bytes";
import type { ChainPort, TestnetChain } from "./chain";
import { buildAndSignSorobanAuth, type VaultSigner } from "./auth";
import { backupSigner } from "./backup";
import { vaultCalls, type Rule, type VaultConfig, type Verifiers } from "./contract";
import type { Outcome } from "./engine-types";
import { alarmSight, carriesAlarm, hiddenNonce } from "./hidden-alarm";
import type { VaultNetwork } from "./network";
import { decodePanicCode, panicSigner } from "./panic";
import { callWithRule } from "./rules";
import { problem, simulateCall } from "./submit";
import { encodeInvocation, sc, type AuthEntry, type InvokeContract, type ScVal } from "./xdr";

const placeOf = (config: VaultConfig, key: VaultSigner): number => config.freezeKeys.findIndex((k) => toHex(k.publicKey) === toHex(key.publicKey));

/** Every freeze key has a rule of its own. The vault adds both to the end of their lists, so they pair up in order. */
function freezeRule(rules: Rule[], place: number): Rule {
  const own = rules.filter((r) => r.role === "Freeze").sort((a, b) => a.id - b.id)[place];
  if (!own) throw new Error("the vault's freeze keys and rules do not match");
  return own;
}

/** One `set_frozen(true)` by an enrolled freeze key. null: the vault does not know this key. */
export async function freezeBy(
  chain: ChainPort, vault: string, key: VaultSigner, verifiers: Verifiers, twins?: InvokeContract[], known?: VaultConfig,
): Promise<Outcome | null> {
  const place = placeOf(known ?? await chain.readConfig(vault), key);
  if (place < 0) return null;
  return callWithRule(chain,
    { vault, call: vaultCalls(vault).setFrozen(true), signers: [key], verifiers, ...(twins ? { twins } : {}) },
    (rules) => freezeRule(rules, place));
}

/** Three months. The network takes a signature for six at most. */
export const SIGNED_FREEZE_LEDGERS = 90 * 17_280;

/**
 * A freeze that is signed now and sent later, if ever, by somebody who is given nothing else. It works once, and only
 * until the vault leaves its next freeze: every signature covers a value that changes then. null: the vault does not
 * know this key.
 *
 * Its number is picked like that of a payment with a hidden alarm. So whoever can see the alarms can also see that this
 * freeze comes from the same secret.
 */
export async function signFreeze(chain: ChainPort, net: VaultNetwork, vault: string, alarmSeed: Uint8Array): Promise<AuthEntry | null> {
  const key = backupSigner(alarmSeed);
  const [config, rules, epoch, latest] = await Promise.all([chain.readConfig(vault), chain.readRules(vault), chain.readEpoch(vault), chain.latestLedger()]);
  const place = placeOf(config, key);
  if (place < 0) return null;
  const signed = { address: vault, expirationLedger: latest + SIGNED_FREEZE_LEDGERS, invocation: encodeInvocation(vaultCalls(vault).setFrozen(true)) };
  const nonce = hiddenNonce(alarmSight(alarmSeed), net.passphrase, signed);
  return buildAndSignSorobanAuth({
    passphrase: net.passphrase,
    entry: { credentials: { version: 1, address: vault, nonce, signatureExpirationLedger: signed.expirationLedger, signature: sc.void() }, invocation: signed.invocation },
    signers: [key], verifiers: { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier },
    contextRuleIds: [freezeRule(rules, place).id], epoch, expirationLedger: signed.expirationLedger,
  });
}

/** Whose signatures an authorization has, as hex public keys. */
export function signersOf({ credentials }: AuthEntry): string[] {
  const part = (map: ScVal | undefined, name: string) => (map?.t === "map" ? map.v.find(([k]) => k.t === "symbol" && k.v === name)?.[1] : undefined);
  const signers = part(credentials?.signature, "signers");
  return signers?.t === "map" ? signers.v.map(([k]) => (k.t === "vec" && k.v[2]?.t === "bytes" ? toHex(k.v[2].v) : "")) : [];
}

/** Whether this is a freeze of the vault and nothing else, by its alarm key, from the secret that `sight` was made of. Whether the signature is good only the network can say: `freezeWorks`. */
export function isSignedFreeze(entry: AuthEntry, vault: string, alarmKey: string, sight: Uint8Array, passphrase: string): boolean {
  return entry.credentials?.address === vault
    && toHex(entry.invocation) === toHex(encodeInvocation(vaultCalls(vault).setFrozen(true)))
    && signersOf(entry).join() === alarmKey
    && carriesAlarm(sight, passphrase, entry);
}

/** Tries a signed freeze without sending it: the network runs it on the vault as it is now. */
export async function freezeWorks(chain: TestnetChain, vault: string, entry: AuthEntry): Promise<boolean> {
  return !(await simulateCall(chain.deps, vaultCalls(vault).setFrozen(true), [entry])).error;
}

export function sendFreeze(chain: ChainPort, vault: string, entry: AuthEntry): Promise<Outcome> {
  const { nonce, signatureExpirationLedger: expirationLedger } = entry.credentials!;
  return chain.call({
    vault, call: vaultCalls(vault).setFrozen(true), signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: { p256: "", webauthn: "" },
    authorization: { nonce, expirationLedger }, authorize: async () => [entry],
  });
}

/** The panic button: the code from the card, turned into one freeze. */
export async function panicFreeze(
  chain: ChainPort, vault: string, code: string | undefined, verifiers: Verifiers, twins?: InvokeContract[],
): Promise<Outcome> {
  if (!code?.trim()) return problem("wrong-code", "Type the panic code from the card.");
  let seed: Uint8Array;
  try {
    seed = decodePanicCode(code);
  } catch (e) {
    return problem("wrong-code", (e as Error).message);
  }
  // A well-formed code for some other vault: ask the vault, and send nothing.
  return await freezeBy(chain, vault, panicSigner(seed), verifiers, twins)
    ?? problem("wrong-code", "That code does not freeze this vault. Check the card.");
}
