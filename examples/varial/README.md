# An alarm password in Stellar's own wallet

[Varial](https://github.com/stellar/freighter), called Freighter before, is the browser wallet of the Stellar Development Foundation. Our patch gives it a second password, for when somebody forces you to pay. It opens the same wallet, and it pays as always. But the payment [calls for help](../../docs/HIDDEN-ALARM.md#in-an-ordinary-account), and only the person you chose can see that.

**The patch is ours. It is no part of Varial, and nobody there has seen it yet.**

| You set it once | After your usual password | After the alarm password |
|---|---|---|
| <img src="settings.png" width="240" alt="Varial's settings, with a new page: Alarm password. A second password, for when somebody forces you to pay."> | <img src="sent-usual.png" width="240" alt="Varial says: Sent! 85 XLM was sent to GB…"> | <img src="sent-alarm.png" width="240" alt="Varial says: Sent! 85 XLM was sent to GB…"> |

<!-- BEGIN:evidence-varial -->
Both payments are from one run on testnet, by [this wallet](https://stellar.expert/explorer/testnet/account/GBI5VM6KVAVGKVOW62SKMX3J6CTBHI3H7Y2LJI2KIR6T72AIS6EUNC4W): [85 XLM after the usual password](https://stellar.expert/explorer/testnet/tx/3ecc14542797d3a832d4c9c6f34b6d0c00d50b65099784ffd73ccd0164526b53), and [85 XLM after the alarm password](https://stellar.expert/explorer/testnet/tx/f80df5a3b751de9e112ecce9e47ac8f4269551b5ab63379a7875db85a7a9647b), which calls for help. The two pictures of "Sent!" are the same file, byte for byte. `./demo.sh verify` finds the call for help on the ledger. Its alarm key is in `testnet-deployment.json` on purpose.

The wallet's own 4,598 tests pass with the patch as they do without it, and so do nine of ours. One of the wallet's tests lists everything that a reset has to delete. There we added our entry.
<!-- END:evidence-varial -->

## What changes in the wallet

- **Settings, Security, Alarm password.** The wallet shows an alarm key, once. You give it to somebody who should help you. It can read the call for help and spend nothing.
- **Wherever the wallet asks for its password, the alarm password works too.** Until the wallet is locked again, every payment that you make in it calls for help.
- **After the usual password, the same place in the payment has a random number.** Nobody can tell the two apart without the key.
- **The storage does not tell on you.** Every wallet with the patch keeps a sealed record of the same size, whether it has an alarm password or not, and trying to open it takes the same time.

**Your helper** runs `./demo.sh watch` in this repository, on any computer that stays on, and gives it your address and the alarm key. It says at once when one of your payments calls for help.

It is [76 changed lines, one page, and the two files behind it](alarm-password.patch), and it changes nothing on the network. The recipient gets the same money, at the same fee.

## Repeat it

Node 22 and about ten minutes, most of them for the wallet's own tests and build. `corepack enable` brings the Yarn that the wallet asks for:

```sh
git clone https://github.com/m0th3rch1p/rob-this-vault && (cd rob-this-vault && npm ci && npx playwright-core install chromium)
git clone --branch 5.55.0 --depth 1 https://github.com/stellar/freighter && cd freighter
git apply ../rob-this-vault/examples/varial/alarm-password.patch
corepack enable && yarn install && yarn build:freighter-api && yarn jest
INDEXER_URL=http://localhost:3002/api/v1 INDEXER_V2_URL=http://localhost:3002/api/v2 yarn build:extension:production
cd ../rob-this-vault && npx tsx examples/varial/try.ts ../freighter/extension/build
```

The last line starts the real extension, makes a wallet on testnet, sets an alarm password and pays the same person 85 XLM twice. It compares the screens pixel by pixel, looks for the call for help on the public ledger, and ends with "Every step went as expected."

Varial asks a server of its own for balances, and hands it the payments. We did not want to use that server for this. So [try.ts](try.ts) stands in for it: it answers with what Stellar's public Horizon says, and passes every payment on as it is. Everything else is the wallet itself.

## What it does not do

- **The money leaves at once, with either password.** An ordinary account has no limit and no wait. What this brings is help. Savings belong into something that makes them wait, like [our vault](../../README.md).
- **It does not say where you are.** The method has room for the place, but a browser wallet would first have to ask for it.
- **Only payments that you make in the wallet call for help.** Calls to contracts, transactions that a website prepares, and hardware wallets do not.
- **It shows which wallet you use, not which password you typed.** Hardly anybody sends from an address with a number in it today.
- **Somebody with the browser's developer tools** can find the alarm key while the wallet is open.
