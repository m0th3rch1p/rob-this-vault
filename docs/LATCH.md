# The latch: limits for a wallet you already have

<!-- BEGIN:evidence-market -->
**A single key can immediately drain almost every smart wallet on Stellar.** Across 15,512 of the 15,535 mainnet smart wallets whose rules we decoded, one key transfers the entire balance with no cap or timelock ([census methodology](WHO-NEEDS-THIS.md#and-on-stellar)). We cloned 130 live mainnet smart wallets into Soroban's test host and [ran automated drain attacks](DEPLOYMENT.md#smart-wallets-on-mainnet): attaching the latch protected 127 of them.
<!-- END:evidence-market -->

The [wallet check](https://rob-this-vault.blackcat.co.ke/#check) reads the public ledger, mainnet or testnet, and says whether one key can send everything at once. It needs only a public address, sends nothing, and throws away a secret key pasted by mistake. Where a contract decides in its own way, it says that it cannot tell.

If the answer is "everything" and the wallet is an OpenZeppelin smart account, [the latch](https://rob-this-vault.blackcat.co.ke/#latch) puts the vault's rules on it. **One signature attaches it**, or two where the wallet carries another policy. The money stays in the wallet and the address stays the same. From then on the key can send a daily amount at once. The rest has to be announced and waits, and so does taking the latch off, adding a key or replacing the wallet's code. A paper code freezes the wallet, and two helpers can give it a new key.

<!-- BEGIN:evidence-latch-one -->
We pulled live mainnet smart-wallet WASM binaries by hash, deployed the exact bytes on testnet, and ran drain attempts against them. On the first build, [$30 transfers out immediately](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73) before attaching, [one signature attaches the latch](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f), [the same key is blocked from draining the remaining $70](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d), and [unilateral latch removal is rejected](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0). [All 7 tested wallet builds](DEPLOYMENT.md#the-latch-on-programs-from-mainnet) · [state-cloned mainnet wallets](DEPLOYMENT.md#smart-wallets-on-mainnet).
<!-- END:evidence-latch-one -->

<!-- BEGIN:evidence-mainnet-latch -->
On Stellar mainnet we attached the latch to [an unmodified Stellar Smart Account Kit wallet](https://stellar.expert/explorer/public/contract/CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S). Before attaching, [0.03 KALE transferred out immediately](https://stellar.expert/explorer/public/tx/d31801fb8d651360e9d37fb62a7b9f635b1cc7b50b069414f8fe0f0796dc78a1). The owner attached the latch with [one signature](https://stellar.expert/explorer/public/tx/a8f54a92082f51beb52d837048d81368677ebbaf04f49807e6d5c460da6167bc). Afterward, [0.01 KALE cleared within the daily cap](https://stellar.expert/explorer/public/tx/c19add8fa9f97180d48d7c3651c3e4f5cd842cc8fd0ef670c196c94591f84a10), [a 0.05 KALE drain was forced into the timelock queue](https://stellar.expert/explorer/public/tx/d79e338a219ace169815dd3024048f73b0b4c5492efa00b8a765641dfa244337), and [the offline paper panic code](https://stellar.expert/explorer/public/tx/5d6ec48e3398b450e3f09b62e7a9744523ecf080f15937b4518d56ee4b7c9729) froze the wallet and cancelled the queued drain.
<!-- END:evidence-mainnet-latch -->

**Your wallet is an ordinary account?** Then it cannot carry the latch, but it can be the key of a smart wallet that does. [Our page](https://rob-this-vault.blackcat.co.ke/#own) makes one for savings, and [Stellar's own browser wallet](../examples/varial#as-it-is) opened it as it is, with one confirmation for each payment.

The latch knows one token, every rule of the wallet needs it, and allowances given earlier still count. [All its limits](THREAT-MODEL.md#the-latch).

## In code

```sh
npx rob-this-vault check <address>   # how much could a thief take from this wallet? Mainnet or testnet, public data only
npx rob-this-vault                   # see which of two payments calls for help, rob our vault on the main network, then a wallet on testnet, without and with the latch (about 100 seconds)
npx rob-this-vault watch             # guard somebody's vault from this computer, without our service
npm install rob-this-vault           # the same in your app: the hidden alarm, the latch, the check and the vault
```

**Is your wallet built with Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit)?** Then the latch is two lines, and the hidden alarm is one more. [The example](../examples/smart-account-kit) makes a wallet with the kit on testnet, robs it, adds both and robs it again (about a minute):

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

A wallet that already has a passkey can also use the vault without our page: [scripts/your-wallet.ts](../scripts/your-wallet.ts) makes a vault, pays, queues, watches it from another device and freezes it with the paper code, in about 60 lines. The package comes from [sdk/](../sdk); [its README](../sdk/README.md) shows each part in code.
