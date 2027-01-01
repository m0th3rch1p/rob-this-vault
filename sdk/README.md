# rob-this-vault

They make you pay. The payment itself calls for help, and says where you are.

For wallets on Stellar: hide an alarm and a place inside an ordinary payment, put a daily limit and a wait on a smart
wallet that exists already, and see how much a thief with the unlocked phone could take from any wallet.

```sh
npx rob-this-vault check <address>   # how much could a thief take? G… or C…, mainnet or testnet; public data only
npx rob-this-vault                   # see which of two payments calls for help, rob our vault on Stellar's main network, then a wallet on testnet, without and with a latch (100 seconds)
npx rob-this-vault watch             # guard somebody's vault from this computer, or hear when any other wallet calls for help
```

**All of it is unaudited, and it has run with real money in one part only.**

- **The alarm in a payment:** it needs no contract and holds no money. From ordinary accounts we have made [six small payments of real money](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial#with-real-money) on the main network, between two accounts of ours, and three of them call for help.
- **The vault and the latch:** these contracts hold money back. On the main network they have only held a coin that is worth next to nothing. **Do not trust them with real money.**

`TESTNET` has the addresses of the vault's parts and the latch there. On the
main network there are [two vaults and a wallet with the latch](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/DEPLOYMENT.md#robbed-on-the-main-network), and everybody
may rob one of them. The code, the proofs and the evidence are in the [repository](https://github.com/m0th3rch1p/rob-this-vault). [Try it in the browser](https://rob-this-vault.blackcat.co.ke).

## Hide a call for help in a payment

For any Soroban smart account, whatever its contract: the signer picks a number for every authorization, and after an alarm
PIN that number can carry a call for help and the place of the phone. Without the key it looks random, to the robber and to
everybody who reads the ledger. [This payment](https://stellar.expert/explorer/public/tx/bfda2ae9d48f3a3d7954dc077ab66caa60ab89688276b5d3576e35d4a179b819)
on Stellar's main network has one, from a wallet made with the Smart Account Kit. And it works in the
[twelve programs](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/DEPLOYMENT.md#the-alarm-in-other-wallets) that most smart wallets there run, by OpenZeppelin, Passkey Kit, Crossmint and Meridian Pay, as they are.
An ordinary account needs no contract for it: [this example](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/ordinary-account) uses Stellar's SDK and `alarmNumber`,
and [our patch](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial) gives Stellar's own browser wallet an alarm password.

```ts
import { alarmNonce, alarmNumbers, alarmSight, carriesAlarm, hideAlarm, listenForCalls, placeIn, signedBy } from "rob-this-vault";

// alarmKey: 32 random bytes, shared with a helper beforehand. place: { lat, lon, within: metres }, or null if the phone does not know.
// Ask for the place with either PIN, or the question gives the alarm away.

// On the phone, after the alarm PIN, in place of the random nonce:
const next = alarmNumbers(alarmKey, networkPassphrase, used, place);   // used: a Map for this phone, in memory only
const nonce = next({ address, expirationLedger, invocation });

// Or, when another library makes the authorization entries (XDR or an object of Stellar's SDK in, XDR out; sign it afterwards).
// Call it once for each payment that you send: the same payment up to the same ledger has four such numbers, and a fifth calls nobody.
const entry = hideAlarm(entryXdr, alarmKey, networkPassphrase, expirationLedger, place);

// Or, when that library asks for the number, as Stellar's Smart Account Kit does with our patch (examples/smart-account-kit):
await kit.transfer(token, recipient, 10, { nonce: alarmNonce(alarmKey, networkPassphrase, place, used) });

// On the helper's phone, for a transaction of that wallet (bytes, or base64 as Horizon and the RPC servers give it):
for (const entry of signedBy(envelopeXdr, address)) {
  if (carriesAlarm(alarmSight(alarmKey), networkPassphrase, entry)) alert(placeIn(alarmKey, networkPassphrase, entry));
}

// Or let the library look at everything that a wallet sends, an ordinary account or a smart wallet, on mainnet or testnet:
const stop = listenForCalls(address, alarmKey, (heard) => {
  if (heard.status === "ok") for (const { url, at, place } of heard.fresh) alert(url, at, place);
});
```

You can also leave the helper's side to us. Show the owner this link to give away, with the key in base64url or in hex:
`https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarm key>`. The page shows every call for help on a map, and can send an alert when it is closed.

A service that should see alarms but not places gets only `alarmSight(alarmKey)`. An alarm alone saves nothing: the wallet also needs a wait or a freeze. How it works, what was tested and what it cannot do is in
[HIDDEN-ALARM.md](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/HIDDEN-ALARM.md).

## An alarm PIN in front of other people's wallets

In version 0.1.6 or newer, and in the repository. For an app that asks wallets to sign, with Stellar Wallets Kit or any other module that has a `signTransaction` as SEP-43 writes it:

```ts
import { alarmPins, helperLink, withAlarm } from "rob-this-vault";

const pins = alarmPins(localStorage);
const modules = defaultModules().map((wallet) => withAlarm(wallet, { pins, askPin, place }));
const link = helperLink(address, await pins.choose(pin, alarmPin));   // once, for somebody your user trusts
```

Payments and everything else that an account sends without a contract then ask for a PIN first. Contract calls go through as before, without an alarm.
Varial, xBull and Albedo signed that way on testnet, as they are: [the example](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/wallets-kit), and what it does not do.

## Savings that a wallet app opens as it is

From version 0.1.5 on. The account in your user's wallet app is the only key of a smart wallet that has the latch from its first
second. The app has nothing to add: it signs what your page asks, and `alarmNumbers` puts the call for help in.

```ts
import { signAuthEntry } from "@stellar/varial-sdk";
import { LEDGERS_PER_DAY, TESTNET, alarmCode, alarmNumbers, createWallet, freezeHeld, latchCodeSigner, latchOn, latchPolicy, readHeld, tokenCalls, type AccountKey } from "rob-this-vault";

const { passphrase: networkPassphrase, contracts, dollar } = TESTNET;
const owner: AccountKey = {
  kind: "account", address: "G…",                                // from requestAccess()
  sign: async (preimage) => {
    const { signedAuthEntry, error } = await signAuthEntry(toBase64(preimage), { networkPassphrase, address: "G…" });
    if (!signedAuthEntry) throw new Error(error?.message ?? "Not signed");
    return fromBase64(signedAuthEntry);
  },
};

// Once. alarmKey also freezes these savings, so the helper's link can do both. chain, payer: a TestnetChain and the account that pays the fees.
const { wallet } = await createWallet(chain, payer, randomBytes(32), program, { library: 8, verifiers }, owner, [latchPolicy(contracts.latch, {
  token: dollar.contract, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY,
  codes: [latchCodeSigner(paper).publicKey, alarmCode(alarmKey).publicKey], helpers: ["G…", "G…"],
})]);

// More than the daily amount: it is announced and waits. After the alarm PIN, the number calls for help.
const nonce = alarmPin ? alarmNumbers(alarmKey, networkPassphrase, used, place) : undefined;
await latchOn(chain, contracts.latch, wallet).announce(owner, tokenCalls(dollar.contract).transfer(wallet.address, to, amount), nonce);

// On the helper's phone, on testnet:
const held = await readHeld(wallet.address, alarmKey);           // { frozen, leavesInSeconds, freezes }
if (held?.freezes && !held.frozen) await freezeHeld(wallet.address, alarmKey);
```

[Our page](https://rob-this-vault.blackcat.co.ke/#own) does this, and [we ran it with Stellar's own browser wallet](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial#as-it-is), unchanged.
Accounts can be the key of wallets made with release 0.8 of OpenZeppelin's library, like the one in `WALLET_PROGRAMS` with an 8.

## Check a wallet in your own app

```ts
import { checkWallet, explain } from "rob-this-vault";

const found = await checkWallet("G…");
if ("verdict" in found) console.log(explain(found).title);   // "Everything. At once."
```

## Put the latch on an OpenZeppelin smart account

A daily amount goes at once. Everything else is announced and waits, taking the latch off included. A paper code freezes
the wallet, and two helpers can give it a new key. The money stays where it is. `attach` reads the wallet's rules and asks for
one signature, or for more where the wallet has several rules or another policy.

```ts
import { LEDGERS_PER_DAY, TESTNET, TestnetChain, WALLET_PROGRAMS, latchCodeSigner, latchOn, randomBytes } from "rob-this-vault";

const wallet = {
  address: "C…",
  library: WALLET_PROGRAMS["<wasm hash of the wallet>"]!,       // which release signs how
  verifiers: { p256: "C…", webauthn: "C…" },                    // the ones your wallet uses
};
const latch = latchOn(chain, TESTNET.contracts.latch, wallet);   // chain: a TestnetChain with your connection and fee account
const paper = randomBytes(16);                                   // goes on paper, not on the phone

await latch.attach(owner, {
  token: TESTNET.dollar.contract, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY,
  codes: [latchCodeSigner(paper).publicKey], helpers: ["G…", "G…"],
});
await latch.freeze(latchCodeSigner(paper));                      // from any device, without the wallet's key
```

`owner` is the key your app already has. In a browser that is a passkey: `browserPasskeys(randomBytes).signer(key)`.

With Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit) you need none of that. The kit adds the latch with a call it has already:

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

[The whole example](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/smart-account-kit) makes a wallet with the kit, robs it, adds
the latch and robs it again. What the latch does not do is in the
[threat model](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/THREAT-MODEL.md#the-latch).

## Use the vault

[your-wallet.ts](https://github.com/m0th3rch1p/rob-this-vault/blob/main/scripts/your-wallet.ts) makes a vault, pays, queues,
watches it from another device and freezes it with the paper code, in about 60 lines.

Works in browsers and in Node 20.19 or newer. ES modules only. Apache-2.0.
