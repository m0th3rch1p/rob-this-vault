/**
 * An ordinary Stellar account as the key of a smart wallet: the account in the wallet app that somebody has already.
 *
 * OpenZeppelin's smart accounts take such an account as a key (`Signer::Delegated`). The smart wallet then asks the
 * account for an authorization of its own, and the app signs that in its own window, as it does for any website. So a
 * page can give somebody a savings wallet with a limit, a wait and an alarm, and the app needs no change and no update.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { SignerDeclined, networkId } from "./auth";
import { decodeStrKey } from "./bytes";
import { ed25519Sign, ed25519Verify } from "./ed25519";
import type { FeeKey } from "./tx";
import { XdrWriter, encodeInvocation, sc, type AuthEntry, type InvokeContract } from "./xdr";

export interface AccountKey {
  kind: "account";
  /** G… */
  address: string;
  /** `signAuthEntry` of a wallet app: Ed25519 over the SHA-256 of these bytes, which are a HashIDPreimage in XDR. */
  sign(preimage: Uint8Array): Promise<Uint8Array>;
}

/** The same for a program that holds the account's secret itself. */
export const softwareAccount = ({ address, seed }: FeeKey): AccountKey => ({ kind: "account", address, sign: (preimage) => ed25519Sign(sha256(preimage), seed) });

/** The bytes an account signs so that a contract may act for it in this one call. */
export const accountPreimage = (passphrase: string, invocation: Uint8Array, nonce: bigint, expirationLedger: number): Uint8Array =>
  new XdrWriter().u32(9).opaque(networkId(passphrase)).u64(nonce).u32(expirationLedger).raw(invocation).bytes();

/** One authorization by an ordinary account. An app that signs with another account, or something else, is caught here and not by the network. */
export async function signAsAccount(passphrase: string, key: AccountKey, call: InvokeContract, nonce: bigint, expirationLedger: number): Promise<AuthEntry> {
  const invocation = encodeInvocation(call);
  const preimage = accountPreimage(passphrase, invocation, nonce, expirationLedger);
  const publicKey = decodeStrKey(key.address).payload;
  const signature = await key.sign(preimage);
  if (signature.length !== 64 || !(await ed25519Verify(signature, sha256(preimage), publicKey))) {
    throw new SignerDeclined("Your wallet app signed with another account, or for another network. Nothing was sent.");
  }
  return {
    credentials: {
      version: 1, address: key.address, nonce, signatureExpirationLedger: expirationLedger,
      signature: sc.vec([sc.struct({ public_key: sc.bytes(publicKey), signature: sc.bytes(signature) })]),
    },
    invocation,
  };
}
