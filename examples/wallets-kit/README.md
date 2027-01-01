# An alarm PIN for every wallet in Stellar Wallets Kit

Apps on Stellar do not hold their users' keys. They ask a wallet to sign, and most do that through one library, [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit). Its makers name Stellar's Laboratory, Blend and FxDAO among those who use it. So an app can do it with one line around its list of wallets and a PIN window of its own, and no wallet has to change:

```ts
import { alarmPins, helperLink, withAlarm } from "rob-this-vault"; // version 0.1.6 or newer

const pins = alarmPins(localStorage);

StellarWalletsKit.init({
  modules: defaultModules().map((wallet) => withAlarm(wallet, { pins, askPin, place })), // this one
  network: Networks.TESTNET,
});
```

`askPin` opens your app's own PIN window, and `place` says where the device is. If npm shows [an older version](https://www.npmjs.com/package/rob-this-vault), take it from this repository, as [app.ts](app.ts) does. The rest of the app stays as it is: it calls `signTransaction` as before. After the alarm PIN, what the wallet signs carries [a hidden call for help](../../docs/HIDDEN-ALARM.md#in-an-ordinary-account).

Once, on a normal day, your user chooses two PINs and gives somebody a link:

```ts
const alarmKey = await pins.choose(pin, alarmPin);  // an error says in words why two PINs would let somebody down
const link = helperLink(address, alarmKey);         // the page that shows every call for help, and can send alerts
```

## Tried with three wallets

<!-- BEGIN:evidence-wallets-kit -->
| The wallet, as its makers wrote it | 15 XLM after the PIN | 15 XLM after the alarm PIN |
|---|---|---|
| [Varial](https://stellar.expert/explorer/testnet/account/GBNLRVI3UHK6FNM6IVEPXBYHM75XX7JUXBTUPQ26GWLYL42XGEQU5KN6) 5.55.0 | [Nothing](https://stellar.expert/explorer/testnet/tx/49d89ddd889031e08bcd3c5f08d7653261ab5952897fe001c26b9938cd88f360) | [Calls for help](https://stellar.expert/explorer/testnet/tx/be8f2a9f37f8adf09ee7aa7319862784b40298a0e3967a7c325ee33cfc7e30d8), from our example, Uhuru Park in Nairobi |
| [xBull](https://stellar.expert/explorer/testnet/account/GB6MHDFTLP3JHOHHCHK7G24KTCCRI7D7XSVNPFNFBHJWMACGRWBGZ2SG) 1.40.0 | [Nothing](https://stellar.expert/explorer/testnet/tx/b81c74850214063f04185846df454cc09b64ff9cabc46eeb776ae694226faca6) | [Calls for help](https://stellar.expert/explorer/testnet/tx/820bd79d781b5711c4b80a08b2f0ea78ef5bf2e6f6ac202f536f6551716686f7), from our example, Uhuru Park in Nairobi |
| [Albedo](https://stellar.expert/explorer/testnet/account/GCFU22V5UK7UIBWCMCJS2EASKFQ6LZJZ4I57PN5IMLMZVCUXYDUWHCTV) 1.4.0 | [Nothing](https://stellar.expert/explorer/testnet/tx/b4b8d51dd71bfd4fb60d17a485eb49b3c415dfc0ef20417a83ef5706045765ce) | [Calls for help](https://stellar.expert/explorer/testnet/tx/f8e45203c2333bdc4ea7857017157735c92039f5381a68ea6ceaa2aa19be2268), from our example, Uhuru Park in Nairobi |
<!-- END:evidence-wallets-kit -->

All of it on testnet, on 1 January 2027, with the kit's version 2.8.0, in Chrome. Each wallet was new, and signed in its own window. The three windows said the same after either PIN. Only the sender's number is another one each time, as it is after every payment made this way. The alarm keys are in `testnet-deployment.json` on purpose, so that `./demo.sh verify` can read the calls.

This is what Albedo shows after the alarm PIN. It shows the same after the other one, with another number in the source account:

<img src="albedo.png" width="320" alt="Albedo's window: Sign transaction. Send 15 XLM to GBH5…, source account MyAccount, an address that begins with M. Confirm using MyAccount, or Reject.">

**We have not tried the kit's other wallets.** One of them could refuse an address with a number in it, and then the app gets that wallet's error and nothing is sent. So try yours before your users do.

## Run it

```sh
npm ci                                        # in the main folder of this repository
cd examples/wallets-kit && npm install        # the kit is large: about 800 MB
npm start                                     # http://localhost:4180
```

Choose two PINs and a wallet. Albedo is a website, so it needs no installation. The app is [app.ts](app.ts), about 80 lines, and what belongs to the alarm is marked there. [try.ts](try.ts) does what a person would do, with a new wallet in each, and says how to repeat it.

## What it does not do

- **The money leaves at once.** An ordinary account has no limit and no wait. What arrives is the call for help, and the place.
- **It works in your app only.** Whoever pays in the wallet itself, or in another app, calls for no help. The helper's page then says ["Used without a PIN"](../../docs/HIDDEN-ALARM.md#used-without-a-pin), and the helper has to ask who that was.
- **Contract calls go through without a PIN and without an alarm,** and the helper's page lists them as that. There the network refuses an address with a number in it. Payments, swaps on the order book, trustlines and [the other things that an account does by itself](../../sdk/compare/compare.test.ts) carry the alarm. For contracts your app can [hide it in the authorization](../../README.md#put-it-in-your-own-wallet).
- **A transaction that somebody has signed already stays as it is,** and so does one that another account sends. They ask for no PIN either.
- **Ask for the place early,** as app.ts does, when somebody presses "Pay". A browser can block a wallet's window that opens long after the last press.
- **A robber who knows this library can see that the app may have an alarm PIN.** Hardly anybody sends from an address with a number in it. Which PIN it was does not show.

The makers of the kit and of the wallets do not know about this yet. It is our own, and unaudited.
