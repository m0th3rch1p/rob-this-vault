/**
 * The hidden alarm in an ordinary Stellar account: no contract, the usual fee, and nothing but Stellar's own SDK. Everything
 * is real, on testnet. `rob-this-vault` only works out one number.
 *
 * A payment by such an account carries no random number. But the address that it comes from may carry one. It begins
 * with M then instead of G, and the network leaves the number alone.
 *
 *   npm install && npm start       about 20 seconds
 */
import { Account, Asset, BASE_FEE, Horizon, Keypair, MuxedAccount, Networks, Operation, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { alarmNumber, placeIn, placeText, randomBytes, type ToSign } from "rob-this-vault";

const networkPassphrase = Networks.TESTNET;
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const explorer = "https://stellar.expert/explorer/testnet";

// 1. Two ordinary accounts, with test money.
const [owner, robber] = [Keypair.random(), Keypair.random()];
await Promise.all([owner, robber].map((key) => horizon.friendbot(key.publicKey()).call()));
console.log(`An ordinary account, without a contract: ${explorer}/account/${owner.publicKey()}`);

// 2. A payment. This wallet always sends from an address with a number in it. After an alarm PIN that number calls for help.
const alarmKey = randomBytes(32); // shared with a helper beforehand
const place = { lat: -1.2892, lon: 36.8169, within: 20 }; // from navigator.geolocation, or null
const until = Math.floor(Date.now() / 1000) + 300;

/** What the number is made for: this account, and the sequence number of its transaction. It never uses one twice. Written out here; from version 0.1.4 on the library has it as `fromAccount`, and `signedBy` reads it back. */
function madeFor(address: string, sequence: string): ToSign {
  const bytes = Buffer.alloc(8);
  bytes.writeBigInt64BE(BigInt(sequence));
  return { address, expirationLedger: 0, invocation: bytes };
}

async function pay(amount: string, alarm: boolean): Promise<string> {
  const { sequence: last } = await horizon.loadAccount(owner.publicKey());
  const next = String(BigInt(last) + 1n);
  const number = alarm ? alarmNumber(alarmKey, networkPassphrase, madeFor(owner.publicKey(), next), place) : Buffer.from(randomBytes(8)).readBigInt64BE();
  const sender = new MuxedAccount(new Account(owner.publicKey(), last), BigInt.asUintN(64, number).toString());
  const payment = new TransactionBuilder(sender, { fee: BASE_FEE, networkPassphrase, timebounds: { minTime: 0, maxTime: until } })
    .addOperation(Operation.payment({ destination: robber.publicKey(), asset: Asset.native(), amount })).build();
  payment.sign(owner);
  return (await horizon.submitTransaction(payment)).hash;
}
const [ordinary, forced] = [await pay("15", false), await pay("15", true)];
console.log(`It pays 15 XLM, after the owner's usual PIN: ${explorer}/tx/${ordinary}`);
console.log(`It pays 15 XLM again. Somebody forces the owner, who types the alarm PIN: ${explorer}/tx/${forced}`);

// 3. On the phone of a helper: only the public ledger and the shared key.
let wrong = 0;
for (const [name, hash, expected] of [["The first", ordinary, false], ["The second", forced, true]] as const) {
  const { envelope_xdr: envelope } = await horizon.transactions().transaction(hash).call();
  const { source, sequence } = TransactionBuilder.fromXDR(envelope, networkPassphrase) as Transaction;
  const sender = MuxedAccount.fromAddress(source, sequence);
  const { address, invocation } = madeFor(sender.baseAccount().accountId(), sequence);
  const from = placeIn(alarmKey, networkPassphrase, { credentials: { version: 1, address, nonce: BigInt(sender.id()), signatureExpirationLedger: 0, signature: { t: "void" } }, invocation });
  if (!!from !== expected) wrong++;
  console.log(name, from ? `is a call for help from ${placeText(from)}` : "is an ordinary payment", `(${source.slice(0, 6)}…, number ${sender.id()})`);
}
console.log(`The page for a helper, on any phone: https://rob-this-vault.blackcat.co.ke/#watch/${owner.publicKey()}/${Buffer.from(alarmKey).toString("base64url")}`);
console.log(wrong ? `${wrong} step(s) went differently than expected.` : "Every step went as expected.");
process.exit(wrong ? 1 : 0);
