/**
 * An app as many on Stellar are: it builds a payment, and Stellar Wallets Kit asks the wallet that the person has. What
 * the alarm PIN adds is marked with "alarm". The rest is the app.
 */
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";
import { Asset, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
// In your own app: from "rob-this-vault".
import { alarmPins, helperLink, withAlarm, type Place } from "../../sdk/src/package";

const at = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const field = (form: HTMLFormElement, name: string): string => String(new FormData(form).get(name) ?? "").trim();
const say = (text: string): void => { at("said").textContent = text; };

// ---- alarm: a PIN window, the place, and the kit's wallets with both ----------------------------------------------------

const pins = alarmPins(localStorage);

function askPin(again: boolean): Promise<string | null> {
  const dialog = at<HTMLDialogElement>("ask");
  const form = dialog.querySelector("form")!;
  form.reset();
  dialog.querySelector("span")!.textContent = again ? "That PIN is wrong. Try again" : "Your PIN";
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((done) => dialog.addEventListener("close", () => done(dialog.returnValue === "ok" ? field(form, "pin") : null), { once: true }));
}

/** Asked for as soon as somebody presses "Pay", whichever PIN follows. A browser blocks a wallet's window that opens long after the last press. */
let here: Promise<Place | null> = Promise.resolve(null);
const whereIAm = (): Promise<Place | null> => new Promise((done) => navigator.geolocation.getCurrentPosition(
  ({ coords }) => done({ lat: coords.latitude, lon: coords.longitude, within: coords.accuracy }), () => done(null), { timeout: 4_000, maximumAge: 60_000 }));

StellarWalletsKit.init({
  modules: defaultModules().map((wallet) => withAlarm(wallet, { pins, askPin, place: () => here })),
  network: Networks.TESTNET,
});

// ---- the app ------------------------------------------------------------------------------------------------------------

const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

at<HTMLFormElement>("pins").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  try {
    const alarmKey = await pins.choose(field(form, "pin"), field(form, "alarm"));
    const { address } = await StellarWalletsKit.authModal();
    await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    at("helper").querySelector("a")!.href = helperLink(address, alarmKey);
    form.hidden = true;
    at("helper").hidden = at("pay").hidden = false;
    say(`Your account: ${address}`);
  } catch (e) {
    say((e as Error).message);
  }
});

at<HTMLFormElement>("pay").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  say("…");
  here = whereIAm();
  try {
    const { address } = await StellarWalletsKit.getAddress();
    const payment = new TransactionBuilder(await horizon.loadAccount(address), { fee: "1000", networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: field(form, "to"), asset: Asset.native(), amount: field(form, "amount") }))
      .setTimeout(300).build();
    // The alarm is in here: nothing else in this function knows about it.
    const { signedTxXdr } = await StellarWalletsKit.signTransaction(payment.toXdr(), { address, networkPassphrase: Networks.TESTNET });
    const { hash } = await horizon.submitTransaction(TransactionBuilder.fromXdr(signedTxXdr, Networks.TESTNET));
    say(`Sent: ${hash}`);
  } catch (e) {
    say((e as Error).message ?? "The wallet did not sign.");
  }
});
