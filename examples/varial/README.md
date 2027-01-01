# The hidden alarm with Stellar's own wallet

[Varial](https://github.com/stellar/freighter), called Freighter before, is the browser wallet of the Stellar Development Foundation. It works with our alarm in two ways, and nobody there knows about either yet:

- **[As it is](#as-it-is).** A page prepares the payment, hides the call for help in it, and the wallet signs. Nobody has to change or update anything.
- **[With our patch](#with-the-patch).** Then the wallet has an alarm password of its own, also for payments that you make in the wallet itself. The patch is ours, and no part of Varial.

## As it is

**A payment from your own account.** The wallet shows this after either PIN, under "Transaction details". The number that calls for help is not there:

<img src="send-wallet.png" width="420" alt="Varial's window: Transaction Details. Destination GASH…6FX6, Token Code XLM, Amount 15.0000000 XLM, Fees 0.01 XLM.">

**Savings that wait:**

| The wallet asks, after either PIN | The page says, after either PIN | Your sister's phone, after the alarm PIN |
|---|---|---|
| <img src="own-wallet.png" width="330" alt="Varial's window: Confirm Authorizations, with the wallet, the network Test Net, and __check_auth"> | <img src="own-phone.png" width="180" alt="The page says: $85, waiting. More than today's limit. It leaves in about 24 hours."> | <img src="own-sister.png" width="180" alt="The helper's page says: A payment calls for help. Someone may be forcing the owner to pay. Their phone was at -1.2892, 36.8169."> |

<!-- BEGIN:evidence-unchanged -->
**Our page [Pay from the wallet you have](https://rob-this-vault.blackcat.co.ke/#send).** From [this ordinary account](https://stellar.expert/explorer/testnet/account/GCULRVPJBZSO42Q4PEETQHP3QS5GASHC5Z4TUPOBLF5ZIDZVSSYF4TR5) the wallet signed [15 XLM](https://stellar.expert/explorer/testnet/tx/97e167231dd95f5c9f030905ded6dc6b8214c998bb1bc428d3e88fb7afe24fe1), and [15 XLM with a call for help](https://stellar.expert/explorer/testnet/tx/aeb5322bbeeb462556a457e444a39fbcfea5d23bc77501ff08824d562fd1f4a6) from Uhuru Park, Nairobi. Its window was the same picture both times, byte for byte, and the page said the same. The money left at once. The page works on the main network too: [with real money](#with-real-money).

**Varial's app on a phone.** Version 1.33.30 from the Play Store, on a phone with Android 15 and with a new account. With our page open in Chrome on the same phone it signed [1 XLM](https://stellar.expert/explorer/testnet/tx/84ebd431e53d92a832357486f6c87f23bb7e9bbdceb44d0908a876a12f66de17) and [1 XLM with a call for help](https://stellar.expert/explorer/testnet/tx/94a06320480a360188873411073d5d79658481a398749f656344735beb308956). With the page open on a computer it signed [1 XLM](https://stellar.expert/explorer/testnet/tx/65731a984177c56260a9c5ed657aeed3562afeddf3452687763e744779fae2dd) and [1 XLM with a call for help](https://stellar.expert/explorer/testnet/tx/8ad9a336a227f15f7ef046a242acb3cd6fa24a3e7eebb3ec961c4cf609ff81fd) from Uhuru Park, Nairobi. A script tapped the phone and compared the app's screens: the same words after both PINs, because the app allows no pictures. After "Cancel" in the app nothing was sent. The page and the app talk over WalletConnect ([our side of it](../../sdk/src/wallet-connect.ts)). All of this was on testnet.

**Our page [Keep your wallet](https://rob-this-vault.blackcat.co.ke/#own).** The same account is the only key of [these savings](https://stellar.expert/explorer/testnet/contract/CCMBPDU5QDX3IJMC6W7NBDSTJ2PH2LD74BETDE3SBMRLDRWG3Q43WAI3). [$85 after the usual PIN](https://stellar.expert/explorer/testnet/tx/8dc98905dcdc47501f05f8a0a7f628cd9d5f9670a5702dad296238e417d19983) and [$85 after the alarm PIN](https://stellar.expert/explorer/testnet/tx/f7abe542f6bb5d1df1f9e81fa06c5c6c64c0732d6943a20ef98bd4a5da5d8f29) both had to wait a day. The wallet's window and the page showed the same pictures both times. A sister in another browser, who has only her link, read the place and [froze the savings](https://stellar.expert/explorer/testnet/tx/0eee510b143791cc70f03f2d4cce12ee2fdc8cf585272e51b5a76c8bfc0c4fee). All $100 are still there.

The alarm keys are in `testnet-deployment.json` on purpose, so that `./demo.sh verify` and [the helper's page](https://rob-this-vault.blackcat.co.ke/#watch/CCMBPDU5QDX3IJMC6W7NBDSTJ2PH2LD74BETDE3SBMRLDRWG3Q43WAI3/74214242bb290673028a3711a784c8453327ceae86b8c83861922e448384b604) can read the calls.
<!-- END:evidence-unchanged -->

What it does not do:

- **The usual money in the wallet is not held back.** Whoever holds your unlocked wallet can send all of it at once. The first page calls for help when that happens on it. The second one is for savings next to it.
- **No alarm goes out if they do not use our pages.** The robber can take the same wallet to another website. For the savings the daily limit and the wait still hold there, because they are in the contract. But only a payment prepared by a page or an app that knows the alarm key can call for help. Of the others from your usual account your sister sees that [nobody typed a PIN](../../docs/HIDDEN-ALARM.md#used-without-a-pin).
- **For the savings, the wallet's window does not show the sum.** It shows a code that stands for the payment, and the sum is on our page. For a payment from your own account it shows both the sum and the recipient, under "Transaction details".
- **Nothing freezes by itself.** Your sister does it with her link, or anybody with your paper code. If nobody does, the payment leaves after a day.
- **What is frozen on our page stays frozen.** The contract lets your wallet and one of two helpers open the savings again, and the two helpers can give them a new key. The page is for trying it, with test money: it throws the helpers' keys away.
- **The page has the alarm key.** Somebody with the browser's developer tools can find it there. It can freeze the savings, and cannot move money.

Repeat it: build the wallet as [below](#repeat-it), without the line `git apply`, and run `npx tsx examples/varial/unchanged.ts ../freighter/extension/build` (about four minutes; `PART=ordinary`, `savings` or `main` runs one part). It makes a new wallet, new savings and new payments on testnet, plays the sister in a second browser, connects once with the wallet set to the main network, and ends with "Every step went as expected."

### With real money

<!-- BEGIN:evidence-paid -->
On 1 January 2027, on Stellar's main network, through our page at its own address:

| Stellar's own wallet, unchanged | After the PIN | After the alarm PIN |
|---|---|---|
| The app from the Play Store, 1.33.30, on a phone with Android 15 | [0.5 XLM](https://stellar.expert/explorer/public/tx/943d701e0afd4b952cc125703d070629b9011b95f54cb29972ba66655b49627d) | [0.5 XLM, calls for help](https://stellar.expert/explorer/public/tx/f645fefd0e759d59716f7959aa2d3688da4bb1463bc6b5d71325fab0f06aace8) |
| The browser wallet, 5.55.0, built by us from its source | [0.1 XLM](https://stellar.expert/explorer/public/tx/c7718102278c00761d09925a667b716a105b3150fd870e9d88f05ba2c51cce08) | [0.1 XLM, calls for help from Uhuru Park, Nairobi](https://stellar.expert/explorer/public/tx/47c27010d23fb77beab62c83558a109acea9bbde50a5beec379254c02a22b1a0) |
| The same browser wallet, with Circle's USDC | [0.02 USDC](https://stellar.expert/explorer/public/tx/6b29d5ff7fdf221ddc0f01d82dc9c79d59bdce43cd7638a0300c72a57598eebf) | [0.02 USDC, calls for help from Uhuru Park, Nairobi](https://stellar.expert/explorer/public/tx/7c53580250a9a6c15979e7adb75fa32981e029bccd55387c956a6d50d8c9f1b7) |

**Who paid whom.** Both accounts are ours, [this one](https://stellar.expert/explorer/public/account/GB6MSHYS32H6LU5MGFETZAQNRZH26DBZVE3PW2EWTKZC2S7LPX6B2EUR) and [this one](https://stellar.expert/explorer/public/account/GDYFANA2L3DT2TIKHUS22V7VHWV47DHZNFVSNPAEU6QUOEU2OSP27ART), and a script did the typing and tapping. We bought the XLM for it, and changed a little of it into USDC. As far as we know nobody else has paid there yet. The place is an example, not where we were.

The helper's page showed each call for help, and stayed silent after the payments with the PIN. Their alarm keys are in `mainnet-payments.json` on purpose, so that `./demo.sh verify` can read the calls.

**Look at "Transaction details" before you confirm.** Above them, the app says "No balance changes detected" on the main network, although the payment moves money. It says so after either PIN. Under "Transaction details" the sum and the address are right. For the run in the browser we answered in the place of Varial's own server, so that version said that it could not scan anything, and its button read "Confirm anyway".
<!-- END:evidence-paid -->

### Why our page has an address of its own

Set to Main Net, Varial asks a company, Blockaid, about every website before it connects. The extension [asks the same place](https://github.com/stellar/freighter/blob/5.55.0/extension/src/popup/helpers/blockaid.ts). On Test Net neither of them asks. At its first address our page got a warning, so we let the app connect to others too, on 1 January 2027 with version 1.33.30:

| Address | What the app says |
|---|---|
| `rob-this-vault.pages.dev`, our page at its first address | "This site was flagged as malicious" |
| `qzxw-9481-page.pages.dev`, `.netlify.app` and `.vercel.app`: made up, there is no such page | the same |
| `m0th3rch1p.github.io`: ours, and empty | the same |
| `qzxw-9481-page.com`: made up | "This site was flagged as suspicious" |
| `rob-this-vault.blackcat.co.ke`, the same page at an address of our own | no warning |

Every free address that we tried got the warning, also those without any page behind them. So we moved the page to a domain of ours, and the app connects to it without a warning. We tried that with the app, not with the extension. No warning does not mean that somebody has checked the page: nobody outside has. Look at [what it can and cannot do](../../docs/THREAT-MODEL.md#the-page-for-payments-from-an-ordinary-account).

## With the patch

It gives the wallet a second password, for when somebody forces you to pay. It opens the same wallet, and it pays as always. But the payment [calls for help](../../docs/HIDDEN-ALARM.md#in-an-ordinary-account), and only the person you chose can see that.

| You set it once | After your usual password | After the alarm password | Your helper's phone |
|---|---|---|---|
| <img src="settings.png" width="200" alt="Varial's settings, with a new page: Alarm password. A second password, for when somebody forces you to pay."> | <img src="sent-usual.png" width="200" alt="Varial says: Sent! 85 XLM was sent to GB…"> | <img src="sent-alarm.png" width="200" alt="Varial says: Sent! 85 XLM was sent to GB…"> | <img src="helper.png" width="200" alt="The helper's page says: A payment calls for help. Someone may be forcing the owner to pay. Do not call or message their phone."> |

<!-- BEGIN:evidence-varial -->
Both payments are from one run on testnet, by [this wallet](https://stellar.expert/explorer/testnet/account/GCA4TCW4WRZ3IMOXNM2IRZAEA45O7URH2O5TEW76P2QK7K5QP5FFHGX6): [85 XLM after the usual password](https://stellar.expert/explorer/testnet/tx/4bbff1fbdd0f10de35c139c086aeb997e70f529988f899dcdbe65503caa60fa6), and [85 XLM after the alarm password](https://stellar.expert/explorer/testnet/tx/fc2a84f898c18b0e5ad02b92f37a9ac5526ca133575d55f1ef5afbd9713fce21), which calls for help. The two pictures of "Sent!" are the same file, byte for byte. `./demo.sh verify` finds the call for help on the ledger, and so does [the helper's page](https://rob-this-vault.blackcat.co.ke/#watch/GCA4TCW4WRZ3IMOXNM2IRZAEA45O7URH2O5TEW76P2QK7K5QP5FFHGX6/d94cac12978cd95557c81b1ed22e3a6506ca9db20d925f5a8b1abd31acaf5d58). Its alarm key is public on purpose.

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
