# rob-this-vault

How much could a thief with your unlocked phone take from your Stellar wallet? And how to make the answer "a little".

```sh
npx rob-this-vault check <address>   # G… or C…, mainnet or testnet; public data only
npx rob-this-vault                   # rob a wallet on testnet, put a latch on it, try again (about 90 seconds)
```

**Unaudited. The vault and the latch run on Stellar testnet only.** The code, the proofs and the evidence are in the
[repository](https://github.com/m0th3rch1p/rob-this-vault); the game is [here](https://maweng-orbit.binasta.workers.dev).

## Check a wallet in your own app

```ts
import { checkWallet, explain } from "rob-this-vault";

const found = await checkWallet("G…");
if ("verdict" in found) console.log(explain(found).title);   // "Everything. At once."
```

## Put the latch on an OpenZeppelin smart account

A daily amount goes at once. Everything else is announced and waits, taking the latch off included. A paper code freezes
the wallet, and two helpers can give it a new key. One signature attaches it, and the money stays where it is.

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
What the latch does not do is in the
[threat model](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/THREAT-MODEL.md#the-latch).

## Use the vault

[your-wallet.ts](https://github.com/m0th3rch1p/rob-this-vault/blob/main/scripts/your-wallet.ts) makes a vault, pays, queues,
watches it from another device and freezes it with the paper code, in about 60 lines.

Works in browsers and in Node 22.12 or newer. ES modules only. Apache-2.0.
