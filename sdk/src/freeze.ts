/** The panic button: the code from the card, turned into one `set_frozen(true)`. */
import { softwareSigner } from "./auth";
import { toHex } from "./bytes";
import type { ChainPort } from "./chain";
import { vaultCalls, type Verifiers } from "./contract";
import type { Outcome } from "./engine-types";
import { decodePanicCode, panicKey } from "./panic";
import { callWithRule, ruleOf } from "./rules";
import { problem } from "./submit";
import type { InvokeContract } from "./xdr";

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
  const key = panicKey(seed);
  // A well-formed code for some other vault: ask the vault, and send nothing.
  const enrolled = (await chain.readConfig(vault)).freezeKeys.some((k) => toHex(k.publicKey) === toHex(key.publicKey));
  if (!enrolled) return problem("wrong-code", "That code does not freeze this vault. Check the card.");
  return callWithRule(chain,
    { vault, call: vaultCalls(vault).setFrozen(true), signers: [softwareSigner(key.scalar)], verifiers, ...(twins ? { twins } : {}) },
    (rules) => ruleOf(rules, "Freeze"));
}
