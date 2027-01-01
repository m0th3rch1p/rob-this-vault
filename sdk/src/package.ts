/** What the npm package `rob-this-vault` offers. The game, its engine and its storage are not part of it. */

// How much could a thief take from this wallet?
export { amount, checkWallet, explain, looksSecret, type Holding, type WalletCheck, type WalletVerdict } from "./exposure";

// The latch: a daily limit, a wait and a freeze for an OpenZeppelin smart account that exists already.
export { attachCalls, createWallet, latchCodeSigner, latchOn, latchParams, latchPolicy, walletCalls, type HelperVote, type LatchOn, type LatchSettings, type LatchState } from "./latch";
export { attachPlan, hasExecute, readAccountRules, type AccountRule, type AttachPlan } from "./smart-account";
export { Rpc } from "./rpc";
export { WALLET_PROGRAMS, authorizeForWallet, signForWallet, type AccountLibrary, type SmartWallet, type WalletKey } from "./oz-account";
// The key of such a wallet can be an ordinary account in a wallet app, which has nothing to add: it signs, as for any website.
export { softwareAccount, type AccountKey } from "./account-key";
// The helper's side of a wallet with the latch: is something waiting, is it frozen, and freeze it.
export { alarmCode, freezeHeld, readHeld, type Held } from "./latch-helper";

// An alarm that hides in the number of a payment, with the place where the phone is. For any account whose signer picks the nonce,
// and for ordinary accounts, which can send from an address with a number in it.
export { alarmNonce, alarmNumber, alarmNumbers, alarmSight, carriesAlarm, fromAccount, hideAlarm, placeIn, readKey, type AnyEntry, type ToSign } from "./hidden-alarm";
// The same for an app that asks other people's wallets to sign, for example with Stellar Wallets Kit: an alarm PIN in front of each.
export { alarmPins, canCarry, helperLink, withAlarm, type AlarmOptions, type AlarmPins, type SignOptions, type SigningWallet } from "./with-alarm";
export { signedBy, withoutPin } from "./signed";
export { mapLink, placeText, type Place } from "./place";
// The helper's side of it: which payments of a wallet call for help?
export { listenForCalls, type Call, type Heard, type Use } from "./calls";

// The vault.
export { backupKey } from "./backup";
export { constructorArgs, tokenCalls, vaultCalls, type VaultKey } from "./contract";
export { callWithRule, ruleOf } from "./rules";
export { freezeAsHelper, freezeWithCode, guardPass, watchVault, type GuardPass } from "./watch";
export type { QueueItem, WatchUpdate, WatchView } from "./engine-types";

// Keys, the network and what a call can end in.
export { SignerDeclined, softwareSigner, type VaultSigner } from "./auth";
export { ChainProblem, TestnetChain, randomBytes, type TestnetChainOptions } from "./chain";
export type { Outcome } from "./engine-types";
export { LEDGERS_PER_DAY } from "./maintenance";
export { TESTNET, type VaultNetwork } from "./network";
export { p256RandomScalar } from "./p256";
export { decodePanicCode, encodePanicCode, panicSigner } from "./panic";
export { contractIdFor, feeKeyFromSeed, type FeeKey } from "./tx";
export { browserPasskeys } from "./webauthn";
