/**
 * The hidden alarm in a wallet made with Passkey Kit, exactly as the kit is. Everything is real, on testnet. The wallet and
 * the calls are the kit's. `rob-this-vault` changes one number in a payment, between making it and signing it.
 *
 *   npm install && npm start       under a minute
 */
import { Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { PasskeyKit, SACClient } from "passkey-kit";
import { MemoryStorage } from "passkey-kit/storage";
import { TESTNET, TestnetChain, alarmSight, carriesAlarm, feeKeyFromSeed, hideAlarm, placeIn, placeText, randomBytes, signedBy } from "rob-this-vault";
import { terminalPasskey } from "../passkey.ts";

const PROGRAM = "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e"; // the wallet program in the kit's own guide
const { rpcUrl, passphrase: networkPassphrase, explorer, dollar: { contract: dollars } } = TESTNET;
const usd = (n: number) => BigInt(n) * 10_000_000n;

// An account that pays the network's fees, and test money. It has no power over the wallet. It is also who gets paid here.
const seed = randomBytes(32);
const payer = Keypair.fromRawEd25519Seed(Buffer.from(seed));
const fees = await feeKeyFromSeed(seed);
const chain = new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: async () => fees });
await chain.ensureAccount(fees);
await chain.outfit(fees, [{ key: fees, dollars: usd(100) }]);

/** An app gives this work to the kit's relayer: it takes what was signed, pays the fee and sends it. */
async function send({ operations: [operation] }: { operations: readonly unknown[] }): Promise<string> {
  const { func, auth } = operation as Operation.InvokeHostFunction;
  const draft = new TransactionBuilder(await kit.rpc.getAccount(payer.publicKey()), { fee: "100", networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(60).build();
  const ready = await kit.rpc.prepareTransaction(draft);
  ready.sign(payer);
  const { hash } = await kit.rpc.sendTransaction(ready);
  const { status } = await kit.rpc.pollTransaction(hash, { attempts: 40 });
  if (status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${explorer}/tx/${hash}: ${status}`);
  return hash;
}

// 1. A wallet, as in the kit's own guide. In a browser, leave out the passkey: the phone's own is used.
const { webAuthn: WebAuthn, ...site } = terminalPasskey();
const kit = new PasskeyKit({ rpcUrl, networkPassphrase, walletWasmHash: PROGRAM, deploySource: payer.secret(), storage: new MemoryStorage(), ...site, WebAuthn });
const created = await kit.createWallet("Example", "owner");
await kit.confirmWalletCreation(created, await send(TransactionBuilder.fromXDR(created.signedTx, networkPassphrase)));
const { contractId: wallet } = await kit.connectWallet({ keyId: created.keyIdBase64 });
await chain.sendDollars(fees, wallet, usd(100));
console.log(`A wallet with $100: ${explorer}/contract/${wallet}`);

// 2. A payment. After an alarm PIN it is the same one, and the number that the network picked is replaced by one that calls for help.
const alarmKey = randomBytes(32); // shared with a helper beforehand
const place = { lat: -1.2894, lon: 36.8172, within: 20 }; // from navigator.geolocation, or null
const token = new SACClient({ rpcUrl, networkPassphrase }).getSACClient(dollars);
async function pay(amount: number, alarm: boolean): Promise<string> {
  const payment = await token.transfer({ from: wallet, to: fees.address, amount: usd(amount) });
  const { auth = [] } = payment.built!.operations[0] as Operation.InvokeHostFunction;
  const expiration = await chain.latestLedger() + 100;
  if (alarm) auth.forEach((entry, i) => { auth[i] = xdr.SorobanAuthorizationEntry.fromXDR(Buffer.from(hideAlarm(entry.toXDR(), alarmKey, networkPassphrase, expiration, place))); });
  await kit.sign(payment, undefined, { expiration });
  return send(payment.built!);
}
const [ordinary, forced] = [await pay(30, false), await pay(30, true)];
console.log(`It pays $30, after the owner's usual PIN: ${explorer}/tx/${ordinary}`);
console.log(`It pays $30 again. Somebody forces the owner, who types the alarm PIN: ${explorer}/tx/${forced}`);

// 3. On the helper's phone: only the public ledger and the shared key.
let wrong = 0;
for (const [name, hash, expected] of [["The first", ordinary, false], ["The second", forced, true]] as const) {
  const found = await kit.rpc.getTransaction(hash);
  const [entry] = signedBy("envelopeXdr" in found ? found.envelopeXdr.toXDR() : new Uint8Array(), wallet);
  const from = placeIn(alarmKey, networkPassphrase, entry!);
  if (carriesAlarm(alarmSight(alarmKey), networkPassphrase, entry!) !== expected || !!from !== expected) wrong++;
  console.log(name, from ? `is a call for help from ${placeText(from)}` : "is an ordinary payment");
}
console.log(`The page for a helper, on any phone: https://rob-this-vault.blackcat.co.ke/#watch/${wallet}/${Buffer.from(alarmKey).toString("base64url")}`);
console.log(wrong ? `${wrong} step(s) went differently than expected.` : "Every step went as expected.");
process.exit(wrong ? 1 : 0);
