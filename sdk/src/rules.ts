/**
 * Signing against the right context rule. The vault gives rules new ids when it leaves a
 * freeze, so an id is read just before signing and never kept.
 */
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

/** `pick` is null for calls that need no signature. A refusal that only reflects a changed rule id is retried once. */
export async function callWithRule(
  chain: ChainPort, input: Omit<SignedCall, "ruleId">, pick: ((rules: Rule[]) => Rule) | null,
): Promise<Outcome> {
  const current = async () => (pick ? pick(await chain.readRules(input.vault)).id : 0);
  let ruleId = await current();
  for (let tries = 0; ; tries++) {
    const out = await chain.call({ ...input, ruleId });
    if (out.status !== "refused" || !pick) return out;
    const now = await current();
    if (now === ruleId) return out;
    // The rule changed under the signature: that says nothing about what the vault allows.
    if (tries > 0) return problem("rpc", "The vault changed while this was being signed. Try again.");
    ruleId = now;
  }
}
