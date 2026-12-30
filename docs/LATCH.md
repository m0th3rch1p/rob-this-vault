# The latch: limits for a wallet you already have

<!-- BEGIN:evidence-market -->
**One key is enough to empty most smart wallets we found.** 135 of them announced their rules on Stellar mainnet between 22 December 2026 and 29 December 2026. In 130, one key can send everything at once, with no limit and no wait. We copied those 130 and [robbed the copies](DEPLOYMENT.md#smart-wallets-on-mainnet). With the latch on them, 127 held. Many of these wallets may be tests.
<!-- END:evidence-market -->

The [wallet check](https://rob-this-vault.pages.dev/#check) reads the public ledger, mainnet or testnet, and says whether one key can send everything at once. It needs only a public address, sends nothing, and throws away a secret key pasted by mistake. Where a contract decides in its own way, it says that it cannot tell.

If the answer is "everything" and the wallet is an OpenZeppelin smart account, [the latch](https://rob-this-vault.pages.dev/#latch) puts the vault's rules on it. **One signature attaches it**, or two where the wallet carries another policy. The money stays in the wallet and the address stays the same. From then on the key can send a daily amount at once. The rest has to be announced and waits, and so does taking the latch off, adding a key or replacing the wallet's code. A paper code freezes the wallet, and two helpers can give it a new key.

<!-- BEGIN:evidence-latch-one -->
We fetched the programs of real wallets on mainnet by their hash, put the same bytes on testnet, and robbed wallets with them there. On the first of them [$30 leaves at once](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73), [the latch goes on with one signature](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f), [the same key is refused the other $70](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d), and [so is taking the latch off](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0). [All 7 wallets](DEPLOYMENT.md#the-latch-on-programs-from-mainnet), and [copies of the real ones](DEPLOYMENT.md#smart-wallets-on-mainnet).
<!-- END:evidence-latch-one -->

The latch knows one token, every rule of the wallet needs it, and allowances given earlier still count. [All its limits](THREAT-MODEL.md#the-latch).

## In code

```sh
npx rob-this-vault check <address>   # how much could a thief take from this wallet? Mainnet or testnet, public data only
npx rob-this-vault                   # rob a wallet on testnet, put the latch on it, try again (about 90 seconds)
npx rob-this-vault watch             # guard somebody's vault from this computer, without our service
npm install rob-this-vault           # the same in your app: the hidden alarm, the latch, the check and the vault
```

**Is your wallet built with Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit)?** Then the latch is two lines, and the hidden alarm is one more. [The example](../examples/smart-account-kit) makes a wallet with the kit on testnet, robs it, adds both and robs it again (about a minute):

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

A wallet that already has a passkey can also use the vault without our page: [scripts/your-wallet.ts](../scripts/your-wallet.ts) makes a vault, pays, queues, watches it from another device and freezes it with the paper code, in about 60 lines. The package comes from [sdk/](../sdk); [its README](../sdk/README.md) shows each part in code.
