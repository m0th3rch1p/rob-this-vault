# Who needs this

People who keep savings on a phone, where a phone is snatched while it is unlocked, or its owner is made to pay. These are the sources we found, what each of them says, and what it does not say. None of the companies and authors quoted here knows us or has tried this project.

## People who tried it

<!-- BEGIN:evidence-people -->
**Six people outside this project have tried it so far.** Asked which of two payments calls for help, four of them picked the right one. Guessing gets half, and so few answers say nothing about it. Four would want an alarm PIN in their own money app, two maybe. One wrote: "Yes, I would want it on my mobile money app because I can get myself out of some tricky situations involving robbers" (Marl). Another: "I'm not sure I would feel safe lying to thieves holding me captive or during a kidnapping... Cool feature though, it would be better if I wasn't simultaneously fearing for my safety." (Grace).
<!-- END:evidence-people -->

We asked them ourselves, so this is no survey. The two payments come from [the 180 that we recorded](../testnet-demands.json). [The count as it is now](https://two-payments.pages.dev/api/tally), [all words that we may publish](../people-answers.json), and [the test itself](../people).

## A bank already gives this to its customers

Since March 2025 [Discovery Bank](https://www.discovery.co.za/bank/blog-security-code-and-panic-code-keep-you-safer) in South Africa has a *panic code* for "when you're being forced to access your banking app against your will":

> If you enter your Panic Code instead of your Security Code, your app behaves as normal. Nothing looks different. But behind the scenes, Discovery Bank's fraud team is immediately alerted and your live location is securely shared with them.

The bank's chief executive [said at the launch](https://techcentral.co.za/discovery-bank-panic-code-app-kidnappings/261422/) that "transactions will continue to be processed as normal". A consumer journalist [reported in June 2025](https://www.ewn.co.za/discovery-bank-launches-panic-code-security-feature-but-be-aware-that-misuse-could-cost-you) that "happily it has apparently helped quite a few Discovery clients". No numbers are published, and it is open to customers who have R5,000 or more with the bank.

**A wallet cannot copy that.** The bank's alarm travels between its app and its own server, where no robber can look. A wallet has no bank behind it, and everything it does stands on a public ledger. If the alarm is a message, somebody can block it. If it is a freeze, everybody can see it at once. That is why [ours is hidden inside the payment](HIDDEN-ALARM.md).

## The police asked for the place

In São Paulo people are taken away and made to pay with Pix, Brazil's instant payments. On 22 November 2023 a public prosecutor, Marcelo Barone, [told an inquiry of the state's parliament](https://www.al.sp.gov.br/spl/2023/12/Transcricao/1000539155_1000679233_Transcricao.pdf) what the head of the civil police had answered when he asked what they needed (our translation):

> "We need the location at the moment the person uses Pix. With that location the police, alerted by somebody, can go there and get the kidnapper and the person who is held."

> "Location solves 90 percent, because we will be able to catch the criminal right then."

The central bank's answer, as he told it, was that nobody can be made to give their location, "because that will hurt their privacy". Here the phone's place is written into a payment only after the alarm PIN, encrypted, and only the helpers that the owner chose can read it.

<details><summary>In Portuguese, as in the transcript</summary>

"Nós precisamos da geolocalização na hora que a pessoa usa o pix. Essa geolocalização vai fazer com que a polícia, avisada por alguém, vá até lá e consiga pegar o sequestrador e a pessoa que está sendo mantida em cativeiro." · "Barone, a geolocalização resolve 90%, porque a gente vai poder pegar o criminoso na hora." · "Não, a gente não pode obrigar a pessoa a dar a geolocalização, porque isso vai ferir a privacidade dela."
</details>

## People who use wallets ask for it

We searched the public issue lists on GitHub for people who want a second PIN, a hidden wallet or money that waits, because somebody may force them. We found such requests to 16 wallets, from 2019 to 2026:

| Wallet | Asked | In their words |
|---|---|---|
| [Phoenix](https://github.com/ACINQ/phoenix/issues/607) | August 2024, open | "we are seeing more physical attacks. Specially with phones, as bad guys force the person to enter pin on the street to unlock wallets" |
| [Beam](https://github.com/BeamMW/beam-ui/issues/1150) | December 2024, open | "turn on mic and somehow page the police with a silent text message or phone call?" |
| [Blockstream's app](https://github.com/Blockstream/green_android/issues/48) | May 2019, open | "if someone is under duress, 2FA won't be enough". They want a daily limit, and a delay before savings unlock. In August 2026 the app still had neither, says the answer there |
| [Cake Wallet](https://github.com/cake-tech/cake_wallet/issues/3005) | March 2026, open | "An attacker who suspects you are lying may become more aggressive, not less", about a duress PIN that wipes the wallet |
| [Keystone](https://github.com/KeystoneHQ/keystone3-firmware/issues/2088) | March 2026, open | "duress PIN must be indistinguishable from an ordinary PIN" |
| [Unstoppable](https://github.com/horizontalsystems/unstoppable-wallet-android/issues/5526) | November 2022, built since | "Useful if someone is threatened or under attack" |

The other ten: [Jade](https://github.com/Blockstream/Jade/issues/49), [Bull Bitcoin](https://github.com/SatoshiPortal/bullbitcoin-mobile/issues/1820), [Monero's own wallet](https://github.com/monero-project/monero-gui/issues/4378), [BitBox](https://github.com/BitBoxSwiss/bitbox02-firmware/issues/1744), [Passport](https://github.com/Foundation-Devices/passport2/issues/512), [Stack Wallet](https://github.com/cypherstack/stack_wallet/issues/688), [Sparrow](https://github.com/sparrowwallet/sparrow/issues/122), [Electrum](https://github.com/spesmilo/electrum/issues/6108), [Trezor](https://github.com/trezor/trezor-firmware/issues/2055) and [Bread](https://github.com/breadwallet/breadwallet-ios/issues/100). We found none in a wallet for Stellar.

Where it was built, the second PIN opens another wallet or wipes this one. That does not tell anybody that you need help. Three more signs that wallets take it seriously:

- **Somebody from the trade built an alarm.** [Wallert](https://github.com/rmdls2b/wallert) (since February 2026) watches one wallet and writes to your contacts as soon as anything leaves it. Its maker was Head of Product at Ledger before, says its README. It is [the closest thing to our alarm](HIDDEN-ALARM.md#where-the-idea-comes-from) that we found.
- **Wallets are rated for it.** [Walletbeat](https://github.com/walletbeat/walletbeat/issues/389) has had a mark for "duress resistance" since December 2025.
- **One wallet meant to earn money with it.** Unstoppable put its duress mode on the list for [paying subscribers](https://github.com/horizontalsystems/unstoppable-wallet-android/issues/7795) in December 2024, and [took it off](https://github.com/horizontalsystems/unstoppable-wallet-android/issues/9551) in August 2026.

## People ask their money app for it

In February 2026 a tweet that wanted an alarm PIN in M-Pesa, with a "silent alarm with your location", [went viral in Kenya](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/). People also raised [seven doubts, and we built against them](ALARM-PIN.md#good-questions). In Nairobi people are mugged for their smartphones every 10 minutes, according to Kenya's Directorate of Criminal Investigations ([Institute for Security Studies, May 2024](https://issafrica.org/enactafrica/enact-observer/cellphones-for-a-steal-kenyans-robbed-to-supply-east-africa)).

## Wallets are told to hold money back

CertiK verified [52 violent attacks on people who hold crypto in the first half of 2026](https://www.certik.com/blog/intel3d-wrench-h1-2026), a third more than a year before. It asks wallet makers to "support delayed withdrawals, emergency freezes, spending caps", and families to "establish emergency code words". It does not name an alarm PIN.

## A limit alone can make you a hostage

"They will sometimes hold the victim longer to avoid exceeding the daily limit and try the transactions the next day", says [a 2025 paper on express kidnappings](https://www.acigjournal.com/The-Role-of-Cybersecurity-in-Addressing-Express-Kidnappings-Challenges-and-Innovative,210222,0,2.html). In South Africa people are held "over a number of hours or even a day or two", says the [Institute for Security Studies](https://www.timeslive.co.za/news/south-africa/2026-03-23-hijackers-force-banking-app-transfers-in-rising-crime-trend/). So a wallet that makes money wait should also call for help, and say where from.

People do switch such limits on. The Brazilian bank Nubank has had a "street mode" since 2022: the customer names the Wi-Fi networks to trust, and sets the most that can be paid anywhere else. In February 2026 it was ["já ativada por mais de 5 milhões de clientes"](https://nu.com/pt/sala-de-imprensa/consumidores/carnaval-seguro-pioneiro-modo-rua-do-nubank-ja-protege-mais-de-5-milhoes-de-clientes), already activated by more than 5 million customers. There a bank enforces the cap. Here a contract does, whatever the phone says.

## And on Stellar

<!-- BEGIN:evidence-census -->
**One key is enough to empty almost every smart wallet on Stellar.** On 30 December 2026 the main network had 182,843 contracts, and 17,280 of them were smart wallets: contracts that decide themselves whose signature they accept. We could read the rules of 15,535. **In 15,512 of those, one key can send everything at once, with no limit and no wait. 23 ask for a second one.**

| The program | Smart wallets | Awake | USDC in them | We could read | One key is enough | More are needed |
|---|---|---|---|---|---|---|
| Made with OpenZeppelin's library | 6,174 | 4,462 | 3,929 | 6,159 | 6,136 | 23 |
| Passkey Kit | 6,423 | 263 | 685 | 6,005 | 6,005 | 0 |
| Crossmint | 2,114 | 1,213 | 9,438 | 2,114 | 2,114 | 0 |
| Meridian Pay | 1,257 | 0 | 0 | 1,257 | 1,257 | 0 |
| Others, whose source we do not have | 1,312 | 612 | 333 | 0 | 0 | 0 |

What these numbers do not say:

- That is how wallets work today, and no fault of these programs. The first three can ask for more, with a second signer, a limit or a policy. Hardly anybody uses it.
- 10,730 of the wallets are asleep: nobody has paid for their storage lately, so the network has moved them into its archive, with what they hold. Of the 6,550 that are awake we could read 5,915, and 19 of those ask for more than one key.
- They hold little so far: together 14,387 USDC and 20,039 XLM. 7,125 hold some token.
- We counted contracts, not people. Some belong to the same owner or service: one key opens 861 of them. In all there are 15,747 different keys. A few of the others may be no wallets at all.

`npx tsx scripts/census.ts` counts again, and [GitHub's computer counted these](https://github.com/m0th3rch1p/rob-this-vault/actions/runs/52745754041). It reads the complete state of the network, 5 GB, from the archive that new nodes start from (this was ledger 66268095). The name of each file is its hash, and all of them together give the hash in the ledger's header, so nobody on the way can add a wallet or leave one out. It prints totals and no addresses, because a list of weakly protected wallets helps nobody but a thief.
<!-- END:evidence-census -->

## Where we would start

**With people who keep dollars in an app for money from abroad.** MoneyGram's app gives people in Colombia and El Salvador a dollar balance on Stellar ([The Paypers, April 2026](https://thepaypers.com/crypto-web3-and-cbdc/news/moneygram-stellar-extend-partnership-to-scale-stablecoin-utility-in-latam)). Its wallets are made by Crossmint ([Crossmint](https://crossmint.com/case-study/powering-moneygrams-stablecoin-app)), and it is meant for people who ["hold their savings in a dollar-backed stablecoin"](https://thefintechtimes.com/moneygram-partners-with-crossmint-to-launch-stablecoin-powered-cross-border-payments/). Three things meet there:

- **The robbery exists, and has a name.** In the *paseo millonario* somebody gets into a taxi, is held for hours, driven around the city and made to empty their accounts. In Bogotá 40 cases were reported in 2025, after 8 the year before. "No todas las víctimas denuncian", not all victims report it, says the same article ([Vanguardia, March 2026](https://www.vanguardia.com/colombia/2026/03/01/victimas-retenidas-y-cuentas-vaciadas-el-paseo-millonario-vuelve-a-atemorizar-a-los-colombianos/)).
- **Dollars are there, but few so far.** In our count above, Crossmint's 2,114 wallets are 12 of 100 smart wallets, and hold 66 of 100 USDC in them. That is 9,438 USDC in all, less than five for each wallet.
- **One company can switch it on.** The alarm works in [the three programs that nine of ten of its wallets run](DEPLOYMENT.md#the-alarm-in-other-wallets), as they are. What is missing is one call in the app, a second PIN, and [the alert service](../push/README.md#wallets-that-are-not-our-vaults). The wait and the freeze would need a change of the wallet: [the latch](LATCH.md) fits OpenZeppelin's programs only.

We have not talked to either company, and none of them knows us. We cannot see which of Crossmint's wallets belong to MoneyGram's customers, and 40 reports in a year are few for a city of that size.

**And a person can start alone, today.** On [our page](https://rob-this-vault.blackcat.co.ke/#send) they pay from [the wallet they already have](../examples/varial#as-it-is), in a browser or in its app on their phone, with real money if they want, and one of two PINs calls for help. No company has to agree. It does not hold the money back. [Savings that wait](https://rob-this-vault.blackcat.co.ke/#own) do, and the same wallet opens them, but they are on testnet, because nobody has audited the contract.

## Whom we would ask next

So far we have written to one maker, on 31 December 2026: [the Smart Account Kit](https://github.com/stellar/smart-account-kit/issues/54). Those in this table do not know about us.

| Who | Why they | What they would have to do | What is ready |
|---|---|---|---|
| **Stellar Wallets Kit** (Creit Tech) | One library through which many apps ask wallets to sign, so one addition reaches them all | Name the add-on in their documentation, or take it over. They have taken [wallet modules](https://github.com/Creit-Tech/Stellar-Wallets-Kit/pull/125) from others | [The add-on](../examples/wallets-kit), tried with three of its wallets |
| **Varial** (Stellar Development Foundation) | The alarm would also work for payments made in the wallet itself | Review a patch | [The patch](../examples/varial#with-the-patch). The wallet's own tests pass with it |
| **MoneyGram's app** and **Crossmint**, who makes its wallets | Dollar savings in cities where people are held and made to pay, as above | One call in the app, and a second PIN | [The alarm in the three programs](DEPLOYMENT.md#the-alarm-in-other-wallets) that nine of ten of its wallets run |
| **Wallets that join Onafriq** | It is [taking on wallet providers](https://techmoran.com/2026/12/16/onafriq-stellar-partner-to-bring-usdc-cash-outs-to-african-mobile-money-and-bank-accounts/) who let people turn USDC on Stellar into mobile money, and expects the first payments in early 2027. Then dollars on a phone become cash in minutes, also for a robber | Build the alarm in before that starts | [The library](../sdk), and examples for three kinds of wallet |
| **Rescue.co** and **AURA** in Kenya | Somebody has to come. Bolt's app there [already sends a rider's exact place](https://techtrendske.co.ke/2026/12/10/bolt-links-emergency-assist-to-rescue-co-as-kenyas-road-deaths-rise/) to Rescue.co's dispatch centre, and from there to emergency services or private security. AURA [connects people with security and medical responders](https://www.standardmedia.co.ke/health/tech-innovation/article/2001558173/tech-driven-emergency-response-gains-ground-as-platform-targets-gaps-in-public-system) near them, and works with Uber and Glovo | Take a call for help from a money app | [The alert service](../push) hears a call within about 20 seconds, and wakes the sister's phone. Only her page knows the place. A dispatcher would need the same key as she has |

## What is missing in the wallets that exist

Two things, and both can be added:

- **The call for help.** [We tried it in the twelve programs that most of these wallets run](DEPLOYMENT.md#the-alarm-in-other-wallets), and it works in all of them as they are. It works in [ordinary accounts](HIDDEN-ALARM.md#in-an-ordinary-account) too, which have no contract, and that is most of Stellar: it counts [10.7 million active accounts](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived). [The helper's page and the alerts](HIDDEN-ALARM.md#the-helpers-side-for-any-wallet) are ready for all of them.
- **Money that waits.** One signature puts a daily limit, a wait and a freeze on a wallet made with OpenZeppelin's library: [the latch](LATCH.md).

## What we do not know

- Whether alarm PINs keep people safer. We found no study that shows it. A [2010 report by the staff of the US FTC](https://www.ftc.gov/node/47107) on emergency PINs for cash machines found that none had been put to use, and warned that they may even increase the danger. That is why the phone and the payment look the same with either PIN, and the alarm PIN refuses nothing that the usual one allows. What a robber can see is the freeze. It comes hours later if somebody watches the vault, and at once if nobody does.
- Whether wallet makers will add it. None has so far. It does not wait for them: [our pages work with a wallet as it is](../examples/varial#as-it-is), and [one of them](https://rob-this-vault.blackcat.co.ke/#send) with real money. [We have paid there ourselves](../examples/varial#with-real-money), four times, and nobody else has yet, as far as we know. A wallet made with [either](../examples/smart-account-kit) [of](../examples/passkey-kit) Stellar's own kits can do it today, with the kit as it is, and [an ordinary account](../examples/ordinary-account) needs no kit. For [Stellar's own browser wallet](../examples/varial#with-the-patch) we also wrote an alarm password, as a patch that its makers have not seen yet. An [option that makes it shorter](../examples/smart-account-kit#the-option-that-the-kit-lacks) is written and tested, but it is not part of a kit.
- Who would pay for it. We think the wallet's maker, as a reason to keep savings in that wallet. We have asked nobody for money, and the one wallet we know of that wanted to charge its users for a duress mode gave that up. The library is free.
- How many people would use it in a wallet. The bank publishes no numbers. The requests to wallets show that people ask, not how many.
