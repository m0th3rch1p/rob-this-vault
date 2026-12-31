/**
 * Signing for a smart account of another make: any contract built on OpenZeppelin's `stellar-accounts`. Its releases ask
 * for slightly different bytes, so a wallet says which one it has.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { signAsAccount, type AccountKey } from "./account-key";
import { authDigest, authPayloadScVal, delegated, digestPreimage, signaturePayload, type ExternalSignature, type VaultSigner } from "./auth";
import { concat } from "./bytes";
import type { Verifiers } from "./contract";
import { randomNonce, type SignedCall } from "./submit";
import { encodeInvocation, encodeScVal, sc, type AddressCredentials, type AuthEntry, type InvokeContract, type ScVal } from "./xdr";

/** The release its program was built with: 5 for 0.5, 7 for 0.7, 8 for 0.8. */
export type AccountLibrary = 5 | 7 | 8;

export interface SmartWallet {
  address: string;
  library: AccountLibrary;
  verifiers: Verifiers;
}

/** What can be a key of such a wallet: a key of its own, or the account in a wallet app that its owner has already. */
export type WalletKey = VaultSigner | AccountKey;
const isAccount = (key: WalletKey): key is AccountKey => key.kind === "account";
export const walletKeyScVal = (wallet: Pick<SmartWallet, "verifiers">, key: WalletKey): ScVal =>
  isAccount(key) ? delegated(key.address) : sc.vec([sc.symbol("External"), sc.address(wallet.verifiers[key.kind]), sc.bytes(key.publicKey)]);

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
  return (await authorizeForWallet(passphrase, wallet, signers, ruleId, call, nonce, expirationLedger))[0]!;
}

/** The same with accounts among the keys. Each of them signs an entry of its own, after the wallet's. */
export async function authorizeForWallet(
  passphrase: string, wallet: SmartWallet, keys: WalletKey[], ruleId: number, call: InvokeContract, nonce: bigint, expirationLedger: number,
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): Promise<[AuthEntry, ...AuthEntry[]]> {
  const credentials: AddressCredentials = { version: 1, address: wallet.address, nonce, signatureExpirationLedger: expirationLedger, signature: sc.void() };
  const invocation = encodeInvocation(call);
  const signed = signaturePayload(passphrase, credentials, invocation);
  const digest = digestFor(wallet, signed, ruleId);
  const signatures: ExternalSignature[] = [];
  const accounts: AuthEntry[] = [];
  for (const key of keys) {
    if (!isAccount(key)) signatures.push({ verifier: wallet.verifiers[key.kind], publicKey: key.publicKey, signature: await key.sign(digest) });
    else if (wallet.library !== 8) throw new Error("An account is a key only for wallets built with release 0.8 here: the older ones ask for something else, and that is not tried.");
    else accounts.push(await signAsAccount(passphrase, key, { contract: wallet.address, fn: "__check_auth", args: [digestPreimage(wallet.address, signed, [ruleId])] }, randomNonce(random), expirationLedger));
  }
  const payload = authPayloadScVal(signatures, [ruleId], accounts.map((entry) => entry.credentials!.address));
  // Before 0.7 it was the signatures alone, and the wallet looked for a rule that fits.
  const signature: ScVal = wallet.library === 5 ? sc.vec([(payload as { v: Array<[ScVal, ScVal]> }).v[1]![1]]) : payload;
  return [{ credentials: { ...credentials, signature }, invocation }, ...accounts];
}

/** A call the wallet makes, ready for `chain.call`. `nonce` picks its number: see hidden-alarm.ts. */
export function walletCall(
  passphrase: string, wallet: SmartWallet, call: InvokeContract, keys: WalletKey[], twins: InvokeContract[] = [], ruleId = 0, nonce?: SignedCall["nonce"],
): SignedCall {
  return {
    vault: wallet.address, call, signers: keys.filter((key) => !isAccount(key)), ruleId, epoch: new Uint8Array(32), verifiers: wallet.verifiers, ...(twins.length ? { twins } : {}), ...(nonce ? { nonce } : {}),
    authorize: (c, number, expiry) => authorizeForWallet(passphrase, wallet, keys, ruleId, c, number, expiry),
  };
}
