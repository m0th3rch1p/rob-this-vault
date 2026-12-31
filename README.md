# Rob This Vault

**A savings wallet with a second PIN, for when somebody makes you pay.**

You type the alarm PIN. The payment is made as always, and neither your phone nor the public ledger shows anything unusual. But the payment carries a call for help, and the place you are at. Your sister's phone shows both, and the savings are locked before they can leave.

**On the spot, the robber gets $15 of $100 at most.** Anything more has to wait for a day, with either PIN, so the wait gives nothing away. After the alarm PIN your sister freezes the vault with one tap, or our alert service does it, before that day is over. The other $85 stays yours.

**A bank already gives this to its customers.** With the [panic code](https://www.discovery.co.za/bank/blog-security-code-and-panic-code-keep-you-safer) of South Africa's Discovery Bank, the app "behaves as normal" while the bank gets "your live location". A wallet cannot copy that. It has no bank behind it, and everything it does stands on a public ledger, where a robber can look. So we hid the alarm inside the payment itself. We looked for another wallet that does this and found none.

**[Pay with a robber watching](https://rob-this-vault.pages.dev/#forced)** (2 minutes, no account, no wallet) · **[Rob our vault on Stellar's main network](https://rob-this-vault.pages.dev/#rob)** (5 seconds) · **[Can you spot the alarm?](https://rob-this-vault.pages.dev/#spot)** (20 seconds) · **[Check what we claim](https://rob-this-vault.pages.dev/#proof)** (half a minute) · [Video](https://youtu.be/LsxuBqu0ob4) (under 3 minutes)

| You type your PIN | You type your alarm PIN | Your sister's phone | Anybody else who looks up your wallet |
|---|---|---|---|
| <img src="docs/images/robber-pin.png" width="170" alt="The phone says $85, waiting"> | <img src="docs/images/robber-alarm.png" width="170" alt="The phone says $85, waiting"> | <img src="docs/images/sister-alarm.png" width="230" alt="Her page says: the alarm PIN was used, where the phone was, do not call or message their phone, the vault freezes by itself in about 7 minutes"> | <img src="docs/images/anybody.png" width="190" alt="A stranger's page says: money is leaving, $85 and $85, with no word about an alarm"> |

<!-- BEGIN:evidence-pictures -->
All four are from one run on Stellar testnet: [the $85 with the PIN](https://stellar.expert/explorer/testnet/tx/04125e2c4ba140598764eb6a9595ab7cd8b247bbc0cf4a9c0c1e87684c2defc0), [the $85 with the alarm PIN](https://stellar.expert/explorer/testnet/tx/67730a32e3e0f28294cd4fd4c8b6b32ebe1bc14b72c9fce6a8a764edbf421efa), and [the freeze by the sister](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473) before either could leave. The first two pictures are the same file, byte for byte. The first payment cost more, [as it does with either PIN](docs/ALARM-PIN.md#why-the-first-of-two-payments-costs-more).
<!-- END:evidence-pictures -->

<!-- BEGIN:evidence-mainnet-one -->
**Robbed on Stellar's main network too.** With play money, and [a script of ours](scripts/mainnet-vault.ts) in every role: [our vault](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) held 0.1 KALE, a coin worth next to nothing. The robber had the phone. [0.01 left at once](https://stellar.expert/explorer/public/tx/7dd8459b941f5c83a850f0f20923c13dca5dcac74ce7698763d7d2ce862a6b0e), because small payments do. 0.04 [with the PIN](https://stellar.expert/explorer/public/tx/1abb6a8f20d292ed1aa42b7a52b620035f9dc0854eb593205d7429ad297376b5) and 0.04 [with the alarm PIN](https://stellar.expert/explorer/public/tx/17334a05db99ee1cbde0f185b4a49da7184a4ea8c745d989441853bec4a8fe0e) had to wait for a day, and only the sister's phone saw which one called for help, and from where. [One freeze](https://stellar.expert/explorer/public/tx/22dee0b825aeaa5ea66031756aabafab39e103b9b60cc9769326403f429d0e34) threw out both. [Two guardians](https://stellar.expert/explorer/public/tx/ff1cba3ea6e812e2ec2fc93ba8eec7582e151ccf08bdcb2ad5a31c92c1ba600a) moved the vault to a new phone, and [that one pays again](https://stellar.expert/explorer/public/tx/9e87d65aa4a6c78ccecbad8a177bf4c60a5ce5924b9cdc0498a7d7f7faaa0a5b). The robber got 0.01.

**Now it is your turn.** [A second vault](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) there is frozen, and its phone is still in the robber's hands. You have the key of that phone too: it is the SHA-256 of `rob this vault: the key of the stolen phone`. [Take the money](https://rob-this-vault.pages.dev/#rob), or run `npx rob-this-vault`. [Every step](docs/DEPLOYMENT.md#robbed-on-the-main-network).
<!-- END:evidence-mainnet-one -->

<!-- BEGIN:evidence-any-wallet-one -->
**It can go into the wallets that people have.** 87 of 100 smart wallets on Stellar's main network run one of twelve programs. We made a wallet with each of them and paid twice. [Every time, one of the two payments called for help](docs/DEPLOYMENT.md#the-alarm-in-other-wallets). A wallet's contract needs no change for that, because it never sees the number. Its app makes one call more.

**And in ordinary accounts, without any contract.** Most accounts on Stellar are of that kind. There the number stands in [the address that a payment comes from](docs/HIDDEN-ALARM.md#in-an-ordinary-account). We tried it in Stellar's own browser wallet, Varial (Freighter before). With [our patch](examples/varial) it has an alarm password: it made [this payment](https://stellar.expert/explorer/testnet/tx/4bbff1fbdd0f10de35c139c086aeb997e70f529988f899dcdbe65503caa60fa6) after the usual password, and [this one](https://stellar.expert/explorer/testnet/tx/fc2a84f898c18b0e5ad02b92f37a9ac5526ca133575d55f1ef5afbd9713fce21), which calls for help, after the alarm password. The wallet's own 4,598 tests pass with it.

There the alarm brings help. It saves money only where a payment also has to wait: in our vault, or in a smart wallet with [the latch](docs/LATCH.md).
<!-- END:evidence-any-wallet-one -->

## How it works

1. **The phone alone can send $15 a day.** More at once is <!-- TX:Thief takes $85|refused -->[refused](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199)<!-- /TX -->. It has to be announced and <!-- TX:Thief queues the $85|waits -->[waits](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e)<!-- /TX --> about a day, with either PIN, so a wait gives nothing away. (In the demo it is 10 minutes.)
2. **The alarm is a number that is there anyway.** Every payment by a smart wallet on Stellar carries 64 bits that wallets pick at random. After the alarm PIN, 25 of them are the alarm and 39 are the phone's place, encrypted so that all 64 still look random. Only the key on your sister's phone reads them. The phone sends nothing else, so whoever blocks the alarm blocks the payment too. [The method, with numbers to test against](docs/HIDDEN-ALARM.md).
3. **Help is called, and the vault freezes.** Your sister sees the alarm on a map and <!-- TX:The sister freezes the vault in the pictures|freezes the vault -->[freezes the vault](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473)<!-- /TX --> with one tap. If she does not, our [alert service](push) <!-- TX:The alert service freezes the vault|does it -->[does it](https://stellar.expert/explorer/testnet/tx/40e609557b91151656b6083c04cc33a5ecb15d7f89f129b31956e6da7cc94902)<!-- /TX --> an hour before the money can leave, or with a quarter of the time left if that is shorter. If nobody is watching at all, the alarm PIN <!-- TX:Alarm PIN: the vault is frozen right after|freezes it at once -->[freezes it at once](https://stellar.expert/explorer/testnet/tx/38f486f598578b9b5cbbda31b69e37a7cc0f13b09ed42d2440b2d67ea22f97c2)<!-- /TX -->: the phone looks the same, but everyone can look that freeze up. A freeze throws away everything that waits.
4. **You get the vault back.** A recovery key, or 2 of 3 guardians, <!-- TX:The new key finishes the recovery|move it to a new phone -->[move it to a new phone](https://stellar.expert/explorer/testnet/tx/dcf838015bfe5208bda294d271838b5ca93f99c9ffc18b1a3724dae0d0d1239c)<!-- /TX -->. The thief <!-- TX:The thief cannot veto it|cannot cancel that -->[cannot cancel that](https://stellar.expert/explorer/testnet/tx/753b795bf36d9a3828a9957a9d6d468d7a739429806205d7f8f8c783d0520320)<!-- /TX -->. [What a thief can try with your unlocked phone](docs/STOLEN-PHONE.md), with a transaction for each.

It is a smart account, built on OpenZeppelin's. The page makes its vaults on Stellar's test network. **Unaudited. Do not put real money in it.**

## Can the robber tell?

We told 36 vaults 180 times to pay $85, with either PIN in random order, and looked for a difference.

| Who looks | What they find |
|---|---|
| Somebody who watches the phone | The same screens, the same pixels, the same fingerprint prompts and the same question for the place |
| Anybody who looks the payment up | The same payment. The number in it looks random, as it always does |
| A program that compares 780 things about every payment, from its fee to its last byte | Nothing: it was right 109 times of 180. By pure chance it gets 56 to 115 |
| Your sister, with her key | Right 180 times of 180, and the right place in every alarm |

`./demo.sh verify` works that out again from the public ledger. Other alarm PINs open a decoy wallet or freeze the real one at once. A decoy has to look lived in, and a freeze is public at that moment. [Everything we compared, and seven hard questions about alarm PINs](docs/ALARM-PIN.md).

## Who it is for, and why they would use it

**It is for people who keep dollars on their phone** where a phone is snatched while it is unlocked, or its owner is made to pay: in cities like Nairobi, Johannesburg and São Paulo. What they get depends on where the money is:

| Your money is in | The alarm calls for help | It also saves the money | What it takes |
|---|---|---|---|
| Our vault | yes | yes: more than $15 waits for a day | a new wallet |
| A smart wallet with [the latch](docs/LATCH.md) | yes | yes, in the same way | one call in the wallet's app, one signature by its owner |
| A smart wallet as it is | yes | no: one key sends everything at once | one call in its app |
| An ordinary account | yes | no | one call in its app. We tried it in [Stellar's own browser wallet](examples/varial), as a patch |

[The helper's page and the alerts](docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet) are there for all four. The vault and the latch are for savings: a big payment of your own waits for a day too.

Why they would use it:

<!-- BEGIN:evidence-people-first -->

<!-- END:evidence-people-first -->

- **People who use wallets ask for it.** On the street "bad guys force the person to enter pin", [wrote a user of the Phoenix wallet](https://github.com/ACINQ/phoenix/issues/607) who wants a second one. We found such requests [to 16 wallets](docs/WHO-NEEDS-THIS.md#people-who-use-wallets-ask-for-it). One asks for a silent call to the police. In Kenya a tweet that wanted an alarm PIN in M-Pesa, with a "silent alarm with your location", [went viral](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/) in February 2026.
- **People switch such limits on.** More than 5 million customers of the Brazilian bank Nubank [have activated a mode](https://nu.com/pt/sala-de-imprensa/consumidores/carnaval-seguro-pioneiro-modo-rua-do-nubank-ja-protege-mais-de-5-milhoes-de-clientes) in which they cap their own payments away from a Wi-Fi they trust, the bank said in February 2026. There the bank enforces the cap. Here a contract does, whatever the phone says.
- **It has helped people, at that bank.** The panic code "has apparently helped quite a few Discovery clients", a consumer journalist [said in June 2025](https://www.ewn.co.za/discovery-bank-launches-panic-code-security-feature-but-be-aware-that-misuse-could-cost-you). The bank publishes no numbers.
- **The police asked for the place.** In São Paulo people are taken away and made to pay with Pix. The head of the civil police wanted "the location at the moment the person uses Pix", a prosecutor [told the state's parliament](https://www.al.sp.gov.br/spl/2023/12/Transcricao/1000539155_1000679233_Transcricao.pdf) in 2023 (our translation). Here it is written only after the alarm PIN, and only the people you chose can read it.
- **Wallets are told to add it.** CertiK verified [52 violent attacks on people who hold crypto](https://www.certik.com/blog/intel3d-wrench-h1-2026) in the first half of 2026, a third more than a year before. It asks wallet makers for "delayed withdrawals, emergency freezes, spending caps".
- **A limit alone can make you a hostage.** Kidnappers "will sometimes hold the victim longer to avoid exceeding the daily limit", says [a 2025 paper](https://www.acigjournal.com/The-Role-of-Cybersecurity-in-Addressing-Express-Kidnappings-Challenges-and-Innovative,210222,0,2.html). So a wallet that makes money wait should also call for help.

<!-- BEGIN:evidence-people-last -->
**Three people outside this project have tried it so far.** Two would want an alarm PIN in their own money app, one maybe. One wrote: "Yes, I would want it on my mobile money app because I can get myself out of some tricky situations involving robbers" (Marl). Another: "I'm not sure I would feel safe lying to thieves holding me captive or during a kidnapping... Cool feature though, it would be better if I wasn't simultaneously fearing for my safety." (Grace).
<!-- END:evidence-people-last -->

<!-- BEGIN:evidence-census-one -->
**On Stellar, one key is enough.** On 30 December 2026 we went through every smart wallet on the main network, 17,280 of them, and could read the rules of 15,535. 23 ask for a second key. In all the others, one key sends everything, at once. It is early: 10,730 of them lie unused in the network's archive, and all together hold 14,387 USDC and 20,039 XLM. The alarm works in ordinary accounts too, and Stellar counts [10.7 million active accounts](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived). [How we counted](docs/WHO-NEEDS-THIS.md#and-on-stellar).
<!-- END:evidence-census-one -->

**Who would pay for it: the wallet's maker, not the person who is robbed.** That is a guess from what others did, and nobody has agreed to pay us. Discovery Bank gives its panic code to customers who keep [R5,000 or more](docs/WHO-NEEDS-THIS.md#a-bank-already-gives-this-to-its-customers) with the bank. We read that as a reason to keep money there. A wallet that wanted to sell its duress PIN to subscribers [took that off its list](docs/WHO-NEEDS-THIS.md#people-who-use-wallets-ask-for-it). So the library is free, and the makers of wallets for savings and for money from abroad are the first we want to win. It costs them one call in their app and [an alert service](push/README.md#limits) of their own. Ours, for 200 vaults and 60 other wallets, runs on Cloudflare's free plan. The next plan starts at [$5 a month](https://developers.cloudflare.com/workers/platform/pricing/). How many wallets that carries we have not measured.

[All sources, and what we do not know](docs/WHO-NEEDS-THIS.md).

## Put it in your own wallet

`npm install rob-this-vault`. The alarm is one change between making a payment and signing it:

```ts
// After the alarm PIN: the same payment, with another number in it.
const hidden = hideAlarm(entry.toXdr(), alarmKey, networkPassphrase, expiration, place);
```

**A wallet made with either of Stellar's own kits can do that today, with the kit as it is:** the [Smart Account Kit](examples/smart-account-kit) or [Passkey Kit](examples/passkey-kit). Each example makes a wallet on testnet and pays with a robber watching, in one to two minutes. For the first kit we also wrote [an option that makes it shorter](examples/smart-account-kit#the-option-that-the-kit-lacks), as a patch: `kit.transfer(token, recipient, 10, { nonce })`. The kit's own tests pass with it, and on 31 December 2026 [we asked the kit's makers to take it](https://github.com/stellar/smart-account-kit/issues/54).

**An ordinary account needs only Stellar's own SDK:** [the example](examples/ordinary-account) takes 20 seconds. Its money leaves at once, but help is called. [Our patch for Varial](examples/varial) shows it in a whole wallet, with the page where you set the alarm password.

**You do not have to build the helper's side.** Your wallet shows its owner one link to give away: `https://rob-this-vault.pages.dev/#watch/<address>/<alarm key>`. [That page](docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet) shows every call for help, on a map if the phone knew the place, and sends an alert when it is closed. On testnet the alert came within 11 seconds of the payment, four times of four. Our service is a small one, for 60 such wallets. Yours runs [the same code](push/README.md#wallets-that-are-not-our-vaults) for as many as it has.

<!-- BEGIN:evidence-wallets -->
An alarm only saves money that waits. If a smart wallet sends everything at once, its owner adds a limit, a wait and a freeze with one signature, and the money stays where it is. We call that [the latch](docs/LATCH.md). We tried it on copies of 130 real wallets from Stellar mainnet that one key can empty: 127 held, and the other 3 cannot carry it. It has [run on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) too, on a wallet with the unchanged program of Stellar's Smart Account Kit.
<!-- END:evidence-wallets -->

<!-- BEGIN:evidence-costs -->
**What it costs.** The alarm costs nothing: the number is in the payment anyway. The rest are the network's fees, as we saw them [on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) on 31 December 2026: 1.6 XLM to make a vault, once (about 17 cents that day), 0.02 to 0.064 XLM for a payment (less than a cent), and 0.21 XLM to put the latch on a wallet. The wallet's maker can pay them for its users, as [a free service](docs/DEPLOYMENT.md#a-hidden-alarm-on-the-main-network) did for us.
<!-- END:evidence-costs -->

## For the judges

| Your question | Where to look | Time |
|---|---|---|
| **Working product.** Does it build, run and do what this page says? | [Rob our vault on Stellar's main network](https://rob-this-vault.pages.dev/#rob): press "Take the money". Your browser signs with the stolen phone's key, and the network refuses | 5 seconds |
| | [Pay with a robber watching](https://rob-this-vault.pages.dev/#forced): press "Pick two for me", make the vault (about 25 seconds), send the $85 with each PIN, and look at your sister's phone | 2 minutes |
| | [Check it yourself](https://rob-this-vault.pages.dev/#proof): your browser looks up our recorded transactions, vaults and wallets, on testnet and on the main network. In a terminal: `./demo.sh verify` | half a minute |
| **Innovation.** Is it new for Stellar? | [Two real payments, one of them calls for help. Which?](https://rob-this-vault.pages.dev/#spot) Then [how it is hidden, and what comes closest](docs/HIDDEN-ALARM.md) | 20 seconds, then 3 minutes |
| **Market fit.** Who is it for, and would they use it? | [Who needs this](docs/WHO-NEEDS-THIS.md): people who tried it, users of 16 wallets who asked, a bank that has it, every smart wallet on Stellar counted, and what we do not know | 2 minutes |
| **Code quality.** Would another developer trust it and build on it? | [How it is tested](docs/TESTING.md), [how to check each claim](AGENTS.md#verify-each-claim), and the alarm [in a wallet of your own](#put-it-in-your-own-wallet) | 2 to 15 minutes |
| With more time | [Play the whole robbery](https://rob-this-vault.pages.dev/#rob) with a vault of your own: steal as the thief, freeze as the victim, take it back | 5 minutes |

## How to run it

```sh
npx rob-this-vault   # no clone: shows which of two payments calls for help, robs our vault on the main network, then a wallet on testnet, before and after it is protected
./demo.sh            # the page on your own computer: http://localhost:8788
./demo.sh verify     # checks our evidence against the public ledger
```

Needs Node 22.12 or newer and an internet connection, on Linux or macOS. No accounts, no environment variables, no secrets, no XLM of your own. [All commands](AGENTS.md#commands).

## How it is tested

[![ci](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml) [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml)

| | How | Result |
|---|---|---|
| The five contracts | 172 tests, which reach 98% of the lines | We put 540 mistakes in on purpose. The tests notice 538, and the other two change nothing |
| The money rules of [the latch](docs/LATCH.md) | 7 proofs with Kani, for every possible input | One of them: no 24 hours ever add up to more than the limit |
| App, library and alert service | 442 tests. The pages are played in Chrome, Firefox and Safari's engine | They hold with refusals and lost connections too |
| [A physical phone](docs/DEPLOYMENT.md#the-alarm-pin-on-a-physical-phone) | A vault with a real fingerprint, then both PINs. Then eight alarms with the page closed | The same screen in every pixel. Each alarm arrived, 6 to 17 seconds after the payment |
| All of it, on testnet | A script robbed 100 vaults, in a different order each time | Every thief got one $10 payment, which is under the limit. The other $90 stayed in every vault |
| [On Stellar's main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) | The vault, and a wallet of another make with the latch, each robbed there with a coin that is worth next to nothing | The robber got 0.01 of 0.1 KALE, which is under the limit. Everybody has the key of a second vault, and can try |
| Every morning | GitHub robs a new vault, and types an alarm PIN in another | The second badge |

```sh
npm ci && npm test      # the 442 tests of the app, the library and the alert service: about 4 minutes
./demo.sh contracts     # the 172 tests of the contracts, in Docker: 10 minutes or more the first time
./demo.sh prove         # the 7 proofs, in Docker: about 8 minutes the first time
```

[The details, and how to repeat each](docs/TESTING.md). All of it is by us. Nobody else has reviewed the contracts. The contracts are in [`contracts/`](contracts), the library and the command in [`sdk/`](sdk), the page in [`web/`](web), and the alert service in [`push/`](push).

## Honest limits

- The vault and the latch are unaudited. On the main network we have robbed one vault and one wallet, and left another vault there for everybody, all with a coin that is worth next to nothing. The page, the physical phone and the 100 robberies are on testnet.
- It is new. No wallet uses it yet.
- Nobody has measured whether alarm PINs make robberies safer. That is why this one changes nothing that a robber can see, and refuses nothing.
- Somebody has to act on a hidden alarm: your sister, our small alert service, or any computer that runs `npx rob-this-vault watch`. If all of them fail for the whole wait, the money leaves. If nobody watches from the start, the alarm PIN freezes the vault at once, and everyone can look that up.
- The thief can take the $15, every day, until the vault is frozen.

[All limits we know of](docs/THREAT-MODEL.md#honest-limits), and what each key alone can do.

## Contracts

On testnet:

<!-- BEGIN:evidence-contracts -->
| Contract | Id or wasm hash | Put there in |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | [6f82c755](https://stellar.expert/explorer/testnet/tx/6f82c7552c87ab5495422dc32ee3bb239081757237aa6be686144d2887c2844a) |
| passkey verifier | [`CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW`](https://stellar.expert/explorer/testnet/contract/CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW) | [b1d723f3](https://stellar.expert/explorer/testnet/tx/b1d723f34ef249048b061da724a66011f8f4af927e69aede41a0ef03fe0d138e) |
| software key verifier (P-256 and ML-DSA-65) | [`CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4`](https://stellar.expert/explorer/testnet/contract/CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4) | [2512b62b](https://stellar.expert/explorer/testnet/tx/2512b62b9b14170a47212c2127a310f9ded81f529b0e1e2d81c97d9f3ee7b862) |
| test dollar (USDC) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | not ours: Circle's, for tests |
| the latch | [`CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH`](https://stellar.expert/explorer/testnet/contract/CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH)<br>`9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` | [07b305a3](https://stellar.expert/explorer/testnet/tx/07b305a3840c24d1dd01f5223560bc9d8059919783b0c6ec9de729eb109871c0) |
| vault: demo | [`CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5`](https://stellar.expert/explorer/testnet/contract/CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5) | [7859a5d9](https://stellar.expert/explorer/testnet/tx/7859a5d9517595b100ca5cc4bc7093dfbcdfa92c56ff33df38dd8fae8bb1a6f6) |
| vault: production | [`CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY`](https://stellar.expert/explorer/testnet/contract/CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY) | [e0ecae67](https://stellar.expert/explorer/testnet/tx/e0ecae67589428c079fc2be08c0a7db49521aea6c58aa5851139a67e2928886c) |
<!-- END:evidence-contracts -->

<!-- BEGIN:evidence-mainnet-contracts -->
On the main network, with the same hashes:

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

[Every recorded step, with its transaction](docs/DEPLOYMENT.md). These tables are filled from `testnet-deployment.json` by a script; nothing in them is typed by hand.

## More

[The alarm PIN](docs/ALARM-PIN.md) · [The method](docs/HIDDEN-ALARM.md) · [After a phone is stolen](docs/STOLEN-PHONE.md) · [The latch, for a wallet you already have](docs/LATCH.md) · [How it fits together, and why the backup keys withstand a quantum computer](docs/ARCHITECTURE.md) · [Compared with other work](docs/COMPARISON.md) · [Specification](docs/SPEC.md) · [Threat model](docs/THREAT-MODEL.md) · [What was built when, and with which AI](docs/PROVENANCE.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
