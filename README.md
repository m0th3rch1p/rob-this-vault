# Rob This Vault

**A second PIN for your wallet, for when somebody makes you pay.**

<a href="https://youtu.be/LsxuBqu0ob4"><img src="docs/images/robbed.webp" width="760" alt="A robber wants everything. The owner types a PIN, and the phone says: waiting. It was the other PIN. Somewhere else the sister's phone turns red: the alarm PIN was used. It shows where the owner is, and the vault is frozen. The money never left."></a>

<sub>The start of our [video](https://youtu.be/LsxuBqu0ob4) (under 3 minutes). The phones show the real page with test money, and the place is an example.</sub>

- **It calls for help.** You type the alarm PIN, and the payment is made as always: the same screen, and on the public ledger it looks the same as with your usual PIN. But inside it is a hidden call for help, and the place you are at if you allowed that. Your sister's phone shows both. *On Stellar's main network, with the wallet and the account that you have. No contract.*
- **It shows when nobody typed a PIN.** "Not on that page. Open your wallet and pay there." Or a thief has your secret words. Then your sister's page says "Used without a PIN". *On the main network too.*
- **It can hold the money back.** In our vault, more than $15 waits for a day, and your sister freezes it. *On testnet, and on the main network with play money only, until it is audited.*

## Try it

No wallet, no account, nothing to install.

| Do this | It takes | What you should see |
|---|---|---|
| **[Be robbed.](https://rob-this-vault.blackcat.co.ke/#forced)** Press "Pick two for me" and make the vault. Send the $85 with each PIN | 2 minutes | Your phone says the same both times. Your sister's phone turns red after one of them, and she can freeze the vault before the money leaves |
| **[Pay around the PIN.](https://rob-this-vault.blackcat.co.ke/#send)** Choose two PINs and "Use a practice wallet". Open her page, then press "Pay without a PIN" | 1 minute | A few seconds later her page says "Used without a PIN" |
| **[Rob our vault on Stellar's main network.](https://rob-this-vault.blackcat.co.ke/#rob)** You get the key of the stolen phone | 5 seconds | The network refuses, because the vault is already frozen. There is play money in it |
| **[Spot the alarm.](https://rob-this-vault.blackcat.co.ke/#spot)** Two real payments, and one of them calls for help | 20 seconds | You can only guess. Then the sister's key shows which one it is |
| **[Check what we claim.](https://rob-this-vault.blackcat.co.ke/#proof)** In a terminal: `./demo.sh verify` | half a minute | 66 checks. Your own browser looks up our recorded payments, vaults and wallets |

## What is real, and what is not

| | Today |
|---|---|
| The call for help, from a wallet that people already have | **On the main network.** Four payments of real money with [Varial](https://varialwallet.com/) (Freighter before), Stellar's own wallet, as its makers wrote it. Both accounts are ours |
| "Used without a PIN" | **On the main network.** [This payment of 2.1 XLM](https://stellar.expert/explorer/public/tx/ff354c63543b4cbba1994bcf983c97db9416352f69ffe0658d1669556922babe) we made without our page, and it shows. The four with a PIN do not |
| Holding the money back | **On testnet.** On the main network we have robbed one vault and one wallet of our own, with a coin that is worth next to nothing |
| In wallets and apps of others | The library is [on npm](https://www.npmjs.com/package/rob-this-vault), and it has run on testnet with [three wallets](examples/wallets-kit) and [twelve wallet contracts](docs/DEPLOYMENT.md#the-alarm-in-other-wallets). **Nobody has built it in yet** |
| People | Three people outside this project have tried it, with test money. As far as we know, nobody else has paid with it |
| A review by somebody else | **None.** Not of the page, not of the library, not of the contracts |

**For the judges.** *Working product:* the two tables above. *Innovation:* [how the alarm is hidden, and what comes closest](docs/HIDDEN-ALARM.md). *Market fit:* [who needs this](docs/WHO-NEEDS-THIS.md), and what we do not know. *Code quality:* [how it is tested](#how-it-is-tested), and [how to check each claim](AGENTS.md#verify-each-claim).

## Use it today

**[Pay from the wallet you have](https://rob-this-vault.blackcat.co.ke/#send), on Stellar's main network.** You need Varial: its app on your phone, or its extension in the browser of a computer. It stays as it is, and so does your account.

1. You choose two PINs, and the page shows a link. You give that to your sister, once.
2. From then on you pay from this page, in XLM or USDC: a PIN here, then "Confirm" in your wallet.
3. After the alarm PIN, her page shows that somebody forces you, and where you are if you allowed that. She can get an alert even when that page is closed.

There is no contract of ours in it, and we never hold your money. The page sends nothing but the payment that you asked for ([the check](sdk/src/send.ts)). **It does not save the money either:** from an ordinary account everything leaves at once, with either PIN. What you get is that somebody knows at once, and where.

<!-- BEGIN:evidence-paid-one -->
**It has run with real money, in Stellar's own wallet as its makers wrote it.** On 1 January 2027, on the main network, we paid 0.5 XLM twice from Varial's app on a phone, and 0.1 XLM twice from Varial in a browser. After the PIN her page stayed silent ([phone](https://stellar.expert/explorer/public/tx/943d701e0afd4b952cc125703d070629b9011b95f54cb29972ba66655b49627d), [browser](https://stellar.expert/explorer/public/tx/c7718102278c00761d09925a667b716a105b3150fd870e9d88f05ba2c51cce08)). After the alarm PIN **it called for help** ([phone](https://stellar.expert/explorer/public/tx/f645fefd0e759d59716f7959aa2d3688da4bb1463bc6b5d71325fab0f06aace8), [browser](https://stellar.expert/explorer/public/tx/47c27010d23fb77beab62c83558a109acea9bbde50a5beec379254c02a22b1a0)). The wallet showed the same with either PIN. Both accounts are ours, and as far as we know nobody else has paid there yet. [All of it](examples/varial#with-real-money).
<!-- END:evidence-paid-one -->

**What if they make you pay in the wallet itself?** There is no PIN of ours to type there. But a payment with a PIN, either one, comes from an address with a number in it, and a payment that the wallet makes by itself does not. So your sister's page lists everything that your wallet signed without a PIN. It may have been you, so she has to ask. On testnet her page showed it 7 and 8 seconds later. This is also how she sees that somebody has your phone or your secret words, and pays without you. [What still gets past it](docs/HIDDEN-ALARM.md#used-without-a-pin).

**How much could somebody take who has your wallet open in front of them?** [Check it](https://rob-this-vault.blackcat.co.ke/#check). This needs only your public address.

## Who it is for, and why they would use it

**It is for people who keep dollars on their phone** where a phone is snatched while it is unlocked, or its owner is made to pay: in cities like Nairobi, Johannesburg and São Paulo.

**A bank in South Africa has given its customers such a code.** With the [panic code](https://www.discovery.co.za/bank/blog-security-code-and-panic-code-keep-you-safer) of Discovery Bank, the app "behaves as normal" while the bank gets "your live location". It "has apparently helped quite a few Discovery clients", a consumer journalist [said in June 2025](https://www.ewn.co.za/discovery-bank-launches-panic-code-security-feature-but-be-aware-that-misuse-could-cost-you). The bank publishes no numbers.

**A wallet has no bank behind it, and everybody can read the ledger.** A robber can look up what your wallet did. So we put the alarm inside the payment itself. We looked for a wallet that does this and found none.

<!-- BEGIN:evidence-people-first -->

<!-- END:evidence-people-first -->

- **People ask for it.** On the street "bad guys force the person to enter pin", [wrote a user of the Phoenix wallet](https://github.com/ACINQ/phoenix/issues/607) who wants a second one. We found such requests [to 16 wallets](docs/WHO-NEEDS-THIS.md#people-who-use-wallets-ask-for-it), none of them on Stellar. In Kenya a tweet that wanted an alarm PIN in M-Pesa, with a "silent alarm with your location", [went viral](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/) in February 2026.
- **The police asked for the place.** In São Paulo people are taken away and made to pay with Pix. The head of the civil police wanted "the location at the moment the person uses Pix", a prosecutor [told the state's parliament](https://www.al.sp.gov.br/spl/2023/12/Transcricao/1000539155_1000679233_Transcricao.pdf) in 2023 (our translation).

<!-- BEGIN:evidence-people-last -->
**Three people outside this project have tried it so far.** Two would want an alarm PIN in their own money app, one maybe. One of them, Marl, wrote: "Yes, I would want it on my mobile money app because I can get myself out of some tricky situations involving robbers". Another, Grace, was not sure about feeling safe while lying to thieves.
<!-- END:evidence-people-last -->

<!-- BEGIN:evidence-census-one -->
**On Stellar, one key is enough.** On 30 December 2026 we went through all 17,280 smart wallets on the main network, and could read the rules of 15,535. 23 of those ask for a second key. In the other 15,512, one key sends everything, at once. It is early: most of them lie unused so far. [How we counted, and how much they hold](docs/WHO-NEEDS-THIS.md#and-on-stellar).
<!-- END:evidence-census-one -->

**We would start with an app for money from abroad,** like [MoneyGram's in Colombia and El Salvador](https://thepaypers.com/crypto-web3-and-cbdc/news/moneygram-stellar-extend-partnership-to-scale-stablecoin-utility-in-latam). In Bogotá 40 people reported in 2025 that they were driven around and made to empty their accounts, after 8 the year before ([Vanguardia](https://www.vanguardia.com/colombia/2026/03/01/victimas-retenidas-y-cuentas-vaciadas-el-paseo-millonario-vuelve-a-atemorizar-a-los-colombianos/)). On testnet, the contract of that app's wallets carried our alarm as it is. The maker would add one call to the app, and an alert service, and would get a reason for people to keep their savings there. We have not asked yet. [Why there, and whom we would ask next](docs/WHO-NEEDS-THIS.md#where-we-would-start).

## How the vault holds the money

**The robber gets $15 that day. Anything more waits for a day,** with either PIN, so the wait gives nothing away. Before the day is over, your sister freezes the vault with one tap, or our alert service does it in the last hour. So one of the two has to be there. If nobody is watching, the alarm PIN freezes the vault at once, and everyone can look that up.

1. **The phone alone can send $15 a day.** More is <!-- TX:Thief takes $85|refused -->[refused](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199)<!-- /TX -->. It has to be announced, and <!-- TX:Thief queues the $85|waits -->[waits](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e)<!-- /TX --> about a day. (In the demo, 10 minutes.)
2. **The alarm is a number that is there anyway.** Every payment by a smart wallet on Stellar carries 64 bits that wallets pick at random. After the alarm PIN, 25 of them are the alarm and 39 are the phone's place, encrypted so that all 64 still look random. Only the key on your sister's phone reads them. (An ordinary account has no such number. There it stands [in the address that the payment comes from](docs/HIDDEN-ALARM.md#in-an-ordinary-account).) There is no second message, so whoever blocks the alarm blocks the payment too. [The method, with numbers to test against](docs/HIDDEN-ALARM.md).
3. **Help is called, and the vault freezes.** Your sister sees the alarm on a map and <!-- TX:The sister freezes the vault in the pictures|freezes the vault -->[freezes the vault](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473)<!-- /TX -->. If she does not, our [alert service](push) <!-- TX:The alert service freezes the vault|does it -->[does it](https://stellar.expert/explorer/testnet/tx/40e609557b91151656b6083c04cc33a5ecb15d7f89f129b31956e6da7cc94902)<!-- /TX --> an hour before the money can leave. If nobody is watching, the alarm PIN <!-- TX:Alarm PIN: the vault is frozen right after|freezes it at once -->[freezes it at once](https://stellar.expert/explorer/testnet/tx/38f486f598578b9b5cbbda31b69e37a7cc0f13b09ed42d2440b2d67ea22f97c2)<!-- /TX -->. A freeze throws away everything that waits.
4. **You get the vault back.** A recovery key, or 2 of 3 guardians, <!-- TX:The new key finishes the recovery|move it to a new phone -->[move it to a new phone](https://stellar.expert/explorer/testnet/tx/dcf838015bfe5208bda294d271838b5ca93f99c9ffc18b1a3724dae0d0d1239c)<!-- /TX -->. If the vault was frozen first, the thief <!-- TX:The thief cannot veto it|cannot cancel that -->[cannot cancel that](https://stellar.expert/explorer/testnet/tx/753b795bf36d9a3828a9957a9d6d468d7a739429806205d7f8f8c783d0520320)<!-- /TX -->. [What a thief can try with your unlocked phone](docs/STOLEN-PHONE.md), with a transaction for each.

It is a smart account, built on OpenZeppelin's. The page makes its vaults on Stellar's test network. **The vault is unaudited. Do not put real money in it.** Your own big payments wait too, so it is for savings.

<!-- BEGIN:evidence-unchanged-one -->
**The same wallet, unchanged, also opens savings that wait,** with test money. From [these](https://stellar.expert/explorer/testnet/contract/CCMBPDU5QDX3IJMC6W7NBDSTJ2PH2LD74BETDE3SBMRLDRWG3Q43WAI3) the [$85 after the alarm PIN](https://stellar.expert/explorer/testnet/tx/f7abe542f6bb5d1df1f9e81fa06c5c6c64c0732d6943a20ef98bd4a5da5d8f29) did not leave, and a sister in another browser [froze them](https://stellar.expert/explorer/testnet/tx/0eee510b143791cc70f03f2d4cce12ee2fdc8cf585272e51b5a76c8bfc0c4fee). [How to repeat it, and what it does not protect](examples/varial).
<!-- END:evidence-unchanged-one -->

<!-- BEGIN:evidence-mainnet-one -->
**Robbed on Stellar's main network too,** with play money and [a script of ours](scripts/mainnet-vault.ts) in every role. [Our vault](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) held 0.1 KALE, a coin worth next to nothing. The robber had the phone and got [0.01](https://stellar.expert/explorer/public/tx/7dd8459b941f5c83a850f0f20923c13dca5dcac74ce7698763d7d2ce862a6b0e). Two payments of 0.04, [one with the PIN](https://stellar.expert/explorer/public/tx/1abb6a8f20d292ed1aa42b7a52b620035f9dc0854eb593205d7429ad297376b5) and [one with the alarm PIN](https://stellar.expert/explorer/public/tx/17334a05db99ee1cbde0f185b4a49da7184a4ea8c745d989441853bec4a8fe0e), had to wait for a day, and [one freeze](https://stellar.expert/explorer/public/tx/22dee0b825aeaa5ea66031756aabafab39e103b9b60cc9769326403f429d0e34) threw out both. Which of them calls for help? Only the alarm key shows it, and [we published that key](docs/DEPLOYMENT.md#robbed-on-the-main-network).

**Now it is your turn.** [A second vault](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) there is frozen, and everybody has the key of its stolen phone: the SHA-256 of `rob this vault: the key of the stolen phone`. [Take the money](https://rob-this-vault.blackcat.co.ke/#rob), or run `npx rob-this-vault`.
<!-- END:evidence-mainnet-one -->

## What if they do not let you go?

Money that waits has a dangerous side. Kidnappers "will sometimes hold the victim longer to avoid exceeding the daily limit", says [a 2025 paper](https://www.acigjournal.com/The-Role-of-Cybersecurity-in-Addressing-Express-Kidnappings-Challenges-and-Innovative,210222,0,2.html). A limit alone leaves you in their hands, and nobody knows. That is what the alarm is for: your sister can know from the first payment on, and if they make you pay again elsewhere, she sees the new place. Her page tells her to call the police, and not to call you.

**We do not know whether that makes a robbery safer.** Nobody has measured it. If they still hold you when the money does not come, it can go badly. [Seven hard questions about alarm PINs](docs/ALARM-PIN.md#good-questions), from people in Kenya, with our answers.

## Can the robber tell?

| You type your PIN | You type your alarm PIN | Your sister's phone | Anybody else who looks up your wallet |
|---|---|---|---|
| <img src="docs/images/robber-pin.png" width="170" alt="The phone says $85, waiting"> | <img src="docs/images/robber-alarm.png" width="170" alt="The phone says $85, waiting"> | <img src="docs/images/sister-alarm.png" width="230" alt="Her page says: the alarm PIN was used, where the phone was, do not call or message their phone, the vault freezes by itself in about 7 minutes"> | <img src="docs/images/anybody.png" width="190" alt="A stranger's page says: money is leaving, $85 and $85, with no word about an alarm"> |

<!-- BEGIN:evidence-pictures -->
All four are from one run on Stellar testnet: [the $85 with the PIN](https://stellar.expert/explorer/testnet/tx/04125e2c4ba140598764eb6a9595ab7cd8b247bbc0cf4a9c0c1e87684c2defc0), [the $85 with the alarm PIN](https://stellar.expert/explorer/testnet/tx/67730a32e3e0f28294cd4fd4c8b6b32ebe1bc14b72c9fce6a8a764edbf421efa), and [the freeze by the sister](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473) before either could leave. In this demo a payment waits 10 minutes, and not a day. The first two pictures are the same file, byte for byte.
<!-- END:evidence-pictures -->

We told 36 vaults 180 times to pay $85, with either PIN in random order, and looked for a difference.

| Who looks | What they find |
|---|---|
| Somebody who watches the phone | The same screens, the same pixels, the same fingerprint prompts and the same question for the place |
| A program that compares 780 things about every payment on the public ledger | Nothing: it was right 109 times of 180. With the PINs shuffled at random, so that there is nothing to find, it gets 56 to 115 |
| Your sister, with her key | Right 180 times of 180, and the right place in every alarm |

This is about the payment, and about our vault. Two things can be seen by somebody who looks on the ledger:

- **The freeze that follows is public.** It comes in the last hour if your sister does not act before. If nobody was watching when you paid, the alarm PIN freezes the vault at once, and then a robber who looks can know it while you are still there.
- **From an ordinary account, the page pays from an address that begins with M,** with either PIN. [Hardly anybody does that](docs/HIDDEN-ALARM.md#in-an-ordinary-account), so somebody who knows our page can guess that you used it, but not which PIN you typed.

The test is our own, and `./demo.sh verify` works it out again from the public ledger. [How other alarm PINs do it, and what gives them away](docs/ALARM-PIN.md).

## Put it in your own wallet

| You make | You add | The alarm | The money can wait too |
|---|---|---|---|
| An app that asks other wallets to sign | [one line and a PIN window](examples/wallets-kit) | in payments from your app | no |
| A wallet for ordinary accounts | [one call](examples/ordinary-account), or for Varial [our patch](examples/varial#with-the-patch), which its makers have not seen yet | in every payment | no |
| A smart wallet | one call, as below | in every payment | yes, with [the latch](docs/LATCH.md): one signature by the owner. Unaudited, so with test money only |

<!-- BEGIN:evidence-wallets-kit-one -->
**An app can put it in front of other people's wallets,** with one line around its list of wallets and a PIN window of its own. Apps on Stellar ask wallets to sign through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit), which was downloaded [137,899 times](https://api.npmjs.org/downloads/point/2026-12-01:2026-12-30/@creit.tech/stellar-wallets-kit) in December. [With our `withAlarm`](examples/wallets-kit), [Varial](https://stellar.expert/explorer/testnet/tx/be8f2a9f37f8adf09ee7aa7319862784b40298a0e3967a7c325ee33cfc7e30d8), [xBull](https://stellar.expert/explorer/testnet/tx/820bd79d781b5711c4b80a08b2f0ea78ef5bf2e6f6ac202f536f6551716686f7) and [Albedo](https://stellar.expert/explorer/testnet/tx/f8e45203c2333bdc4ea7857017157735c92039f5381a68ea6ceaa2aa19be2268) signed a call for help on testnet, each as its makers wrote it. We have not tried the kit's other wallets. Nobody uses this yet: we wrote it on 1 January, and its makers do not know about it.
<!-- END:evidence-wallets-kit-one -->

`npm install rob-this-vault`. The alarm is one change between making a payment and signing it:

```ts
import { hideAlarm, listenForCalls } from "rob-this-vault";

// Once, when the owner chooses an alarm PIN: 32 random bytes. The phone keeps them, and the helper gets them.
const alarmKey = crypto.getRandomValues(new Uint8Array(32));

// For each payment. entry: what Stellar's SDK (17) wants signed. expiration: the last ledger in which the signature counts, for example the latest + 100.
// place: { lat, lon, within: metres }, or null. Ask the phone for it with either PIN, or the question gives the alarm away.
if (alarmPin) entry = xdr.SorobanAuthorizationEntry.fromXdr(hideAlarm(entry.toXdr(), alarmKey, networkPassphrase, expiration, place));
// Then sign and send it as always, up to that ledger.

// On the helper's phone. Or give them the link below, and write nothing.
listenForCalls(address, alarmKey, (heard) => { if (heard.status === "ok") for (const call of heard.fresh) console.log(new Date(call.at), call.place); });
```

<!-- BEGIN:evidence-any-wallet-one -->
**The contracts of the wallets that people have can carry it.** 87 of 100 smart wallets on Stellar's main network run one of twelve programs. [The alarm worked in all twelve programs](docs/DEPLOYMENT.md#the-alarm-in-other-wallets), on testnet and as they are: a wallet's contract never sees the number. Its app has to make one call more, or the page that prepares the payment.

**It goes into ordinary accounts too, without any contract,** and most accounts on Stellar are of that kind: [how](docs/HIDDEN-ALARM.md#in-an-ordinary-account), and [an example](examples/ordinary-account) of 20 seconds. [Our patch](examples/varial#with-the-patch) gives Varial an alarm password of its own, for the payments that you make in it: [this one](https://stellar.expert/explorer/testnet/tx/fc2a84f898c18b0e5ad02b92f37a9ac5526ca133575d55f1ef5afbd9713fce21) calls for help. The wallet's own 4,598 tests pass with it.
<!-- END:evidence-any-wallet-one -->

**There are examples for both of Stellar's own kits,** the [Smart Account Kit](examples/smart-account-kit) and [Passkey Kit](examples/passkey-kit). The kits stay as they are, and the app changes the number between building a payment and signing it. On 31 December 2026 [we asked the makers of the first](https://github.com/stellar/smart-account-kit/issues/54) for [an option that makes it one line](examples/smart-account-kit#the-option-that-the-kit-lacks).

**The helper's side is ready.** Your wallet shows its owner one link to give away: `https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarm key>`. [That page](docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet) shows every call for help, on a map if the phone knew the place, and sends an alert when it is closed: on testnet within 20 seconds of the payment, nine times of nine. Our own service is a small one ([its limits](push/README.md#limits)). Yours runs [the same code](push/README.md#wallets-that-are-not-our-vaults).

<!-- BEGIN:evidence-wallets -->
**An alarm only saves money that waits.** [The latch](docs/LATCH.md) adds a limit, a wait and a freeze to a smart wallet, with one signature of its owner, and the money stays where it is. We tried it on copies of 130 real wallets from Stellar mainnet that one key can empty: 127 held, and the other 3 cannot carry it. It has [run on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) too, on a wallet with the unchanged program of Stellar's Smart Account Kit.
<!-- END:evidence-wallets -->

<!-- BEGIN:evidence-costs -->
**What it costs.** The alarm adds no fee. The rest are the network's fees, as we saw them [on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) on 31 December 2026: 1.6 XLM to make a vault, once (about 17 cents that day), 0.02 to 0.064 XLM for a payment (less than a cent), and 0.21 XLM to put the latch on a wallet. The wallet's maker can pay them for its users, as [a free service](docs/DEPLOYMENT.md#a-hidden-alarm-on-the-main-network) did for us.
<!-- END:evidence-costs -->

## How to run it

```sh
npx rob-this-vault   # no clone: finds the alarm, robs our vault, then a wallet with and without the latch
./demo.sh            # the page on your own computer: http://localhost:8788
./demo.sh verify     # checks our evidence against the public ledger
```

Needs Node 22.12 or newer and an internet connection, on Linux or macOS. No accounts, no environment variables, no secrets, no XLM of your own. [All commands](AGENTS.md#commands).

## How it is tested

[![ci](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml) [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml)

| | How | Result |
|---|---|---|
| The five contracts: the four on the main network, and the checker of post-quantum backup keys, on testnet | 172 tests, which reach 98% of the lines | We put 540 mistakes in on purpose. The tests notice 538, and the other two change nothing |
| The money rules of [the latch](docs/LATCH.md) | 7 proofs with Kani, on every push. Six hold for every possible input | No payment takes a day over the limit, and nothing leaves a frozen wallet. The seventh tries any three payments in a row |
| App, library and alert service | 521 tests. The pages are played in Chrome, Firefox and Safari's engine | They hold with refusals and lost connections too |
| [A physical phone](docs/DEPLOYMENT.md#the-alarm-pin-on-a-physical-phone) | A vault with a real fingerprint, then both PINs. Then eight alarms with the page closed | The same screen in every pixel. Each alarm arrived, 6 to 17 seconds after the payment |
| All of it, on testnet | A script robbed 100 vaults: a payment of $10 and five ways to the rest, in a different order each time | The $10 went through, because it fits into the $15 a day. The other $90 stayed in every vault |
| [On Stellar's main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) | The vault, and a wallet of another make with the latch, each robbed there with a coin that is worth next to nothing | The robber got 0.01 of 0.1 KALE, which fits into the daily limit |
| [The code on the main network](#contracts) | An outside service, [Soroban Verifier](https://sv.blocksmith.co), rebuilt our four programs from the source | The same bytes as on the ledger, four times of four. It does not judge whether they are safe |
| [A security scanner](docs/SCANNER.md) | [Scout](https://github.com/CoinFabrik/scout-audit), made by CoinFabrik for Stellar contracts, on all five | 82 findings. We wrote down what is behind each one, and found no mistake. That is our own reading, and no audit |
| Every morning | GitHub robs a new vault, and types an alarm PIN in another | The second badge |

```sh
npm ci && npm test      # the 521 tests of the app, the library and the alert service: about 4 minutes
./demo.sh contracts     # the 172 tests of the contracts, in Docker: 10 minutes or more the first time
./demo.sh prove         # the 7 proofs, in Docker: about 8 minutes the first time
```

[The details, and how to repeat each](docs/TESTING.md). All of it is by us. Nobody else has reviewed the contracts. The contracts are in [`contracts/`](contracts), the library and the command in [`sdk/`](sdk), the page in [`web/`](web), and the alert service in [`push/`](push).

## Honest limits

- **Nobody outside has reviewed any of it,** and only a few people outside this project have tried it. The table [at the top](#what-is-real-and-what-is-not) says what ran where.
- **Your wallet has to be Varial, for now.** Its app on a phone works for payments, over WalletConnect. The savings need its extension, so a browser on a computer. We have tried no other maker's app.
- **Somebody has to act on a hidden alarm:** your sister, our small alert service, or any computer that runs `npx rob-this-vault watch`. If all of them fail for the whole wait, the money leaves. The phone asks the service about once a day whether it watches, so a service that has just failed is noticed late.
- **If nobody watches from the start,** the alarm PIN freezes the vault at once, and everyone can look that up. Otherwise the freeze comes hours later.
- **The $15 is per day.** Until the vault is frozen, a thief can take it again every day.
- **Choose guardians who would never help a thief.** One of them, together with your stolen phone, can take the vault. [Every combination of stolen keys](docs/THREAT-MODEL.md#two-credentials-compromised).

[All limits we know of](docs/THREAT-MODEL.md#honest-limits), and what each key alone can do.

## Contracts

**The code on the ledger is this source.** On every push, GitHub builds our four programs from this repository, the vault, the latch and the two that check keys, and compares them with the hashes on the main network: [the script](scripts/verify.sh). An outside service, [Soroban Verifier](https://sv.blocksmith.co), did the same on 31 December 2026 and got the same programs ([the vault](https://results.sv.blocksmith.co/reports/21e51a20040e74ebab7ffd3ed19d73c6f4f3a4b3447b80d3b5f076e65274070d.json), [the latch](https://results.sv.blocksmith.co/reports/1dc89e3290b2517434cfa8d62c05247f3a50fe21d275a5317f126cdd747e334e.json), [software keys](https://results.sv.blocksmith.co/reports/bb9c8020ff7a2396ebc12e8e56b8589bac0f5b1ec47a61cd4b20315b3ebac6e2.json), [passkeys](https://results.sv.blocksmith.co/reports/08d3e087d796de9291090d6507126eca4d28979d3438011d0c14d28b345831b7.json)). It says nothing about whether the code is safe.

<!-- BEGIN:evidence-mainnet-contracts -->
On the main network:

| Contract | Id or wasm hash | Put there in |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | [2e308ac1](https://stellar.expert/explorer/public/tx/2e308ac1180fae68996180ea82d52092d726b25fcf9f326ef098d3cc5dd704e0) |
| latch code | `9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` | [39eb7fff](https://stellar.expert/explorer/public/tx/39eb7fffc45934883ac6d11a35010e7ff38afa2cb54e324c87bf9c1191438dd2) |
| the vault that was robbed | [`CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY`](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) | [1df17ed7](https://stellar.expert/explorer/public/tx/1df17ed7f5505c87b343ba44f1c5eb1e9ec304701a4f7cbf7fc8ae0c84cac9fb) |
| the vault that you may rob | [`CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2`](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) | [5e09cffb](https://stellar.expert/explorer/public/tx/5e09cffbfde499c24eba7f57122270fd605f176d1a154d9790989350a8608f9d) |
| the latch | [`CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX`](https://stellar.expert/explorer/public/contract/CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX) | [37376d6b](https://stellar.expert/explorer/public/tx/37376d6b6c141298d5a48d32f2c7ab9bb46aed9b73a837d809ecdaef57538e62) |
| software key verifier | [`CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG`](https://stellar.expert/explorer/public/contract/CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG) | [349a2103](https://stellar.expert/explorer/public/tx/349a2103d897b28d912b1d5f23c633bf65a2320d47951a291b8f3f5620e90f08) |
| passkey verifier | [`CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2`](https://stellar.expert/explorer/public/contract/CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2) | [90a9ea66](https://stellar.expert/explorer/public/tx/90a9ea66309f10a8bd238d81274c4b8b52cba78085787b659f216e8de4ac0290) |
<!-- END:evidence-mainnet-contracts -->

On testnet, with the same hashes: [contracts, vaults, and every recorded step with its transaction](docs/DEPLOYMENT.md#contracts-and-vaults). A script fills these tables from the recorded runs.

## More

[The alarm PIN](docs/ALARM-PIN.md) · [The method](docs/HIDDEN-ALARM.md) · [After a phone is stolen](docs/STOLEN-PHONE.md) · [The latch, for a wallet you already have](docs/LATCH.md) · [How it fits together, and why the backup keys withstand a quantum computer](docs/ARCHITECTURE.md) · [Compared with other work](docs/COMPARISON.md) · [Specification](docs/SPEC.md) · [Threat model](docs/THREAT-MODEL.md) · [What was built when, and with which AI](docs/PROVENANCE.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
