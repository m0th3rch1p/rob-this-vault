# The hidden alarm with Stellar's own wallet

[Varial](https://github.com/stellar/freighter), called Freighter before, is the browser wallet of the Stellar Development Foundation. It works with our alarm in two ways, and nobody there knows about either yet:

- **[As it is](#as-it-is).** A page prepares the payment, hides the call for help in it, and the wallet signs. Nobody has to change or update anything.
- **[With our patch](#with-the-patch).** Then the wallet has an alarm password of its own, also for payments that you make in the wallet itself. The patch is ours, and no part of Varial.

## As it is

| The wallet asks, after either PIN | The page says, after either PIN | Your sister's phone, after the alarm PIN |
|---|---|---|
| <img src="own-wallet.png" width="330" alt="Varial's window: Confirm Authorizations, with the wallet, the network Test Net, and __check_auth"> | <img src="own-phone.png" width="180" alt="The page says: $85, waiting. More than today's limit. It leaves in about 24 hours."> | <img src="own-sister.png" width="180" alt="The helper's page says: A payment calls for help. Someone may be forcing the owner to pay. Their phone was at -1.2892, 36.8169."> |

<!-- BEGIN:evidence-unchanged -->
**A page that asks for a payment.** From [this ordinary account](https://stellar.expert/explorer/testnet/account/GD2MUL77ZZAC6UBWNAGBLKZUXDRYZKG3CZQSVQKSDF5UOOT6QSEEIT7Y) the wallet signed [15 XLM](https://stellar.expert/explorer/testnet/tx/ed5e3663a561edc10418e0368f229caa4028e3343dac5bdca80abb1856f76026), and [15 XLM with a call for help](https://stellar.expert/explorer/testnet/tx/a85fc0d4fd5f9dfcc8b1b0c77bfdfd5524946cd2b8f8c1a4644b295d5d9d590d) from Uhuru Park, Nairobi. Its window was the same picture both times, byte for byte. The money left at once.

**Our page [Keep your wallet](https://rob-this-vault.pages.dev/#own).** The same account is the only key of [these savings](https://stellar.expert/explorer/testnet/contract/CCMBPDU5QDX3IJMC6W7NBDSTJ2PH2LD74BETDE3SBMRLDRWG3Q43WAI3). [$85 after the usual PIN](https://stellar.expert/explorer/testnet/tx/8dc98905dcdc47501f05f8a0a7f628cd9d5f9670a5702dad296238e417d19983) and [$85 after the alarm PIN](https://stellar.expert/explorer/testnet/tx/f7abe542f6bb5d1df1f9e81fa06c5c6c64c0732d6943a20ef98bd4a5da5d8f29) both had to wait a day. The wallet's window and the page showed the same pictures both times. A sister in another browser, who has only her link, read the place and [froze the savings](https://stellar.expert/explorer/testnet/tx/0eee510b143791cc70f03f2d4cce12ee2fdc8cf585272e51b5a76c8bfc0c4fee). All $100 are still there.

Both alarm keys are in `testnet-deployment.json` on purpose, so that `./demo.sh verify` and [the helper's page](https://rob-this-vault.pages.dev/#watch/CCMBPDU5QDX3IJMC6W7NBDSTJ2PH2LD74BETDE3SBMRLDRWG3Q43WAI3/74214242bb290673028a3711a784c8453327ceae86b8c83861922e448384b604) can read the calls.
<!-- END:evidence-unchanged -->

What it does not do:

- **The usual money in the wallet stays unprotected.** Whoever holds your unlocked wallet can send all of it at once. The page is for savings next to it.
- **No alarm goes out if they do not use the page.** The robber can take the same wallet to another website. The daily limit and the wait still hold there, because they are in the contract that holds the savings. But only a payment prepared by a page or an app that knows the alarm key can call for help.
- **The wallet's window does not show the sum.** It shows a code that stands for the payment. The sum is on our page.
- **Nothing freezes by itself.** Your sister does it with her link, or anybody with your paper code. If nobody does, the payment leaves after a day.
- **What is frozen on our page stays frozen.** The contract lets your wallet and one of two helpers open the savings again, and the two helpers can give them a new key. The page is for trying it, with test money: it throws the helpers' keys away.
- **The page has the alarm key.** Somebody with the browser's developer tools can find it there. It can freeze the savings, and cannot move money.

Repeat it: build the wallet as [below](#repeat-it), without the line `git apply`, and run `npx tsx examples/varial/unchanged.ts ../freighter/extension/build` (about three minutes). It makes a new wallet, new savings and new payments on testnet, plays the sister in a second browser, and ends with "Every step went as expected."

## With the patch

It gives the wallet a second password, for when somebody forces you to pay. It opens the same wallet, and it pays as always. But the payment [calls for help](../../docs/HIDDEN-ALARM.md#in-an-ordinary-account), and only the person you chose can see that.

| You set it once | After your usual password | After the alarm password | Your helper's phone |
|---|---|---|---|
| <img src="settings.png" width="200" alt="Varial's settings, with a new page: Alarm password. A second password, for when somebody forces you to pay."> | <img src="sent-usual.png" width="200" alt="Varial says: Sent! 85 XLM was sent to GB…"> | <img src="sent-alarm.png" width="200" alt="Varial says: Sent! 85 XLM was sent to GB…"> | <img src="helper.png" width="200" alt="The helper's page says: A payment calls for help. Someone may be forcing the owner to pay. Do not call or message their phone."> |

<!-- BEGIN:evidence-varial -->
Both payments are from one run on testnet, by [this wallet](https://stellar.expert/explorer/testnet/account/GCA4TCW4WRZ3IMOXNM2IRZAEA45O7URH2O5TEW76P2QK7K5QP5FFHGX6): [85 XLM after the usual password](https://stellar.expert/explorer/testnet/tx/4bbff1fbdd0f10de35c139c086aeb997e70f529988f899dcdbe65503caa60fa6), and [85 XLM after the alarm password](https://stellar.expert/explorer/testnet/tx/fc2a84f898c18b0e5ad02b92f37a9ac5526ca133575d55f1ef5afbd9713fce21), which calls for help. The two pictures of "Sent!" are the same file, byte for byte. `./demo.sh verify` finds the call for help on the ledger, and so does [the helper's page](https://rob-this-vault.pages.dev/#watch/GCA4TCW4WRZ3IMOXNM2IRZAEA45O7URH2O5TEW76P2QK7K5QP5FFHGX6/d94cac12978cd95557c81b1ed22e3a6506ca9db20d925f5a8b1abd31acaf5d58). Its alarm key is public on purpose.

The wallet's own 4,598 tests pass with the patch as they do without it, and so do nine of ours. One of the wallet's tests lists everything that a reset has to delete. There we added our entry.
<!-- END:evidence-varial -->

### What changes in the wallet

- **Settings, Security, Alarm password.** The wallet shows a link, once. You give it to somebody who should help you. It opens [a page that is there already, for any wallet](../../docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet): it shows which of your payments calls for help, and can send an alert when it is closed. It cannot spend anything.
- **Wherever the wallet asks for its password, the alarm password works too.** Until the wallet is locked again, every payment that you make in it calls for help.
- **After the usual password, the same place in the payment has a random number.** Nobody can tell the two apart without the key.
- **The storage does not tell on you.** Every wallet with the patch keeps a sealed record of the same size, whether it has an alarm password or not, and trying to open it takes the same time.

It is [78 changed lines, one page, and the two files behind it](alarm-password.patch), and it changes nothing on the network. The recipient gets the same money, at the same fee.

### Repeat it

Node 22 and about ten minutes, most of them for the wallet's own tests and build. `corepack enable` brings the Yarn that the wallet asks for:

```sh
git clone https://github.com/m0th3rch1p/rob-this-vault && (cd rob-this-vault && npm ci && npx playwright-core install chromium)
git clone --branch 5.55.0 --depth 1 https://github.com/stellar/freighter && cd freighter
git apply ../rob-this-vault/examples/varial/alarm-password.patch
corepack enable && yarn install && yarn build:freighter-api && yarn jest
INDEXER_URL=http://localhost:3002/api/v1 INDEXER_V2_URL=http://localhost:3002/api/v2 yarn build:extension:production
cd ../rob-this-vault && npx tsx examples/varial/try.ts ../freighter/extension/build
```

The last line starts the real extension, makes a wallet on testnet, sets an alarm password and pays the same person 85 XLM twice. It compares three screens pixel by pixel, looks for the call for help on the public ledger, and ends with "Every step went as expected." For the comparison it switches the wallet's sliding effects off: the browser draws a sheet that has just slid in a little differently each time, with either password.

Varial asks a server of its own for balances, and hands it the payments. We did not want to use that server for this. So [try.ts](try.ts) stands in for it: it answers with what Stellar's public Horizon says, and passes every payment on as it is. Everything else is the wallet itself.

### What the patch does not do

- **The money leaves at once, with either password.** An ordinary account has no limit and no wait. What this brings is help. Savings belong into something that makes them wait, like [our vault](../../README.md).
- **It does not say where you are.** The method has room for the place, but a browser wallet would first have to ask for it.
- **Only payments that you make in the wallet call for help.** Calls to contracts and hardware wallets do not, and what a website asks it to sign calls only if the website put the alarm in.
- **The alarm password has to be as strong as the usual one.** It opens the same wallet, so whoever guesses it has everything, the usual password too, which is sealed under it. The page asks for the same strength.
- **It shows which wallet you use, not which password you typed.** Hardly anybody sends from an address with a number in it today.
- **Somebody with the browser's developer tools** can find the alarm key while the wallet is open.
