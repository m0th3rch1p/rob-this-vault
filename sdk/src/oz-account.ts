/**
 * Signing for a smart account of another make: any contract built on OpenZeppelin's `stellar-accounts`, the library
 * most smart wallets on Stellar use. Its releases ask for slightly different bytes, so a wallet says which one it has.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, authPayloadScVal, signaturePayload, type ExternalSignature, type VaultSigner } from "./auth";
import { concat } from "./bytes";
import type { Verifiers } from "./contract";
import type { SignedCall } from "./submit";
import { encodeInvocation, encodeScVal, sc, type AddressCredentials, type AuthEntry, type InvokeContract, type ScVal } from "./xdr";

/** The release its program was built with: 5 for 0.5, 7 for 0.7, 8 for 0.8. */
export type AccountLibrary = 5 | 7 | 8;

export interface SmartWallet {
  address: string;
  library: AccountLibrary;
  verifiers: Verifiers;
}

/** The programs smart wallets on mainnet run, by the hash of their code. `scripts/programs.mjs` fetches them. */
export const WALLET_PROGRAMS: Readonly<Record<string, AccountLibrary>> = {
  c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1: 8,
  "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a": 7,
  f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783: 5,
  "3e51f5b222dec74650f0b33367acb42a41ce497f72639230463070e666abba2c": 7,
  "91a2cd56ba1a75d78eeb8ddc5d1841c5d439b7726a140bc84c850f73396298a9": 7,
};

function digestFor(wallet: SmartWallet, payload: Uint8Array, ruleId: number): Uint8Array {
  if (wallet.library === 5) return payload;
  if (wallet.library === 7) return sha256(concat(payload, encodeScVal(sc.vec([sc.u32(ruleId)]))));
  return authDigest(wallet.address, payload, [ruleId]);
}

/** One authorization by the wallet. With no signers it is a call that only a policy of the wallet can let through. */
export async function signForWallet(
  passphrase: string, wallet: SmartWallet, signers: VaultSigner[], ruleId: number, call: InvokeContract, nonce: bigint, expirationLedger: number,
): Promise<AuthEntry> {
  const credentials: AddressCredentials = { version: 1, address: wallet.address, nonce, signatureExpirationLedger: expirationLedger, signature: sc.void() };
  const invocation = encodeInvocation(call);
  const digest = digestFor(wallet, signaturePayload(passphrase, credentials, invocation), ruleId);
  const signatures: ExternalSignature[] = [];
  for (const signer of signers) signatures.push({ verifier: wallet.verifiers[signer.kind], publicKey: signer.publicKey, signature: await signer.sign(digest) });
  const payload = authPayloadScVal(signatures, [ruleId]);
  // Before 0.7 it was the signatures alone, and the wallet looked for a rule that fits.
  const signature: ScVal = wallet.library === 5 ? sc.vec([(payload as { v: Array<[ScVal, ScVal]> }).v[1]![1]]) : payload;
  return { credentials: { ...credentials, signature }, invocation };
}

/** A call the wallet makes, ready for `chain.call`. */
export function walletCall(passphrase: string, wallet: SmartWallet, call: InvokeContract, signers: VaultSigner[], twins: InvokeContract[] = [], ruleId = 0): SignedCall {
  return {
    vault: wallet.address, call, signers, ruleId, epoch: new Uint8Array(32), verifiers: wallet.verifiers, ...(twins.length ? { twins } : {}),
    authorize: async (c, nonce, expiry) => [await signForWallet(passphrase, wallet, signers, ruleId, c, nonce, expiry)],
  };
}
