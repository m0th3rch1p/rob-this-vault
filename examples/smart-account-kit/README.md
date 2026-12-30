# The latch and the hidden alarm in a wallet of the Smart Account Kit

[Smart Account Kit](https://github.com/stellar/smart-account-kit) is Stellar's own client for passkey wallets. This example makes a wallet with it on testnet and robs it, before and after [the latch](../../README.md#for-the-wallet-you-already-have). Then the owner is forced to pay, and the payment carries [a hidden call for help and the place of the phone](../../docs/HIDDEN-ALARM.md).

```sh
npm install && npm start
```

About a minute. No accounts and no keys of your own are needed. It prints a link for every transaction and ends with "Every step went as expected."

Two places in [index.ts](index.ts) are all that a wallet built with the kit needs:

```ts
// The latch, with the kit's own call.
await kit.signAndSubmitAdmin(await kit.policies.add(0, latch, settings));

// After an alarm PIN: the same payment, with another number in it.
auth.forEach((entry, i) => { auth[i] = xdr.SorobanAuthorizationEntry.fromXdr(hideAlarm(entry.toXdr(), alarmKey, networkPassphrase, expiration, place)); });
```

If the wallet's rule carries another policy already, such as a multisig, give a rescue a rule of its own first, because nobody signs a rescue. `attachPlan` from `rob-this-vault` says whether that is needed:

```ts
await kit.signAndSubmitAdmin(await kit.rules.add({ tag: "CallContract", values: [wallet] }, "rescue", [], new Map([[latch, settings]])));
```

[passkey.ts](passkey.ts) stands in for the phone's fingerprint reader, because this runs in a terminal. In a browser the kit asks the real one.
