/**
 * "Rob this vault", on Stellar's main network. Its phone is stolen, it is frozen, and we left it like that for everybody.
 * The phone's keys are no secret: each is the SHA-256 of a sentence. So the robber is you.
 *
 * Nothing is ever sent from here. The network is asked what it would do, which costs nothing and changes nothing. It runs
 * the vault's program on the ledger as it is now, with your signature, and says what it would say to any robber.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { softwareSigner } from "./auth";
import { utf8 } from "./bytes";
import { TestnetChain } from "./chain";
import { decodeAmount, tokenCalls, vaultCalls, type Rule } from "./contract";
import { ERROR_NAMES, contractErrorCode } from "./errors";
import { MAINNET_READ, TESTNET } from "./network";
import { Unreachable, type FetchLike } from "./rpc";
import { ruleOf } from "./rules";
import { AUTH_LIFETIME_LEDGERS, randomNonce, signCall, simulateCall } from "./submit";
import { sc, type InvokeContract } from "./xdr";

/** The key that pays, and the key that calls for help and freezes. */
export const PHONE_WORDS = "rob this vault: the key of the stolen phone";
export const ALARM_WORDS = "rob this vault: the alarm key of the stolen phone";

export interface OpenVault {
  address: string;
  /** Where the money would go. */
  robber: string;
  /** What the first attempt asks for, in the smallest unit of the vault's token: 0.01, which its limit would allow. */
  some: bigint;
}
/** There are 0.05 KALE in it, a coin that anybody can farm and that is worth next to nothing. */
export const OPEN_VAULT: OpenVault = { address: "CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2", robber: "CDMREBXH5DOSWK4LOBZJB4TGL57A2KSMZTBNY3XF6VENYOJYIJUJ4S6Z", some: 100_000n };

/** What the vault means by its number, in plain words. */
export const WHY_NOT: Record<number, string> = { 107: "Frozen", 3002: "It takes a second key" };

export type RobId = "send" | "all" | "thaw" | "helpers";
export interface RobAnswer {
  id: RobId;
  /** Why the vault says no. null: it would let this happen. */
  refused: { code: number; name: string } | null;
}
/** The network, and a second server in case the first does not answer. */
export type AskedNetwork = Pick<typeof TESTNET, "passphrase" | "rpcUrl" | "spareRpcUrl">;
const MAINNET: AskedNetwork = { passphrase: MAINNET_READ.passphrase, rpcUrl: MAINNET_READ.rpcUrls[0], spareRpcUrl: MAINNET_READ.rpcUrls[1] };

/** Tries four ways to the money with the stolen phone's key, one after the other, and says what is in the vault. */
export async function tryToRob(fetchFn: FetchLike, onAnswer: (answer: RobAnswer) => void, { address, robber, some } = OPEN_VAULT, net = MAINNET): Promise<{ left: bigint }> {
  const chain = new TestnetChain({
    net: { ...TESTNET, ...net }, fetch: fetchFn, sponsors: [],
    // Only a name to ask in. Its owner is not asked for anything.
    feeKey: async () => ({ address: net.passphrase === MAINNET.passphrase ? MAINNET_READ.dollar.issuer : TESTNET.dollar.issuer, seed: new Uint8Array(32) }),
  });
  const { deps } = chain;
  const [{ verifiers, policy, guardians }, rules, epoch] = await Promise.all([chain.readConfig(address), chain.readRules(address), chain.readEpoch(address)]);
  const left = decodeAmount(await chain.view(policy.token, "balance", [sc.address(address)]));
  const phone = { vault: address, signers: [softwareSigner(sha256(utf8(PHONE_WORDS)))], epoch, verifiers };
  const calls = vaultCalls(address);
  // Each under the rule that allows such a thing. The one for thawing asks for a second key.
  const tries: Array<[RobId, Rule["role"], InvokeContract]> = [
    ["send", "Owner", tokenCalls(policy.token).transfer(address, robber, some)],
    ["all", "Owner", calls.queueTransfer(policy.token, robber, left)],
    ["thaw", "Unfreeze", calls.setFrozen(false)],
    ["helpers", "Owner", calls.queueChange({ type: "SetGuardians", keys: guardians.slice(0, 2) })],
  ];
  for (const [id, role, call] of tries) {
    const auth = await signCall(deps, { ...phone, call, ruleId: ruleOf(rules, role).id }, call, randomNonce(deps.random), await deps.rpc.latestLedger() + AUTH_LIFETIME_LEDGERS);
    const { error } = await simulateCall(deps, call, auth);
    const code = error === undefined ? null : contractErrorCode(error);
    // Anything but the vault's own no would prove nothing.
    if (error !== undefined && (code === null || !(code in ERROR_NAMES))) throw new Unreachable(`the network could not run it: ${error.slice(0, 200)}`);
    onAnswer({ id, refused: code === null ? null : { code, name: ERROR_NAMES[code]! } });
  }
  return { left };
}
