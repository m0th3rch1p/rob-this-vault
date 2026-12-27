/**
 * Signing against the right context rule and epoch. The vault redraws the epoch each time it
 * leaves a freeze, which voids every earlier signature, so neither value is ever kept.
 */
import { toHex } from "./bytes";
import type { ChainPort } from "./chain";
import { ChainProblem } from "./chain";
import type { Rule } from "./contract";
import type { Outcome } from "./engine-types";
import { problem, type SignedCall } from "./submit";

export function ruleOf(rules: Rule[], role: Rule["role"], args?: number[]): Rule {
  const found = rules.find((r) => r.role === role && (!args || args.every((a, i) => Number(r.args[i]) === a)));
  if (!found) throw new ChainProblem(problem("not-ready", "That key is not enrolled in the vault any more.", false));
  return found;
}

/**
 * `pick` is null for calls that need no signature. The rule and the epoch are read together,
 * just before signing. If either changed while a signature was failing, it is retried once:
 * such a failure says nothing about what the vault allows.
 */
export async function callWithRule(
  chain: ChainPort, input: Omit<SignedCall, "ruleId" | "epoch">, pick: ((rules: Rule[]) => Rule) | null,
): Promise<Outcome> {
  if (!pick) return chain.call({ ...input, ruleId: 0, epoch: new Uint8Array(32) });
  const current = async () => {
    const [rules, epoch] = await Promise.all([chain.readRules(input.vault), chain.readEpoch(input.vault)]);
    return { ruleId: pick(rules).id, epoch };
  };
  let signed = await current();
  for (let tries = 0; ; tries++) {
    const out = await chain.call({ ...input, ...signed });
    // Only outcomes that leave nothing in flight are retried. A stale signature is one of the two.
    if (out.status !== "refused" && !(out.status === "problem" && out.reason === "unknown")) return out;
    const now = await current();
    if (now.ruleId === signed.ruleId && toHex(now.epoch) === toHex(signed.epoch)) return out;
    if (tries > 0) return problem("rpc", "The vault changed while this was being signed. Try again.");
    signed = now;
  }
}
