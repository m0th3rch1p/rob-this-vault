/**
 * The latch and the hidden alarm in a wallet made with Stellar's own Smart Account Kit. Everything is real, on testnet.
 * The wallet and the calls are the kit's. `rob-this-vault` adds the settings of the latch and the number that hides an alarm.
 *
 *   npm install && npm start       about a minute
 */
import { Keypair, Operation, contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  LEDGERS_PER_DAY, TESTNET, TestnetChain, WALLET_PROGRAMS, alarmSight, carriesAlarm, feeKeyFromSeed, hideAlarm, latchCodeSigner, latchOn, latchParams, placeIn, placeText, randomBytes, signedBy,
} from "rob-this-vault";
import { SmartAccountKit, type TransactionResult } from "smart-account-kit";
import { terminalPasskey } from "../passkey.ts";

const PROGRAM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1"; // the kit's current wallet program
const VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F"; // the kit's passkey verifier on testnet
const { rpcUrl, passphrase: networkPassphrase, explorer, contracts: { latch }, dollar: { contract: dollars } } = TESTNET;
const usd = (n: number) => BigInt(n) * 10_000_000n;

let wrong = 0;
function show(what: string, out: TransactionResult, expected: "goes through" | "is refused"): string {
  if (out.success !== (expected === "goes through")) wrong++;
  console.log(`${what} ${out.success ? "goes through" : "is refused"}`, out.success ? `${explorer}/tx/${out.hash}` : `(${out.error.message.split("\n")[0]!.slice(0, 120)})`);
  return out.success ? out.hash : "";
}

// An account that pays the network's fees, and test money. Neither has any power over the wallet.
const seed = randomBytes(32);
const fees = await feeKeyFromSeed(seed);
const chain = new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: async () => fees });
await chain.ensureAccount(fees);
await chain.outfit(fees, [{ key: fees, dollars: usd(100) }]);

// 1. A wallet, as in the kit's own guide. In a browser, leave out the last line: the phone's passkey is used.
const kit = new SmartAccountKit({
  rpcUrl, networkPassphrase, accountWasmHash: PROGRAM, webauthnVerifierAddress: VERIFIER, deployerSecret: Keypair.fromRawEd25519Seed(seed).secret(), indexerUrl: false,
  ...terminalPasskey(),
});
const { contractId: wallet } = await kit.createWallet("Example", "owner", { autoSubmit: true });
await chain.sendDollars(fees, wallet, usd(100));
console.log(`A wallet with $100: ${explorer}/contract/${wallet}`);
const ordinary = show("Before the latch, $30 at once", await kit.transfer(dollars, fees.address, 30), "goes through");

// 2. The latch: $15 a day at once, a day of waiting for the rest, a paper code that can only freeze, two helpers.
const paper = latchCodeSigner(randomBytes(16));
const helpers = [Keypair.random().publicKey(), Keypair.random().publicKey()];
const settings = xdr.ScVal.fromXdr(latchParams({ token: dollars, daily: usd(15), delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
show("One signature: the latch", await kit.signAndSubmitAdmin(await kit.policies.add(0, latch, settings)), "goes through");
show("The other $70 at once", await kit.transfer(dollars, fees.address, 70), "is refused");
show("Taking the latch off", await kit.signAndSubmitAdmin(await kit.policies.remove(0, latch)), "is refused");

// 3. After an alarm PIN: the same payment, and the number that the network picked is replaced by one that calls for help.
const alarmKey = randomBytes(32); // shared with a helper beforehand
const place = { lat: -1.2894, lon: 36.8172, within: 20 }; // from navigator.geolocation, or null
const payment = await contract.AssembledTransaction.buildWithOp(
  Operation.invokeContractFunction({ contract: dollars, function: "transfer", args: [nativeToScVal(wallet, { type: "address" }), nativeToScVal(fees.address, { type: "address" }), nativeToScVal(usd(10), { type: "i128" })] }),
  { contractId: dollars, networkPassphrase, rpcUrl, publicKey: fees.address, method: "transfer", parseResultXdr: (value) => value },
);
const expiration = await chain.latestLedger() + 100;
const { auth } = payment.simulationData.result;
auth.forEach((entry, i) => { auth[i] = xdr.SorobanAuthorizationEntry.fromXdr(hideAlarm(entry.toXdr(), alarmKey, networkPassphrase, expiration, place)); });
const forced = show("$10 after the alarm PIN, with a robber watching,", await kit.signAndSubmit(payment, { expiration }), "goes through");

// 4. On the helper's phone: only the public ledger and the shared key.
for (const [name, hash, expected] of [["The $30", ordinary, false], ["The $10", forced, true]] as const) {
  const { envelopeXdr } = await kit.rpc.getTransaction(hash).then((tx) => ({ envelopeXdr: "envelopeXdr" in tx ? tx.envelopeXdr.toXdr() : new Uint8Array() }));
  const [entry] = signedBy(envelopeXdr, wallet);
  const from = placeIn(alarmKey, networkPassphrase, entry!);
  if (carriesAlarm(alarmSight(alarmKey), networkPassphrase, entry!) !== expected || !!from !== expected) wrong++;
  console.log(name, from ? `is a call for help from ${placeText(from)}` : "is an ordinary payment");
}
console.log(`The page for a helper, on any phone: https://rob-this-vault.blackcat.co.ke/#watch/${wallet}/${Buffer.from(alarmKey).toString("base64url")}`);
const theirs = latchOn(chain, latch, { address: wallet, library: WALLET_PROGRAMS[PROGRAM]!, verifiers: { p256: VERIFIER, webauthn: VERIFIER } });
const frozen = await theirs.freeze(paper);
if (frozen.status !== "accepted") wrong++;
console.log("The paper code freezes the wallet:", frozen.status, frozen.status !== "problem" && frozen.proof.kind === "ledger" ? frozen.proof.url : "");
show("After that, $1", await kit.transfer(dollars, fees.address, 1), "is refused");

console.log(wrong ? `${wrong} step(s) went differently than expected.` : "Every step went as expected.");
process.exit(wrong ? 1 : 0);
