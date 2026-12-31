/**
 * A hidden alarm on Stellar's main network, in a wallet that runs the program of Stellar's own Smart Account Kit, as it is.
 * Nothing has to be put on the network for it: the alarm is only another number in an ordinary payment. It costs nothing:
 * see mainnet-tools.ts.
 *
 *   npx tsx scripts/mainnet.ts            goes on where it stopped, about 15 minutes in all
 *   npx tsx scripts/mainnet.ts --publish  also writes mainnet-alarm.json, which ./demo.sh verify checks
 *   npx tsx scripts/mainnet.ts --dry      sends nothing, only asks what the two wallets would cost the service
 *
 * The keys and what is done already are in .cache/mainnet.json. Without that file it begins with new wallets.
 */
import { writeFileSync } from "node:fs";
import { fromBase64, fromHex } from "../sdk/src/bytes";
import { tokenCalls } from "../sdk/src/contract";
import { alarmNumber, alarmSight, carriesAlarm, placeIn } from "../sdk/src/hidden-alarm";
import { signedBy } from "../sdk/src/signed";
import { placeText } from "../sdk/src/place";
import { DRY, KALE, MAINNET, PASSKEYS, PLACE, PLACE_NAME, PROGRAM, earn, kale, newSecret, workbench } from "./mainnet-tools";

const PIN = "Paid with the everyday PIN";
const ALARM = "Paid with the alarm PIN";

const bench = await workbench(MAINNET, "mainnet", PASSKEYS, () => ({ alarmKey: newSecret(), amount: null as string | null }));
const { net, saved, keep, chain, rpc, done, act, owner, robber, balance, signed } = bench;
console.log(`Owner: ${owner.wallet.address}\nRobber: ${robber.wallet.address}`);
if (DRY) process.exit();
if (!saved.amount) {
  await earn(bench, 1n);
  const have = await balance(KALE, owner.wallet.address);
  console.log(`The wallet has earned ${kale(have)}`);
  saved.amount = String(have / 4n);
  keep();
}

// The robber wants money, twice. The same amount to the same address: only the number in the second payment is another one.
const demand = signed(tokenCalls(KALE).transfer(owner.wallet.address, robber.wallet.address, BigInt(saved.amount)));
const alarmKey = fromHex(saved.alarmKey);
await act(PIN, () => chain.call(demand));
await act(ALARM, () => chain.call({ ...demand, nonce: (it) => alarmNumber(alarmKey, net.passphrase, it, PLACE) }));

// On the helper's phone: only the public ledger and the shared key.
const numbers: string[] = [];
for (const step of [PIN, ALARM]) {
  const { envelopeXdr } = await rpc.getTransaction(done(step)!);
  const [entry] = signedBy(fromBase64(envelopeXdr!), owner.wallet.address);
  const place = placeIn(alarmKey, net.passphrase, entry!);
  numbers.push(String(entry!.credentials!.nonce));
  console.log(`${step}: ${carriesAlarm(alarmSight(alarmKey), net.passphrase, entry!) ? `calls for help from ${place ? placeText(place) : "somewhere"}` : "an ordinary payment"}`);
}
console.log(`The robber has ${kale(await balance(KALE, robber.wallet.address))}, the owner ${kale(await balance(KALE, owner.wallet.address))}`);

if (process.argv.includes("--publish")) {
  writeFileSync(new URL("../mainnet-alarm.json", import.meta.url), `${JSON.stringify({
    note: "Two real payments on Stellar's main network. The alarm key is published on purpose, so that everybody can check which one calls for help. It belongs to a test wallet, and it cannot move anything.",
    network: "mainnet", date: new Date().toISOString().slice(0, 10), program: PROGRAM, wallet: owner.wallet.address, robber: robber.wallet.address, token: KALE,
    amount: saved.amount, alarmKey: saved.alarmKey, place: PLACE, placeName: PLACE_NAME, numbers: { pin: numbers[0], alarm: numbers[1] }, payments: { pin: done(PIN), alarm: done(ALARM) },
    steps: saved.steps.slice(0, saved.steps.findIndex((s) => s.step === ALARM) + 1),
  }, null, 2)}\n`);
  console.log("Written: mainnet-alarm.json");
}
