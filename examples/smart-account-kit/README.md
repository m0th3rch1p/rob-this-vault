# The latch and the hidden alarm in a wallet of the Smart Account Kit

[Smart Account Kit](https://github.com/stellar/smart-account-kit) is Stellar's own client for passkey wallets. This example makes a wallet with it on testnet and robs it, before and after [the latch](../../docs/LATCH.md). Then the owner is forced to pay, and the payment carries [a hidden call for help and the place of the phone](../../docs/HIDDEN-ALARM.md).

```sh
npm install && npm start
```

About a minute and a half. No accounts and no keys of your own are needed. It prints a link for every transaction and one for [the helper's page](../../docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet), and ends with "Every step went as expected."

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

## The option that the kit lacks

In version 0.11.1 of the kit an app cannot choose the number. This example changes it in the simulated payment before `signAndSubmit()`, and `kit.transfer()` has no way in at all. [kit-nonce.patch](kit-nonce.patch) adds one optional field to the kit. Then a wallet can write:

```ts
await kit.transfer(token, recipient, 10, { nonce: alarmNonce(alarmKey, networkPassphrase, place) });
```

It is not a part of the kit: [we asked its makers for it](https://github.com/stellar/smart-account-kit/issues/54) on 31 December 2026. No default changes. The kit's own tests pass with it, 703 of them, six new. [This payment on testnet](https://stellar.expert/explorer/testnet/tx/114271c9ce5650a31ad183443edafa296c1b09f6fbef025fd3263c4c3daa8ed8) was made that way, and `./demo.sh verify` reads the call for help in it. To try the patch, in this folder:

```sh
git clone --branch v0.11.1 https://github.com/stellar/smart-account-kit kit && cd kit
git apply ../kit-nonce.patch && pnpm install && pnpm build && pnpm test --run
```

## What is not real here

[passkey.ts](../passkey.ts) stands in for the phone's fingerprint reader, because this runs in a terminal. In a browser the kit asks the real one.

Stellar's SDK pins a version of axios that has known faults. `overrides` in [package.json](package.json) takes the repaired one.
