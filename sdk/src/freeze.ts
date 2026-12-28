/** The two ways to freeze from outside the owner's fingerprint: the code on the card, and the alarm PIN. */
import { toHex } from "./bytes";
import type { ChainPort } from "./chain";
import type { VaultSigner } from "./auth";
import { vaultCalls, type VaultConfig, type Verifiers } from "./contract";
import type { Outcome } from "./engine-types";
import { decodePanicCode, panicSigner } from "./panic";
import { callWithRule } from "./rules";
import { problem } from "./submit";
import type { InvokeContract } from "./xdr";

/** One `set_frozen(true)` by an enrolled freeze key. null: the vault does not know this key. */
export async function freezeBy(
  chain: ChainPort, vault: string, key: VaultSigner, verifiers: Verifiers, twins?: InvokeContract[], known?: VaultConfig,
): Promise<Outcome | null> {
  const config = known ?? await chain.readConfig(vault);
  const place = config.freezeKeys.findIndex((k) => toHex(k.publicKey) === toHex(key.publicKey));
  if (place < 0) return null;
  return callWithRule(chain,
    { vault, call: vaultCalls(vault).setFrozen(true), signers: [key], verifiers, ...(twins ? { twins } : {}) },
    // Every freeze key has a rule of its own. The vault adds both to the end of their lists, so they pair up in order.
    (rules) => {
      const own = rules.filter((r) => r.role === "Freeze").sort((a, b) => a.id - b.id)[place];
      if (!own) throw new Error("the vault's freeze keys and rules do not match");
      return own;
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
