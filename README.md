# Rob This Vault

**A duress PIN and physical-coercion defense stack for Stellar wallets.**

<a href="https://youtu.be/6GvAOEoDWms"><img src="docs/images/robbed.webp" width="760" alt="Under duress, the owner enters a secondary PIN. The phone shows a normal queued transfer, while an encrypted distress signal inside the transaction alerts an emergency contact and shows the location, and the contact freezes the vault before funds leave."></a>

<sub>Demo video ([watch on YouTube](https://youtu.be/6GvAOEoDWms)). All screens capture the live app transacting on Stellar testnet and mainnet (coordinates shown are example Nairobi locations).</sub>

Someone forces you to unlock your phone and empty your wallet. You enter your secondary duress PIN instead of your normal PIN. The transaction signs and broadcasts normally, and once a contact is set up, neither your screen nor the public Stellar ledger shows which PIN you typed. Embedded inside the transaction's 64-bit nonce (or `M...` muxed source ID on classic accounts) is an encrypted distress alert carrying your GPS coordinates, if you allowed that. Within seconds, your emergency contact's phone lights up red and plots your location.

**What works where today:** on Stellar mainnet, with the wallet and account you already have, the alert goes out, but the money leaves too. Holding the money back takes our vault, where your contact can freeze a large transfer before it leaves. The vault runs on testnet, and on mainnet only with low-value tokens until it is audited.

| | **Covert duress alert** | **Bypass detection ("Used without a PIN")** | **Timelocked vault & policy latch** |
|---|---|---|---|
| **Mechanism** | Duress PIN encrypts a 25-bit authenticator + 39-bit location payload into the transaction; Web Push wakes the contact's phone even when the page is closed | If an attacker bypasses our PIN screen and transfers directly inside the wallet app (or imports your seed phrase), the missing muxed tag triggers a `"Used without a PIN"` warning (after 7–8 seconds, measured on testnet) | Transfers above the $15 daily instant cap enter a 24-hour on-chain timelock queue; an offline panic key or pre-signed freeze cancels them before maturity |
| **Network status** | **Live on Stellar mainnet** via [`/#send`](https://rob-this-vault.blackcat.co.ke/#send) signing with unmodified [Varial](https://varialwallet.com/) (formerly Freighter) on Android or desktop | **Live on Stellar mainnet** for any watched classic `G...` account | **Testnet** (plus live mainnet deployments funded with low-value KALE tokens until audited) |
| **Holds funds back?** | No — alerts your contact immediately while normal settlement completes | No — flags out-of-band wallet activity so your contact checks on you (payments you make yourself outside our page are flagged too) | Yes — caps attacker extraction at $15/day, as long as somebody freezes the vault within the 24 hours |
| **Interactive demo (no wallet needed)** | **[Forced payment (`/#forced`)](https://rob-this-vault.blackcat.co.ke/#forced)** · 2 min | **[Bypass detection (`/#send`)](https://rob-this-vault.blackcat.co.ke/#send)** · 1 min | **[Rob our vault (`/#rob`)](https://rob-this-vault.blackcat.co.ke/#rob)** · 5 sec |

## What is new

- **A covert channel inside the Stellar transaction, with no extra traffic.** Every Soroban authorization already carries a 64-bit random `nonce` (and classic Stellar payments support a 64-bit `M...` muxed source ID). Under the duress PIN, we pack 39 bits of compressed coordinates and a 25-bit keyed tag encrypted under the transaction's own invocation hash so all 64 bits remain indistinguishable from uniform randomness. There is no secondary HTTP beacon for a mugger or network filter to spot or block. [Prior-art survey](docs/HIDDEN-ALARM.md#where-the-idea-comes-from).
- **No difference we could find on-chain.** Across 180 live testnet transfers (normal vs. duress PIN in randomized order), a 780-feature classifier inspecting raw XDR bytes, fees, timing, and ledger metadata scored 109/180. That is within chance: with the PIN labels shuffled, the same classifier scores 56–115, and reaches 109 or more in 34 of 200 shuffles. With the contact's 32-byte key, detection was 180/180. [Classifier results](#can-the-robber-tell).
- **Zero contract changes for existing wallets.** Because smart-account contracts never inspect the value of `SorobanAuthorizationEntry.credentials.address.nonce`, the covert alert works client-side across [all 12 most-deployed smart-wallet WASM builds on Stellar mainnet](docs/DEPLOYMENT.md#the-alarm-in-other-wallets) (87% of deployed Stellar smart wallets, most of them currently archived) without recompiling a single contract.

**Why existing defenses fail under physical coercion**

| Approach | Failure mode during an in-person robbery |
|---|---|
| Daily spending limit alone | Protects the balance, but notifies nobody — kidnappers sometimes [hold victims longer to get past it](#what-if-they-do-not-let-you-go) |
| Decoy / plausible-deniability wallet | Requires maintaining believable transaction history, and any concurrent freeze on the primary vault is [immediately visible on the public ledger](docs/COMPARISON.md#when-somebody-forces-you) |
| Out-of-band SOS text or panic app | Attacker is watching the screen and often disables mobile data or confiscates the device immediately after payment |
| Bank duress PIN (e.g., Discovery Bank) | Relies on a centralized bank backend to intercept the login silently; self-custody wallets settle on a public ledger with no bank in the middle |

## For the judges: five steps, four minutes

Runs directly in your browser — no wallet extension, account, or install required.

| Flow | Time | What to verify |
|---|---|---|
| 1. **[Forced transfer (`/#forced`)](https://rob-this-vault.blackcat.co.ke/#forced)** — click *"Pick two for me"*, create the passkey vault, and send $85 with the normal PIN. Press *"Open her page"* (the contact), then send $85 with the duress PIN | 2 min | Victim UI is pixel-identical under both PINs. The contact view turns red on the duress PIN; click *"Freeze the vault"* to cancel the $85 drain on-chain. If her page was never opened, the duress PIN freezes the vault at once instead |
| 2. **[Direct-wallet bypass (`/#send`)](https://rob-this-vault.blackcat.co.ke/#send)** — set two PINs with *"Use a practice wallet"*, open the contact tab, then click *"Pay without a PIN"* | 1 min | Within seconds, the contact view flags `"Used without a PIN"` |
| 3. **[Mainnet challenge vault (`/#rob`)](https://rob-this-vault.blackcat.co.ke/#rob)** — try to drain it with a publicly compromised phone key | 5 sec | The mainnet contract refuses every transfer, unfreeze, and guardian-swap attempt. Attempts are simulated against the live ledger, so they cost nothing. The vault is already frozen, as it would be after an alarm |
| 4. **[Distinguishability challenge (`/#spot`)](https://rob-this-vault.blackcat.co.ke/#spot)** — inspect two real ledger transactions where one carries a distress signal | 20 sec | Raw XDR fields look identical until decrypted with the contact's key |
| 5. **[In-browser ledger audit (`/#proof`)](https://rob-this-vault.blackcat.co.ke/#proof)** | 30 sec | Your browser independently queries Horizon and Soroban RPC across 67 recorded mainnet and testnet assertions |

*Rubric map — Innovation:* [cryptographic specification & test vectors](docs/HIDDEN-ALARM.md) · [ecosystem comparison](docs/COMPARISON.md). *Market fit:* [empirical demand & Stellar wallet census](docs/WHO-NEEDS-THIS.md). *Code quality:* [verification & formal proofs](#how-it-is-tested) · [claim-by-claim reproduction guide](AGENTS.md#verify-each-claim).

## What is real, and what is not

| Scope | Current status |
|---|---|
| **Live mainnet value transfers** | 6 real mainnet transfers (3 normal PIN, 3 duress PIN) totaling 1.2 XLM and 0.04 Circle USDC between two self-owned accounts, signed in unmodified Varial (2 on Android via WalletConnect, 4 in desktop browser). An [earlier 2.1 XLM transfer](https://stellar.expert/explorer/public/tx/ff354c63543b4cbba1994bcf983c97db9416352f69ffe0658d1669556922babe), which opened the second account and was sent without our page, is the one that `./demo.sh verify` finds as `"Used without a PIN"`; the live warning after 7 to 8 seconds was measured on testnet |
| **Third-party wallet & dApp adoption** | Published as [`rob-this-vault` on npm](https://www.npmjs.com/package/rob-this-vault). No external wallet ships it natively yet; our [Stellar Wallets Kit wrapper](examples/wallets-kit) is verified on testnet against unmodified Varial, xBull, and Albedo extensions |
| **External user testing** | 18 people outside this project took our online test: they compared two recorded testnet payments and said whether they would want a duress PIN ([what they answered](#who-it-is-for-and-why-they-would-use-it)). They did not pay with their own wallet or money |
| **Independent security audit** | **Unaudited** — contracts, SDK, and web client have not undergone an external third-party security audit |

## Use it today

**[Send covert-capable mainnet payments (`/#send`)](https://rob-this-vault.blackcat.co.ke/#send)** with an existing classic Stellar account in unmodified Varial (Android app via WalletConnect or desktop browser extension):

1. Configure your normal PIN and duress PIN once; share the generated watch link (`/#watch/<address>/<key>`) with a trusted contact.
2. Initiate XLM or Circle USDC transfers from `/#send`: enter either PIN on our page, then confirm the standard transaction prompt in Varial.
3. Entering the duress PIN embeds an encrypted distress signal + optional GPS fix into the transaction's muxed source ID, triggering a Web Push alert on your contact's device even when the page is closed.

This flow deploys zero contracts and never takes custody of keys or funds; [`sdk/src/send.ts`](sdk/src/send.ts) constructs a single payment operation matching your exact recipient and amount. Because classic `G...` accounts lack Soroban timelock hooks, funds settle immediately under either PIN — what you gain today on mainnet is silent, zero-extra-packet emergency notification and live location sharing.

<!-- BEGIN:evidence-paid-one -->
**Verified on Stellar mainnet with real XLM and Circle USDC in unmodified Varial.** On 1 January 2027, we sent 0.5 XLM twice from the Play Store Varial Android app, 0.1 XLM twice from the Varial browser extension, and 0.02 USDC twice between two self-owned accounts. Normal PIN payments triggered no alert ([mobile](https://stellar.expert/explorer/public/tx/943d701e0afd4b952cc125703d070629b9011b95f54cb29972ba66655b49627d), [extension](https://stellar.expert/explorer/public/tx/c7718102278c00761d09925a667b716a105b3150fd870e9d88f05ba2c51cce08), [USDC](https://stellar.expert/explorer/public/tx/6b29d5ff7fdf221ddc0f01d82dc9c79d59bdce43cd7638a0300c72a57598eebf)); duress PIN payments **decoded live as distress alerts** ([mobile](https://stellar.expert/explorer/public/tx/f645fefd0e759d59716f7959aa2d3688da4bb1463bc6b5d71325fab0f06aace8), [extension](https://stellar.expert/explorer/public/tx/47c27010d23fb77beab62c83558a109acea9bbde50a5beec379254c02a22b1a0), [USDC](https://stellar.expert/explorer/public/tx/7c53580250a9a6c15979e7adb75fa32981e029bccd55387c956a6d50d8c9f1b7)) with identical wallet confirmation screens. [Full mainnet log](examples/varial#with-real-money).
<!-- END:evidence-paid-one -->

**What if an attacker forces you to send directly inside the wallet app?** Every transfer initiated through `/#send` (under either PIN) uses a 64-bit `M...` muxed source address, whereas transfers sent directly inside Varial use the bare `G...` source address. Within 7–8 seconds (measured on testnet), the contact watch page flags any un-muxed outgoing transaction as `"Used without a PIN"` so your contact knows to check in ([edge cases and limitations](docs/HIDDEN-ALARM.md#used-without-a-pin)).

**Audit any Stellar address's physical-coercion exposure:** [`/#check`](https://rob-this-vault.blackcat.co.ke/#check) (or `npx rob-this-vault check <G...|C...>`) inspects public ledger state to report exactly how much a single compromised device key can drain immediately.

## Who it is for, and why they would use it

**Built for stablecoin users in high-coercion urban corridors** — cities like Nairobi, Johannesburg, Bogotá, and São Paulo where unlocked-phone snatchings and forced on-the-spot transfers are routine threat models rather than edge cases.

**Production precedent in traditional banking.** South Africa's Discovery Bank ships a [Panic Code](https://www.discovery.co.za/bank/blog-security-code-and-panic-code-keep-you-safer) where the banking app *"behaves as normal"* under duress while the bank receives *"your live location"* — a feature that *"has apparently helped quite a few Discovery clients"* ([EWN, June 2025](https://www.ewn.co.za/discovery-bank-launches-panic-code-security-feature-but-be-aware-that-misuse-could-cost-you)).

**A wallet has no bank behind it, and every transaction sits on a public ledger.** Because anyone — including an attacker — can inspect on-chain state, a self-custody duress signal has to travel encrypted inside the normal payment authorization itself.

<!-- BEGIN:evidence-people-first -->
**18 people outside this project have taken our online test so far.** Nine would want a duress PIN in their own mobile money or wallet app, seven maybe, and two would not. Marl wrote: "Yes, I would want it on my mobile money app because I can get myself out of some tricky situations involving robbers". Another, Grace, was not sure about feeling safe while lying to thieves.
<!-- END:evidence-people-first -->

- **Documented user demand across 16 wallets.** Wallet users repeatedly request duress PINs — *"bad guys force the person to enter pin"*, wrote a [Phoenix Wallet user](https://github.com/ACINQ/phoenix/issues/607). We cataloged identical feature requests across [16 self-custody wallets](docs/WHO-NEEDS-THIS.md#people-who-use-wallets-ask-for-it) (none yet on Stellar), alongside a [viral February 2026 Kenyan proposal](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/) asking M-Pesa for a silent location-sharing duress PIN.
- **Law-enforcement demand for transaction-time coordinates.** During São Paulo's *sequestro-relâmpago* Pix kidnappings, the head of the Civil Police wanted *"the location at the moment the person uses Pix"* (our translation), as a prosecutor [told the São Paulo State Assembly](https://www.al.sp.gov.br/spl/2023/12/Transcricao/1000539155_1000679233_Transcricao.pdf) in 2023.

<!-- BEGIN:evidence-people-last -->

<!-- END:evidence-people-last -->

<!-- BEGIN:evidence-census-one -->
**On Stellar, one key is enough.** On 30 December 2026 we scanned all 17,280 smart wallets on Stellar mainnet and decoded the signer rules of 15,535. Only 23 enforce a second signer; in the other 15,512, a single key can drain everything immediately. Ecosystem usage is still early — most deployed instances are currently archived. [Census methodology and balances](docs/WHO-NEEDS-THIS.md#and-on-stellar).
<!-- END:evidence-census-one -->

**Initial integration target: LATAM & East African stablecoin remittance wallets** (such as [MoneyGram's Stellar-backed wallets in Colombia and El Salvador](https://thepaypers.com/crypto-web3-and-cbdc/news/moneygram-stellar-extend-partnership-to-scale-stablecoin-utility-in-latam)). Reported *paseo millonario* abduction-robberies in Bogotá jumped 5× from 8 in 2024 to 40 in 2025 ([Vanguardia](https://www.vanguardia.com/colombia/2026/03/01/victimas-retenidas-y-cuentas-vaciadas-el-paseo-millonario-vuelve-a-atemorizar-a-los-colombianos/)). Our testnet compatibility suite already verified that Crossmint's mainnet smart-wallet WASM (used in that corridor) carries our duress nonce unmodified; shipping requires one SDK call before signing plus a lightweight push-watcher endpoint. We have not contacted them yet. [Go-to-market analysis](docs/WHO-NEEDS-THIS.md#where-we-would-start).

## How the vault holds the money

**Instant spending is capped at $15/day; anything larger waits 24 hours** under *both* PINs so queuing never tips off an attacker. During that window, your emergency contact freezes the vault in one tap — or, if they miss the notification, our non-custodial push guard broadcasts a pre-signed freeze in the final hour before maturity. If no watcher was ever configured, the duress PIN falls back to an immediate on-chain freeze.

1. **Enforced in Soroban `__check_auth`.** The phone passkey alone can spend up to $15/day instantly; larger direct transfers are <!-- TX:Thief takes $85|rejected on-chain -->[rejected on-chain](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199)<!-- /TX --> (`#134`) and must be <!-- TX:Thief queues the $85|announced into a 24-hour timelock queue -->[announced into a 24-hour timelock queue](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e)<!-- /TX --> (shortened to 10 minutes in interactive demo vaults).
2. **Encrypted payload inside the 64-bit nonce.** Under the duress PIN, 25 bits authenticate the distress signal and 39 bits encode latitude, longitude, and accuracy radius, encrypted against the authorization's invocation digest so all 64 bits remain indistinguishable from random nonces (classic `G...` accounts carry the same 64-bit payload in [their `M...` muxed source ID](docs/HIDDEN-ALARM.md#in-an-ordinary-account)). Because the signal lives inside the payment XDR itself, nobody can strip the alert and still let the payment through. Your contact's page or our alert service must be online to see it. [Cryptographic construction & test vectors](docs/HIDDEN-ALARM.md).
3. **Contact alert & automated dead-man freeze.** Your contact sees the alert plotted on a map and <!-- TX:The sister freezes the vault in the pictures|freezes the vault -->[freezes the vault](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473)<!-- /TX -->. If they are unreachable, the [Cloudflare Worker guard](push) <!-- TX:The alert service freezes the vault|submits a pre-signed freeze -->[submits a pre-signed freeze](https://stellar.expert/explorer/testnet/tx/40e609557b91151656b6083c04cc33a5ecb15d7f89f129b31956e6da7cc94902)<!-- /TX --> one hour before expiry (it holds no key that can move money). With no watcher configured, the duress PIN <!-- TX:Alarm PIN: the vault is frozen right after|freezes immediately -->[freezes immediately](https://stellar.expert/explorer/testnet/tx/38f486f598578b9b5cbbda31b69e37a7cc0f13b09ed42d2440b2d67ea22f97c2)<!-- /TX -->. Freezing purges all queued transfers.
4. **Post-quantum recovery without thief veto.** A dedicated recovery key or 2-of-3 guardians (verified on testnet via Protocol 30 `ml_dsa_65_verify`) <!-- TX:The new key finishes the recovery|rotate ownership to a replacement phone -->[rotate ownership to a replacement phone](https://stellar.expert/explorer/testnet/tx/dcf838015bfe5208bda294d271838b5ca93f99c9ffc18b1a3724dae0d0d1239c)<!-- /TX -->. Once frozen by a panic or duress key, the compromised phone <!-- TX:The thief cannot veto it|cannot veto recovery -->[cannot veto recovery](https://stellar.expert/explorer/testnet/tx/753b795bf36d9a3828a9957a9d6d468d7a739429806205d7f8f8c783d0520320)<!-- /TX --> (`#137`). [Complete stolen-phone attack matrix](docs/STOLEN-PHONE.md).

Built on OpenZeppelin Stellar Smart Accounts (`v0.8`). Interactive vaults run on Stellar testnet. **Contracts are unaudited — do not store production savings in them.** Because large outbound transfers also wait 24 hours for the legitimate owner, the vault and latch target savings rather than high-frequency checking; unmodified Varial can also open and control a latched savings vault via [`examples/varial`](examples/varial).

<!-- BEGIN:evidence-mainnet-one -->
**End-to-end robbery sequence verified on Stellar mainnet** ([reproducible script](scripts/mainnet-vault.ts)) using KALE (a low-value mainnet token so live tests risk no funds). [Our mainnet vault](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) held 0.1 KALE. Using the compromised phone key, the attacker extracted [0.01 KALE](https://stellar.expert/explorer/public/tx/7dd8459b941f5c83a850f0f20923c13dca5dcac74ce7698763d7d2ce862a6b0e) within the daily instant cap. Two larger 0.04 KALE transfers — [one with the normal PIN](https://stellar.expert/explorer/public/tx/1abb6a8f20d292ed1aa42b7a52b620035f9dc0854eb593205d7429ad297376b5) and [one with the duress PIN](https://stellar.expert/explorer/public/tx/17334a05db99ee1cbde0f185b4a49da7184a4ea8c745d989441853bec4a8fe0e) — were forced into the 24-hour timelock queue, and [a single pre-signed freeze](https://stellar.expert/explorer/public/tx/22dee0b825aeaa5ea66031756aabafab39e103b9b60cc9769326403f429d0e34) cancelled both. [Full mainnet transaction log](docs/DEPLOYMENT.md#robbed-on-the-main-network).

**Live mainnet challenge vault.** [A second mainnet vault](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) is deployed and frozen with a publicly disclosed compromised-phone key (SHA-256 of `rob this vault: the key of the stolen phone`). Try draining it (simulated against the live ledger, at no cost) at [`/#rob`](https://rob-this-vault.blackcat.co.ke/#rob) or via `npx rob-this-vault`.
<!-- END:evidence-mainnet-one -->

## What if they do not let you go?

Timelocks alone carry a physical-safety risk: express kidnappers *"will sometimes hold the victim longer to avoid exceeding the daily limit"* ([ACIG Journal, 2025](https://www.acigjournal.com/The-Role-of-Cybersecurity-in-Addressing-Express-Kidnappings-Challenges-and-Innovative,210222,0,2.html)). If funds simply refuse to move and nobody knows you are under duress, you remain isolated with the attackers. Pairing the timelock with a covert duress signal changes the asymmetry: your emergency contact receives an alert and GPS fix on the first forced transfer, tracks updated coordinates if you are moved and forced to sign again, and sees explicit instructions to contact police rather than calling or texting your compromised phone.

**Empirical safety caveat.** No controlled study has measured whether bank or wallet duress codes improve physical outcomes during violent robberies — if abductors detain a victim until final settlement fails, delayed freezes can still escalate risk. [Seven hard questions that people in Kenya asked](docs/ALARM-PIN.md#good-questions).

## Can the robber tell?

| Normal PIN (victim phone) | Duress PIN (victim phone) | Emergency contact view | Public ledger / third-party observer |
|---|---|---|---|
| <img src="docs/images/robber-pin.png" width="170" alt="Phone displays $85 queued and waiting"> | <img src="docs/images/robber-alarm.png" width="170" alt="Phone displays $85 queued and waiting"> | <img src="docs/images/sister-alarm.png" width="230" alt="Contact page alerts: duress PIN used, GPS map, warning not to call victim's phone, auto-freeze countdown"> | <img src="docs/images/anybody.png" width="190" alt="Observer view shows two identical $85 queued transfers with zero duress indicators"> |

<!-- BEGIN:evidence-pictures -->
All four screenshots come from a single Stellar testnet run: [$85 queued with the normal PIN](https://stellar.expert/explorer/testnet/tx/04125e2c4ba140598764eb6a9595ab7cd8b247bbc0cf4a9c0c1e87684c2defc0), [$85 queued with the duress PIN](https://stellar.expert/explorer/testnet/tx/67730a32e3e0f28294cd4fd4c8b6b32ebe1bc14b72c9fce6a8a764edbf421efa), and [the contact's freeze transaction](https://stellar.expert/explorer/testnet/tx/c599c08fb061630c5944ddc69bfd06469e3b912d006c51aa00093289278df473) before either matured. Demo vaults use a 10-minute timelock instead of 24 hours. The first two screenshots are identical byte-for-byte.
<!-- END:evidence-pictures -->

We executed 180 $85 transfers across 36 testnet vaults (randomized normal vs. duress PIN) and checked from four sides whether anybody can tell the PINs apart:

| Observer | Outcome |
|---|---|
| Over-the-shoulder attacker | Identical text, byte-for-byte identical pixels, identical WebAuthn biometric prompts, and identical geolocation permission timing |
| 780-feature XDR & timing classifier (`scripts/guess.ts`) | **109 / 180** accuracy — within chance: shuffled labels score **56–115 / 180**, and 109 or more in 34 of 200 shuffles. The range is wide because the five payments of one vault are not independent |
| The first 18 people who took our online test: the app's screens and real waiting times of two recorded payments | 13 picked the one with the duress PIN; guessing gives 9 on average. Chance alone gives 13 or more about 1 time in 20, so this is too few people to settle it. Each person got a random pair out of the 180 payments, and the duress payment is the slower one in 54% of all such pairs, so the waiting time hardly helps |
| Emergency contact holding `alarmKey` | **180 / 180** accuracy, recovering exact test coordinates on every duress transaction |

Two observable side effects remain by design:

- **Subsequent freeze transactions are public on-chain.** Automated guard freezes wait until the final hour of the 24-hour timelock so the victim has maximum time to separate from the attacker; however, if no watcher is configured, the fallback immediate freeze lands on-chain right away.
- **Classic `G...` transfers from `/#send` use `M...` muxed source addresses** under *both* PINs. Because [few personal Stellar wallets emit muxed sources today](docs/HIDDEN-ALARM.md#in-an-ordinary-account), an observer familiar with Rob This Vault could infer you used `/#send`, though never which PIN you entered.

Re-run the full classifier verification directly from public ledger data via `./demo.sh verify`. [Comparison with decoy-wallet duress schemes](docs/ALARM-PIN.md).

## Put it in your own wallet

| Integration target | Code change | Covert duress alert | On-chain cap & 24h timelock |
|---|---|---|---|
| Stellar web dApp using Stellar Wallets Kit | [`withAlarm` wrapper + PIN modal](examples/wallets-kit) | Every payment signed via your dApp | No |
| Classic `G...` wallet | [1 SDK call](examples/ordinary-account) (or our [Varial extension patch](examples/varial#with-the-patch)) | Every outgoing transfer | No |
| Soroban smart wallet | 1 SDK call before signing (below) | Every outgoing transfer | Yes, via [the latch policy](docs/LATCH.md) (1 owner signature; unaudited) |

<!-- BEGIN:evidence-wallets-kit-one -->
**Drop-in wrapper for Stellar Wallets Kit.** Stellar web apps typically request signatures via [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit) ([137,899 npm downloads](https://api.npmjs.org/downloads/point/2026-12-01:2026-12-30/@creit.tech/stellar-wallets-kit) in December 2026). Wrapping wallet modules [with `withAlarm`](examples/wallets-kit) enabled unmodified [Varial](https://stellar.expert/explorer/testnet/tx/be8f2a9f37f8adf09ee7aa7319862784b40298a0e3967a7c325ee33cfc7e30d8), [xBull](https://stellar.expert/explorer/testnet/tx/820bd79d781b5711c4b80a08b2f0ea78ef5bf2e6f6ac202f536f6551716686f7) and [Albedo](https://stellar.expert/explorer/testnet/tx/f8e45203c2333bdc4ea7857017157735c92039f5381a68ea6ceaa2aa19be2268) wallets to sign covert distress transactions on testnet.
<!-- END:evidence-wallets-kit-one -->

Install from npm (`npm install rob-this-vault`) and rewrite the authorization nonce immediately prior to signing:

```ts
import { hideAlarm, listenForCalls } from "rob-this-vault";

// Provision once when the user sets a duress PIN: 32-byte key stored locally and shared via watch link.
const alarmKey = crypto.getRandomValues(new Uint8Array(32));

// Per transfer — entry: SorobanAuthorizationEntry (Stellar JS SDK v17); expiration: signature expiry ledger.
// Query geolocation under BOTH PINs so browser permission prompts never leak duress mode.
if (alarmPin) entry = xdr.SorobanAuthorizationEntry.fromXdr(hideAlarm(entry.toXdr(), alarmKey, networkPassphrase, expiration, place));

// Contact watcher (or share https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarmKey> with zero code):
listenForCalls(address, alarmKey, (heard) => { if (heard.status === "ok") for (const call of heard.fresh) console.log(new Date(call.at), call.place); });
```

<!-- BEGIN:evidence-any-wallet-one -->
**Works with existing smart wallet contracts unmodified.** 87% of smart wallets on Stellar mainnet run one of twelve WASM builds. [Our duress nonce worked across all twelve builds](docs/DEPLOYMENT.md#the-alarm-in-other-wallets) on testnet without recompiling a single contract — wallet contracts never inspect the 64-bit Soroban auth nonce, so integration is a single client-side call before signing.

**Classic Stellar `G...` accounts work without any contract,** as alert only: the money settles at once ([muxed-ID encoding](docs/HIDDEN-ALARM.md#in-an-ordinary-account) · [20-second example](examples/ordinary-account)). [Our client-side patch](examples/varial#with-the-patch) adds a duress unlock password directly to Varial ([testnet duress tx](https://stellar.expert/explorer/testnet/tx/fc2a84f898c18b0e5ad02b92f37a9ac5526ca133575d55f1ef5afbd9713fce21)), with all 4,598 upstream Varial tests passing.
<!-- END:evidence-any-wallet-one -->

**Runnable integrations for Stellar's official kits:** [`examples/smart-account-kit`](examples/smart-account-kit) and [`examples/passkey-kit`](examples/passkey-kit), plus our upstream proposal [`stellar/smart-account-kit#54`](https://github.com/stellar/smart-account-kit/issues/54) adding custom nonce injection in one option. The covert nonce adds zero gas overhead ([mainnet fee breakdown](docs/DEPLOYMENT.md#what-it-costs)).

**Hosted & self-hosted contact watcher.** Share `https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarmKey>` ([watcher architecture](docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet)) for map decoding and closed-page Web Push delivery (9/9 testnet alerts delivered in under 20 seconds). Our hosted Cloudflare Worker has [documented rate limits](push/README.md#limits) and can be self-hosted from [`push/`](push/README.md#wallets-that-are-not-our-vaults) or replaced with `npx rob-this-vault watch`.

<!-- BEGIN:evidence-wallets -->
**An alert only protects funds that haven't already settled.** [The latch policy](docs/LATCH.md) retrofits an existing OpenZeppelin smart account with a daily instant cap, 24-hour timelock queue, and paper-code freeze via a single owner signature — without migrating funds. Tested against state-cloned copies of 130 single-key mainnet smart wallets, it stopped full drains on 127 (3 use custom contracts lacking policy hooks). Also [verified live on Stellar mainnet](docs/DEPLOYMENT.md#robbed-on-the-main-network) on an unmodified Stellar Smart Account Kit wallet.
<!-- END:evidence-wallets -->

## How to run it

```sh
npx rob-this-vault   # no clone: decodes mainnet duress alert, simulates attacks on the mainnet vault, runs testnet latch robbery
./demo.sh            # builds and serves the web app locally at http://localhost:8788
./demo.sh verify     # verifies all 67 recorded mainnet & testnet assertions against live RPC/Horizon nodes
```

Requires Node 22.12+ and internet access on Linux or macOS. Zero accounts, environment variables, secrets, or funded wallets needed. [Full CLI & developer reference](AGENTS.md#commands).

## How it is tested

[![ci](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/ci.yml) [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml)

`daily.yml` continuously deploys and attacks a fresh testnet vault every morning while verifying covert duress decoding on another.

| Layer | Methodology | Result |
|---|---|---|
| **5 Soroban contracts** (4 mainnet + Protocol 30 `ml_dsa_65` hybrid verifier on testnet) | 172 unit & adversarial tests (98% line coverage) + `cargo-mutants` mutation testing | **538 / 540** viable mutants caught (the remaining 2 are semantically equivalent) |
| **Latch accounting & freeze invariants** ([`docs/LATCH.md`](docs/LATCH.md)) | 7 Kani (CBMC) proofs run in CI | 6 hold for every possible input, and 1 cross-checks the whole sum for any three payments: the cap never overflows, and nothing leaves a frozen wallet |
| **Web app, TypeScript SDK & Push Worker** | 521 automated tests across Chromium, Firefox, and WebKit | Covers RPC failovers, rejected simulations, offline recovery, and pixel-equality assertions |
| **[Physical Android hardware](docs/DEPLOYMENT.md#the-alarm-pin-on-a-physical-phone)** | Hardware fingerprint passkey vault + 8 closed-page duress runs | 1,162,800 / 1,162,800 identical screen pixels; 8/8 Web Push alerts received in 6–17 seconds |
| **Randomized testnet fuzzing** | 100 live testnet vaults attacked with randomized permutations of 6 drain vectors | Every attacker got one $10 payment through (the daily cap is $15) and nothing else; $90 preserved in 100/100 vaults |
| **[Stellar mainnet execution](docs/DEPLOYMENT.md#robbed-on-the-main-network)** | Full robbery & guardian recovery on mainnet vault + latched Smart Account Kit wallet | Attacker capped at 0.01 / 0.1 KALE; queued drains wiped by pre-signed freeze |
| **[Static vulnerability scan](docs/SCANNER.md)** | CoinFabrik [Scout](https://github.com/CoinFabrik/scout-audit) across all 5 Soroban contracts | 82 findings, 13 of them rated critical by the tool. We documented what is behind each one and found no mistake. That is our own reading, not an external audit |

```sh
npm ci && npm test      # 521 TypeScript & browser tests across web, sdk, push, and people (~4 min)
./demo.sh contracts     # 172 Rust contract tests, clippy, and reproducible WASM build in Docker (~10 min first run)
./demo.sh prove         # 7 Kani formal verification harnesses in Docker (~8 min first run)
```

[Complete verification & reproduction guide](docs/TESTING.md). Repository layout: [`contracts/`](contracts) (Soroban Rust), [`sdk/`](sdk) (zero-Stellar-SDK TypeScript client + CLI), [`web/`](web) (Preact single-page app), and [`push/`](push) (Cloudflare Worker Web Push & pre-signed freeze guard).

## Honest limits

- **Unaudited codebase**, and no outside user has paid with it yet (18 people took our online test); see [scope breakdown](#what-is-real-and-what-is-not) before using with real value.
- **Mainnet wallet UI support currently targets Varial** (Android app via WalletConnect for `/#send`; desktop browser extension for `/#send`; `/#own` latched savings are testnet only).
- **An alert requires a live responder or watcher:** your emergency contact, our hosted push Worker, or any machine running `npx rob-this-vault watch`. If all watchers remain offline for the entire 24-hour timelock, queued transfers mature and can be claimed (vault clients poll watcher liveness roughly once per day).
- **Unwatched fallback freeze is public:** if no watcher is registered when a vault is created, the duress PIN freezes the vault immediately on-chain, which an attacker inspecting the ledger could observe.
- **Daily instant cap resets every 24 hours:** until frozen, an attacker holding the unlocked phone can extract $15 per day.
- **Colluding guardian + stolen phone compromises the vault:** a thief holding the unlocked phone who colludes with 1 guardian can complete recovery. [Full multi-credential compromise matrix](docs/THREAT-MODEL.md#two-credentials-compromised) · [known architectural limits](docs/THREAT-MODEL.md#honest-limits).

## Contracts

**Reproducible mainnet builds.** Every CI run compiles our four mainnet contracts from source and verifies SHA-256 WASM equality against the hashes recorded from Stellar mainnet ([`scripts/verify.sh`](scripts/verify.sh)). Independent attestation via [Soroban Verifier (`sv.blocksmith.co`)](https://sv.blocksmith.co) on 31 December 2026 matched all four mainnet deployments byte-for-byte: [`smart-vault`](https://results.sv.blocksmith.co/reports/21e51a20040e74ebab7ffd3ed19d73c6f4f3a4b3447b80d3b5f076e65274070d.json), [`latch`](https://results.sv.blocksmith.co/reports/1dc89e3290b2517434cfa8d62c05247f3a50fe21d275a5317f126cdd747e334e.json), [`p256-verifier`](https://results.sv.blocksmith.co/reports/bb9c8020ff7a2396ebc12e8e56b8589bac0f5b1ec47a61cd4b20315b3ebac6e2.json), and [`webauthn-verifier`](https://results.sv.blocksmith.co/reports/08d3e087d796de9291090d6507126eca4d28979d3438011d0c14d28b345831b7.json) (build attestation proves source-to-bytecode match, not absence of bugs).

<!-- BEGIN:evidence-mainnet-contracts -->
Stellar mainnet deployments:

| Artifact | Contract ID or WASM hash | Deployment tx |
|---|---|---|
| smart-vault WASM | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | [2e308ac1](https://stellar.expert/explorer/public/tx/2e308ac1180fae68996180ea82d52092d726b25fcf9f326ef098d3cc5dd704e0) |
| latch policy WASM | `9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` | [39eb7fff](https://stellar.expert/explorer/public/tx/39eb7fffc45934883ac6d11a35010e7ff38afa2cb54e324c87bf9c1191438dd2) |
| robbed mainnet vault | [`CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY`](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) | [1df17ed7](https://stellar.expert/explorer/public/tx/1df17ed7f5505c87b343ba44f1c5eb1e9ec304701a4f7cbf7fc8ae0c84cac9fb) |
| public challenge vault | [`CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2`](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) | [5e09cffb](https://stellar.expert/explorer/public/tx/5e09cffbfde499c24eba7f57122270fd605f176d1a154d9790989350a8608f9d) |
| latch policy contract | [`CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX`](https://stellar.expert/explorer/public/contract/CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX) | [37376d6b](https://stellar.expert/explorer/public/tx/37376d6b6c141298d5a48d32f2c7ab9bb46aed9b73a837d809ecdaef57538e62) |
| p256 verifier | [`CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG`](https://stellar.expert/explorer/public/contract/CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG) | [349a2103](https://stellar.expert/explorer/public/tx/349a2103d897b28d912b1d5f23c633bf65a2320d47951a291b8f3f5620e90f08) |
| webauthn passkey verifier | [`CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2`](https://stellar.expert/explorer/public/contract/CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2) | [90a9ea66](https://stellar.expert/explorer/public/tx/90a9ea66309f10a8bd238d81274c4b8b52cba78085787b659f216e8de4ac0290) |
<!-- END:evidence-mainnet-contracts -->

Testnet deployments with identical WASM hashes and step-by-step transaction hashes are auto-rendered from JSON artifacts in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#contracts-and-vaults).

## More

[Duress PIN UX](docs/ALARM-PIN.md) · [Covert Nonce Spec](docs/HIDDEN-ALARM.md) · [Stolen-Phone Matrix](docs/STOLEN-PHONE.md) · [OpenZeppelin Policy Latch](docs/LATCH.md) · [Architecture & Protocol 30 ML-DSA-65](docs/ARCHITECTURE.md) · [Ecosystem Comparison](docs/COMPARISON.md) · [Contract Spec](docs/SPEC.md) · [Threat Model](docs/THREAT-MODEL.md) · [Provenance](docs/PROVENANCE.md) · [Security Policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · License: [Apache-2.0](LICENSE)
