# The hidden alarm in an ordinary account

Most accounts on Stellar have no contract, only a key. This example makes one on testnet and pays the same person 15 XLM twice. The second time the owner is forced to pay, and the payment carries [a hidden call for help and the place of the phone](../../docs/HIDDEN-ALARM.md#in-an-ordinary-account).

```sh
npm install && npm start
```

About 20 seconds. No accounts and no keys of your own are needed. It prints a link for both payments and one for the helper, and ends with "Every step went as expected."

This is all that such a wallet needs. It sends every payment from an address with a number in it, and after an alarm PIN that number calls for help:

```ts
const number = alarm
  ? alarmNumber(alarmKey, networkPassphrase, madeFor(address, nextSequence), place)
  : randomNumber();
const sender = new MuxedAccount(account, BigInt.asUintN(64, number).toString());
const payment = new TransactionBuilder(sender, { fee, networkPassphrase }).addOperation(…).build();
```

It is an ordinary payment at the ordinary fee, 0.00001 XLM. [These two](https://stellar.expert/explorer/testnet/account/GCHX42AZYISIYK6V5TFLWNUS73RLUCG4E5LFEQ4I7F5Z2INZHPDXJG57) were made that way, and `./demo.sh verify` finds the one that calls for help.

The helper's link opens [a page that is there already, for any wallet](../../docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet). It shows the call and the place, and can send an alert when it is closed. Try it on another phone.

**The money is gone in either case.** An ordinary account has no limit and no wait. What arrives is the call for help, and the place. Savings belong into something that makes them wait, like [our vault](../../README.md).

**It shows which app you use, not which PIN you typed.** Hardly anybody sends from such an address today, so a robber who knows this page also knows that the wallet may have an alarm PIN.

Stellar's SDK pins a version of axios that has known faults. `overrides` in [package.json](package.json) takes the repaired one.
