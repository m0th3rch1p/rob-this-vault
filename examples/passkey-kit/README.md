# The hidden alarm in a wallet of Passkey Kit

[Passkey Kit](https://github.com/stellar/passkey-kit) is one of Stellar's two kits for passkey wallets, and more than a third of the smart wallets on the main network run [one of its programs](../../docs/WHO-NEEDS-THIS.md#and-on-stellar). This example makes a wallet with it on testnet, exactly as the kit is, and pays the same person $30 twice. The second time the owner is forced to pay, and the payment carries [a hidden call for help and the place of the phone](../../docs/HIDDEN-ALARM.md).

```sh
npm install && npm start
```

Under a minute. No accounts and no keys of your own are needed. It prints a link for every payment and one for [the helper's page](../../docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet), and ends with "Every step went as expected."

This is all that a wallet built with the kit needs, between making a payment and signing it:

```ts
const payment = await token.transfer({ from: wallet, to, amount });
const { auth } = payment.built.operations[0];
// After an alarm PIN: the same payment, with another number in it.
auth.forEach((entry, i) => { auth[i] = xdr.SorobanAuthorizationEntry.fromXDR(Buffer.from(hideAlarm(entry.toXDR(), alarmKey, networkPassphrase, expiration, place))); });
await kit.sign(payment, undefined, { expiration });
```

[These two payments](https://stellar.expert/explorer/testnet/contract/CCVV6LVJQIWE4754S3V7VDTCGTC43OTCSI7BZL6WKAIJPMCU253XH6FY) were made that way, and `./demo.sh verify` finds the one that calls for help.

An alarm only saves money that waits, and a payment from this wallet leaves at once. The kit lets a wallet ask a policy contract too, and such a contract could make money wait. We have not written one: [our latch](../../docs/LATCH.md) is for wallets made with OpenZeppelin's library.

## What is not real here

[passkey.ts](../passkey.ts) stands in for the phone's fingerprint reader, because this runs in a terminal. In a browser the kit asks the real one. An app also leaves the fee and the sending to the kit's relayer. Here a test account does both.

Stellar's SDK pins a version of axios that has known faults. `overrides` in [package.json](package.json) takes the repaired one.
