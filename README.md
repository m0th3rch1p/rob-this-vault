# Rob This Vault

**They make you pay. The payment itself calls for help.**

Somebody stands next to you and makes you send your savings. You type your alarm PIN. The robber sees a normal payment, and so does everyone who looks it up on the public ledger. Your sister's phone sees an alarm, and where you are. And the savings are locked before they can leave.

**[Pay with a robber watching](https://rob-this-vault.pages.dev/#forced)** (2 minutes) · **[Try to spot the alarm](https://rob-this-vault.pages.dev/#spot)** (20 seconds) · [Video](https://youtu.be/LsxuBqu0ob4) · [Rob the vault](https://rob-this-vault.pages.dev/#rob) · [Protect a wallet you already have](https://rob-this-vault.pages.dev/#latch) · [Check any wallet](https://rob-this-vault.pages.dev/#check)

| You type your PIN | You type your alarm PIN | Your sister's phone | Anybody else who looks up your wallet |
|---|---|---|---|
| ![The phone says $85, waiting](docs/images/robber-pin.png) | ![The phone says $85, waiting](docs/images/robber-alarm.png) | ![Her page says: the alarm PIN was used, where the phone was, do not call or message their phone, the vault freezes by itself in about 7 minutes](docs/images/sister-alarm.png) | ![A stranger's page says: money is leaving, $85 and $85, with no word about an alarm](docs/images/anybody.png) |

All four are from one run on Stellar testnet. The first two pictures are the same file, byte for byte: `sha256sum docs/images/robber-*.png`.

**How can a payment call for help?** Every payment by a smart wallet on Stellar carries a number of 64 bits, which wallets pick at random. After the alarm PIN, 25 of the bits are the alarm and 39 are the place of the phone, encrypted so that all 64 still look random. Your sister's key reads them. The phone sends nothing else, so whoever blocks the alarm blocks the payment too. [The whole method, with numbers to test against](docs/HIDDEN-ALARM.md), is written so that other wallets can do it.

**Can it be found?** We told 36 vaults 180 times to pay $85, with either PIN in random order. With the vaults' keys, all 180 were told apart, and every alarm named the right place. A program without the keys searched the seconds before each answer and 780 details of every payment. It was right 109 times; with the answers swapped at random it gets 56 to 115. So it found nothing. `./demo.sh verify` works that out again from the public ledger.

**The alarm brings help. The vault keeps the money.**

- The phone alone can send $15 a day. Anything bigger waits about a day, with either PIN.
- A freeze throws away everything that waits. Your sister can do it with one tap, and a code on paper can do it. If nobody has, our alert service does it in time.
- A recovery key, or 2 of 3 guardians, then move the vault to a new phone. The thief cannot cancel that.

It is a Soroban smart account on Stellar **testnet**, with a web page around it. **Unaudited. Do not put real money in it.** Where the promises end is under [Honest limits](#honest-limits).

## For the judges

| Criterion | See it here | Time |
|---|---|---|
| Working product | [Pay with a robber watching](https://rob-this-vault.pages.dev/#forced): press "Pick two for me", make the vault (about 25 seconds, no account and no wallet needed), send the $85 with each PIN, and watch your sister's phone | 2 minutes |
| | [Rob the vault](https://rob-this-vault.pages.dev/#rob): you have the unlocked phone, try to take the $100 | 5 minutes |
| | [Put the latch on a wallet](https://rob-this-vault.pages.dev/#latch) that runs a program from mainnet, and see the same key refused | 2 minutes |
| | `npx rob-this-vault` does the same in a terminal, with a link for every step | 90 seconds |
| | `./demo.sh verify` looks up our recorded transactions, vaults and wallets on the ledger, without keys | 20 seconds |
| Innovation | [Two real payments, one of them calls for help. Which?](https://rob-this-vault.pages.dev/#spot) No vault, no wallet | 20 seconds |
| | [An alarm and a place inside an ordinary payment](docs/HIDDEN-ALARM.md); [a code that can stop a theft but not commit one, and a recovery the thief cannot veto](#after-a-phone-is-stolen); [a daily limit for a wallet you already have](#for-the-wallet-you-already-have), [proven for every input](#how-it-is-tested) | 3 minutes |
| Market fit | [Who needs this](#who-needs-this), with a count of real smart wallets on mainnet, [the hard questions about alarm PINs](#good-questions-about-an-alarm-pin), and [the same robbery in other projects](#the-same-robbery-in-other-projects) | 3 minutes |
| Code quality | [How to check each claim](AGENTS.md#verify-each-claim); [how it is tested](#how-it-is-tested): proofs, 611 mistakes on purpose, copies of real wallets; [threat model](docs/THREAT-MODEL.md); [an example in Stellar's Smart Account Kit](examples/smart-account-kit) | 2 to 15 minutes |

## Run it

Without a clone, in a terminal: `npx rob-this-vault` robs a wallet on testnet, puts the latch on it and tries again. Everything else:

```sh
./demo.sh
```

Open <http://localhost:8788>. Needs Node 22.12 or newer and an internet connection. No accounts, no secrets, no XLM of your own. Works on Linux and macOS. Other modes: `./demo.sh verify` (checks our evidence against the public ledger in about 20 seconds), `./demo.sh testnet` (the robbery in a terminal), `./demo.sh contracts` and `./demo.sh prove` (contract checks and proofs, need Docker), `./demo.sh --smoke`.

## Who needs this

People who keep savings in dollars on a phone, where a phone is snatched while it is unlocked, or its owner is made to pay. In Nairobi people are mugged for their smartphones every 10 minutes, according to Kenya's Directorate of Criminal Investigations ([Institute for Security Studies, May 2024](https://issafrica.org/enactafrica/enact-observer/cellphones-for-a-steal-kenyans-robbed-to-supply-east-africa)).

<!-- BEGIN:evidence-market -->
**One key is enough to empty most smart wallets we found.** 135 of them announced their rules on Stellar mainnet between 22 December 2026 and 29 December 2026. In 130, one key can send everything at once, with no limit and no wait. We copied those 130 and [robbed the copies](docs/DEPLOYMENT.md#smart-wallets-on-mainnet). With [our latch](#for-the-wallet-you-already-have) on them, 127 held. Many of these wallets may be tests.
<!-- END:evidence-market -->

- **A limit alone can make you a hostage.** "They will sometimes hold the victim longer to avoid exceeding the daily limit and try the transactions the next day", says [a 2025 paper on express kidnappings](https://www.acigjournal.com/The-Role-of-Cybersecurity-in-Addressing-Express-Kidnappings-Challenges-and-Innovative,210222,0,2.html). In South Africa people are held "over a number of hours or even a day or two", says the [Institute for Security Studies](https://www.timeslive.co.za/news/south-africa/2026-03-23-hijackers-force-banking-app-transfers-in-rising-crime-trend/). So a wallet that makes money wait should also call for help, and say where from.
- **It has been asked for.** In February 2026 a tweet that wanted an alarm PIN in M-Pesa, with a "silent alarm with your location", [went viral in Kenya](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/). That was about mobile money, not crypto, and nobody asked us. But the objections to it are the ones a robber would use, so [we built against them](#good-questions-about-an-alarm-pin).
- **Wallets are told to add it, and people use what there is.** CertiK verified [52 violent attacks on people who hold crypto in the first half of 2026](https://www.certik.com/blog/intel3d-wrench-h1-2026), a third more than a year before. It asks wallet makers to "support delayed withdrawals, emergency freezes, spending caps", and families to "establish emergency code words". More than [5 million customers of the Brazilian bank Nubank](https://nu.com/pt/sala-de-imprensa/consumidores/carnaval-seguro-pioneiro-modo-rua-do-nubank-ja-protege-mais-de-5-milhoes-de-clientes) have switched on a mode that caps payments away from a Wi-Fi they trust. There a bank enforces the rule. Here a contract does, whatever the phone says.
- **It can reach them through the wallets they have.** One signature puts the limits on [a smart wallet that exists already](#for-the-wallet-you-already-have). A wallet made with Stellar's own kit needs two lines for the limits and [one more for the alarm](#put-it-in-your-own-wallet).

### Good questions about an alarm PIN

They were asked about M-Pesa, in [the article linked above](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/).

| The question | Here |
|---|---|
| "…the first thing a sophisticated thief does is make you enter your PIN twice." | Both PINs work and show the same screens, so there is nothing to compare ([every change of the screen, tested](web/test/forced.test.ts)) |
| "If the balance changes between attempts, they know you're playing games." | There is no second balance and no fake wallet. A big payment from this vault waits after either PIN |
| "If this feature becomes standard, criminals will learn about it." | We assume that they know. They can ask for both PINs and still not tell which is which. The real one gets them $15 and not the savings |
| "You can't have customer care agents calling someone who's currently being robbed." | The alarm goes to people you chose, and tells them first: do not call or message this phone |
| "What if the thief is still watching them an hour later?" | The phone still shows a payment that waits. The vault freezes an hour before the money could leave, and not sooner |
| "What if they're being held hostage?" | Every payment with the alarm PIN says where the phone is at that moment |
| "What if the duress PIN was entered by accident and there's no actual emergency?" | Nothing is lost. The phone and the recovery card together open the vault again |

## While they are watching

[Try it](https://rob-this-vault.pages.dev/#forced), or read [what was recorded](docs/DEPLOYMENT.md#paying-under-threat):

| They say | Your PIN | Your alarm PIN | The phone shows | The public ledger shows |
|---|---|---|---|---|
| "Send me everything" | $85 is queued and waits | The same, with an alarm inside | "Waiting", both times | The same payment, both times |
| "Then send me $10" | $10 is paid | The same, with an alarm inside | "Paid", both times | The same payment, both times |

- **The phone asks for its place with either PIN**, so even that says nothing. The permission is asked for when the vault is made, never in front of a robber. If the phone does not know where it is, it still calls for help.
- **The vault freezes in time, and not sooner.** A freeze is public. So our [alert service](push) waits until an hour before the money can leave, or until a quarter of the time is left if that is shorter. It has no key for that, only one freeze that was signed in advance, and it cannot read the place. In [a test on testnet](push/test/live-guard.ts) it froze the vault about two minutes before a payment with a 10-minute wait could leave.
- **It does not have to be our service.** `npx rob-this-vault watch` does the same on any computer that stays on. Your sister's page does it too, if it is open and the service is late.
- **The alarm hides only while somebody is watching.** The phone asks before every payment, with either PIN. If nobody is, the alarm PIN freezes the vault at once, where everyone can see it, and the phone still shows the same. Blocking the service on the phone's network does not help the robber: its last yes counts for a day, and it finds the alarm on the ledger, not on the phone.
- **Someone can also just watch.** A plain link shows a friend what is waiting to leave, and can send alerts with the page closed: no app, no account, no phone number ([push/](push)).

How we looked for a difference:

| What was compared | Result |
|---|---|
| Every change of the phone's screen, its pixels, the fingerprint prompts, the question for its place, the question to the service | the same with both PINs ([web/test/forced.test.ts](web/test/forced.test.ts)) |
| 60 random sets of demands, and what the ledger has afterwards | the same but for the numbers ([sdk/test/forced.test.ts](sdk/test/forced.test.ts)) |
| 180 demands on testnet, by a program that uses the seconds and every part of every transaction. It learns from 35 vaults and guesses on the last | right 109 times. With the answers swapped at random it gets 56 to 115, so it found nothing ([testnet-demands.json](testnet-demands.json)) |
| The same 180, by somebody who has the vaults' keys | right 180 times, with the right place in every alarm |

What it cannot do: once the vault is frozen, everyone can see that, and the money does not come. Somebody who copies the phone's storage can try all 10,000 PINs and then find the alarms. If the service promises to watch and then fails for the rest of the delay, and no helper is there, in person or with a page or a computer that watches, the money leaves.

## After a phone is stolen

1. **Capped spending with a delay.** The phone alone can pay up to a daily cap. Anything bigger, and any change that would weaken the vault, is queued and waits about 24 hours.
2. **A panic code.** 28 characters you can keep on paper and type on another device, next to the vault address. It names a freeze-only key: it freezes the vault and empties the queue, and it cannot move money.
3. **Recovery the thief cannot veto.** A recovery key or 2 of 3 guardians move the vault to a new phone. After a panic freeze, the old phone alone cannot stop them.

| The thief tries | What stops it | Proof |
|---|---|---|
| Buy a $10 coffee | Nothing. It is under the $15 daily cap, and that is the most an instant payment can cost | paid <!-- TX:Thief buys a $10 coffee -->[16ca33e3](https://stellar.expert/explorer/testnet/tx/16ca33e3127bb40ab767b2eac91930db494027203fbb144e6b94abb53fa7070f)<!-- /TX --> |
| Send $85 at once | #134 ExceedsInstantCap | failed <!-- TX:Thief takes $85 -->[7599f2fa](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199)<!-- /TX --> |
| Approve an allowance to drain later | #135 OwnerExternalCallBlocked: only `transfer` of the one token is allowed | failed <!-- TX:Thief approves an allowance -->[e23fc5e1](https://stellar.expert/explorer/testnet/tx/e23fc5e16cbbfbc8458c14e7047e4268a18a59ef783e81c2623dee0bc00f31a7)<!-- /TX --> |
| Swap the guardians or raise the limit | Nothing changes yet: the vault has no instant function for it, so the thief can only queue a change that waits | queued <!-- TX:Thief queues new guardians -->[331983b3](https://stellar.expert/explorer/testnet/tx/331983b35306a417bbebdcf1b8083066c6465bf02d90893eb3fb11f96462010f)<!-- /TX -->, <!-- TX:Thief queues a higher limit -->[662dd6c9](https://stellar.expert/explorer/testnet/tx/662dd6c9a13c9472286d298ab325dfa0188e967b17e6ae4f7bd08995e663bbe7)<!-- /TX --> |
| Queue the $85 | The panic code empties the queue | queued <!-- TX:Thief queues the $85 -->[01c25557](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e)<!-- /TX -->, wiped <!-- TX:Victim enters the panic code -->[7c765b5c](https://stellar.expert/explorer/testnet/tx/7c765b5c99b9d02ac9b1137c38d1a6e51ae3c3138e5c0e5af592610300d3bae6)<!-- /TX --> |
| Queue the $85 and nobody reacts | Nothing. After the delay the thief collects it, and the demo lets you watch that happen | paid <!-- TX:After the delay the thief collects: this round is lost -->[499ae24f](https://stellar.expert/explorer/testnet/tx/499ae24ff5bd2233634603e8993e546b23e7234a387ca4d082fe959d0b9f736e)<!-- /TX --> |
| Veto the victim's recovery after the panic | #137 SoloVetoBlocked | failed <!-- TX:Thief tries to veto the recovery -->[8b56d805](https://stellar.expert/explorer/testnet/tx/8b56d8055ab8178b687f4d09e3c054fc697eb57019b4776d0e79f3adfc7f004a)<!-- /TX --> |
| Spend from the frozen vault | #107 Frozen | failed <!-- TX:Thief spends while frozen -->[771765df](https://stellar.expert/explorer/testnet/tx/771765df0d88b1ebfe620c0408533ea1101c2a6dfb8b0895bb7c6b127b54b7c4)<!-- /TX --> |
| Sign payments now and send them after the victim unfreezes | Every signature covers a random value that changes at each freeze and unfreeze, so the old ones no longer verify | refused in simulation; a fresh signature works <!-- TX:A fresh signature for the same transfer works -->[30446561](https://stellar.expert/explorer/testnet/tx/304465619d7f64e61c8013f4636782eeeb4a92b3ebd2e926f19d149f16a9b43e)<!-- /TX --> |
| Keep using the old phone after recovery | The old key is revoked for good | recovered <!-- TX:Recovery finishes -->[652c9498](https://stellar.expert/explorer/testnet/tx/652c9498afc9d200463de977e58960167e25b4a4256fac3a02ee5089fb1838dc)<!-- /TX -->; the old key is then refused in simulation |

"Failed" links open a transaction that reached the ledger and was rejected by the contract. "Refused in simulation" means the network rejected the call before it reached the ledger, so there is no hash to link. All 47 recorded steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); `./demo.sh testnet` repeats them with new vaults. The story was also played [on a physical Android phone with a real passkey](docs/DEPLOYMENT.md#the-same-story-on-a-physical-phone), and [by separate people on separate phones](docs/DEPLOYMENT.md#recovery-between-separate-people).

**Robbed every day.** [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml) GitHub robs a new vault on testnet each morning, forces the owner of another one to pay, puts the latch on a wallet made with Stellar's Smart Account Kit, and looks up our recorded evidence again.

Demo delays are short (queued transfer about 10 minutes, recovery about 1 minute) and the app labels them. A production vault uses about 24 and 48 hours.

## For the wallet you already have

The [wallet check](https://rob-this-vault.pages.dev/#check) reads the public ledger, mainnet or testnet, and says whether one key can send everything at once. It needs only a public address, sends nothing, and throws away a secret key pasted by mistake. Where a contract decides in its own way, it says that it cannot tell.

If the answer is "everything" and the wallet is an OpenZeppelin smart account, [the latch](https://rob-this-vault.pages.dev/#latch) puts the vault's rules on it. **One signature attaches it**, or two where the wallet carries another policy. The money stays in the wallet and the address stays the same. From then on the key can send a daily amount at once. The rest has to be announced and waits, and so does taking the latch off, adding a key or replacing the wallet's code. A paper code freezes the wallet, and two helpers can give it a new key.

<!-- BEGIN:evidence-latch-one -->
We fetched the programs of real wallets on mainnet by their hash, put the same bytes on testnet, and robbed wallets with them there. On the first of them [$30 leaves at once](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73), [the latch goes on with one signature](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f), [the same key is refused the other $70](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d), and [so is taking the latch off](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0). [All 7 wallets](docs/DEPLOYMENT.md#the-latch-on-programs-from-mainnet), and [copies of the real ones](docs/DEPLOYMENT.md#smart-wallets-on-mainnet).
<!-- END:evidence-latch-one -->

The latch knows one token, every rule of the wallet needs it, and allowances given earlier still count. [All its limits](docs/THREAT-MODEL.md#the-latch).

## Put it in your own wallet

```sh
npx rob-this-vault check <address>   # how much could a thief take from this wallet? Mainnet or testnet, public data only
npx rob-this-vault                   # rob a wallet on testnet, put the latch on it, try again (about 90 seconds)
npx rob-this-vault watch             # guard somebody's vault from this computer, without our service
npm install rob-this-vault           # the same in your app: the hidden alarm, the latch, the check and the vault
```

**Is your wallet built with Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit)?** Then the latch is two lines, and the hidden alarm is one more. [The example](examples/smart-account-kit) makes a wallet with the kit on testnet, robs it, adds both and robs it again (about a minute):

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

A wallet that already has a passkey can also use the vault without our page: [scripts/your-wallet.ts](scripts/your-wallet.ts) makes a vault, pays, queues, watches it from another device and freezes it with the paper code, in about 60 lines. The package comes from [sdk/](sdk); [its README](sdk/README.md) shows each part in code.

## The same robbery in other projects

Others in this hackathon also think about somebody who forces you. This is what happens after the second PIN or passkey, as we read it in their READMEs on 30 December 2026. We did not run them.

| Project | The robber sees | What the public ledger shows |
|---|---|---|
| **This vault** | The same payment from the same wallet, as with the real PIN | The same payment. Only the helper's key reads the alarm and the place |
| [Lifeboat](https://github.com/codemagician1949/lifeboat) | A second, funded wallet that really pays | A freeze of the real wallet at the same moment |
| [Vaultline](https://github.com/vickman787/vaultline) | A small decoy wallet | A lockdown of the real vault at the same moment |
| [SafeOrbit](https://github.com/nguyenkhangph/safeorbit) | A "Processing transaction..." screen; nothing is sent | A freeze, and no payment |
| [DecoyKey](https://github.com/techAlhaji/DecoyKey) | A payment that succeeds | A tiny transfer of the wallet to itself, or one of up to 1 XLM, that locks it |
| [Bell Wallet](https://github.com/JustinX2016/bell-wallet) | A decoy without real secrets | A freeze, when the duress key is used |
| [ScorchedEarth](https://github.com/phucpm89/scorched-earth) | A payment of 5% | The same event as with the real passkey. The other 95% is locked. Its README does not say how anybody hears of it |

None of these READMEs mentions a place. A decoy has to look lived in, and a freeze at that moment is public. Here there is nothing to fake, because a big payment always waits. [More projects about stolen phones and keys, and how they differ](docs/COMPARISON.md).

What is new here: an alarm and a place that travel inside an ordinary payment (we looked for another wallet that does this and found none), a code that can only freeze, and a recovery the stolen phone cannot veto after a panic. The timelock, the guardians, the daily cap and duress PINs are old ideas, and so is hiding a message in a random-looking number.

## How it is tested

| | What we found | Do it again |
|---|---|---|
| **Proofs** | Seven statements about the latch's money rules hold for every possible input, checked with [Kani](https://github.com/model-checking/kani). Two of them: no 24 hours ever add up to more than the limit, and nothing leaves a frozen wallet. They cover [rules.rs](contracts/latch/src/rules.rs), not the code around it, which has tests | `./demo.sh prove`: under a minute, after a setup of 8 minutes |
| **Mistakes on purpose** | We changed the five contracts in 611 small ways, one at a time: a `<` becomes `<=`, a check always says yes. 71 of the changes do not compile. The tests notice 538 of the other 540, and the last two make no difference | `scripts/mutants.sh`: about 80 minutes, or a few for one file |
| **Copies of real wallets** | [Every smart wallet we could find on mainnet](docs/DEPLOYMENT.md#smart-wallets-on-mainnet) that one key can empty, copied and robbed with and without the latch | `npx tsx scripts/copies.ts`: five minutes |
| **180 demands under threat** | [A program could not tell the alarm PIN from the normal one](#while-they-are-watching) | `./demo.sh verify` guesses again |
| **The method, twice** | The Python in [docs/HIDDEN-ALARM.md](docs/HIDDEN-ALARM.md) was written from the text and gives the same numbers as our code on 300 random payments | `sdk/test/hidden-alarm.test.ts` |
| **100 robberies on testnet** | A script tried everything in a different order each time, with the panic code at the end. Each thief got $10 and each vault kept $90 ([testnet-robberies.json](testnet-robberies.json)). It is a script, not 100 people, and somebody always reacts in time; [tests_random.rs](contracts/smart-vault/src/tests_random.rs) also plays the case where nobody does | `./demo.sh verify` reads all 100 from the ledger |
| **The pages** | In Chrome, Firefox and Safari’s engine, with every kind of refusal and lost connection we could think of, each view also checked for contrast, names and button sizes. The alarm PIN, the latch and the recovery were also played in all three on testnet | `npm test`: about four minutes, in Chrome. `TEST_BROWSER=webkit npm test -w web`: [in the others](AGENTS.md#commands) |

All of it is by us. Nobody else has reviewed the contracts.

## Contracts and evidence

Filled from `testnet-deployment.json` by `scripts/render-evidence.mjs`; nothing here is typed by hand. Full run in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

<!-- BEGIN:evidence-contracts -->
| Contract | Id or wasm hash | Transaction |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | - |
| passkey verifier | [`CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW`](https://stellar.expert/explorer/testnet/contract/CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW) | - |
| software key verifier (P-256 and ML-DSA-65) | [`CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4`](https://stellar.expert/explorer/testnet/contract/CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4) | [2512b62b](https://stellar.expert/explorer/testnet/tx/2512b62b9b14170a47212c2127a310f9ded81f529b0e1e2d81c97d9f3ee7b862) |
| test dollar (USDC) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | - |
| the latch | [`CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH`](https://stellar.expert/explorer/testnet/contract/CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH)<br>`9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` | [07b305a3](https://stellar.expert/explorer/testnet/tx/07b305a3840c24d1dd01f5223560bc9d8059919783b0c6ec9de729eb109871c0) |
| vault: demo | [`CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5`](https://stellar.expert/explorer/testnet/contract/CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5) | - |
| vault: production | [`CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY`](https://stellar.expert/explorer/testnet/contract/CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY) | - |
<!-- END:evidence-contracts -->

## How it fits together

```mermaid
flowchart LR
  P["Phone (owner key)"] --> W["web app + sdk"]
  D["Other device (panic code)"] --> W
  R["Recovery key or 2 guardians"] --> W
  V -. "read every 20 s" .-> A["Alert service"] -. "push" .-> D
  A -. "a freeze signed in advance" .-> N
  W --> S["Fee sponsor"] --> N["Stellar testnet"]
  N --> V["Smart vault: __check_auth"]
  V --> X["Verifier contracts (P-256, passkey, ML-DSA-65)"]
  V --> T["Test USDC token"]
```

The vault uses OpenZeppelin [`stellar-accounts`](https://github.com/OpenZeppelin/stellar-contracts) for signers, context rules and signature verification. Its own `__check_auth` then only narrows what each rule may do; it never allows something OpenZeppelin refused. There is no admin key and no upgrade entry point.

**A quantum computer is just another thief.** The vault already assumes that someone else can sign with the phone's key, whether they grabbed the phone or computed the key: they get the daily cap, and the rest waits. That only holds if the keys that take the vault back cannot be computed too. So the recovery key, the guardians and the panic code sign with **ML-DSA-65**, the post-quantum signature that Protocol 30 added. The phone keeps P-256, because that is what passkeys and phone security chips offer today. Stellar's own transactions and validators still use Ed25519.

| Piece | Where |
|---|---|
| `soroban-sdk` 28.0.0 (September 2026) | [Cargo.toml](Cargo.toml), the vault and the passkey verifier |
| OpenZeppelin `stellar-accounts` 0.8.0 (October 2026) | [contracts/smart-vault](contracts/smart-vault) |
| Smart Account Kit 0.11.1 (December 2026) | [examples/smart-account-kit](examples/smart-account-kit): the latch and the hidden alarm in a wallet made with the kit |
| Reflector price feed (SEP-40) | [contracts/smart-vault/src/oracle.rs](contracts/smart-vault/src/oracle.rs): an allowance key pays only while the dollar token is worth about a dollar. Contract and testnet run only, not in the game |
| Protocol 30 `ml_dsa_65_verify` through `soroban-sdk` 30.1.0 (December 2026) | [contracts/hybrid-verifier](contracts/hybrid-verifier) |
| `stellar-cli` 30.1.0 (December 2026), pinned by digest | [scripts/Dockerfile](scripts/Dockerfile) |

**Why not `soroban-sdk` 30 everywhere?** The latest stable OpenZeppelin `stellar-accounts` (0.8.0) requires `^28`. Support for 30 exists only on OpenZeppelin's unreleased main branch, and a vault should not rest on unreleased code. Contracts built with 28 run on Protocol 30: every transaction linked here is from the live testnet.

## Honest limits

- Unaudited, testnet only.
- We found no study that shows whether alarm PINs keep people safer. A [2010 report by the staff of the US FTC](https://www.ftc.gov/node/47107) on emergency PINs for cash machines found that none had been put to use, and warned that they may even increase the danger. That is why the alarm changes nothing that a robber can see, and refuses nothing.
- The place is where the phone is, not where you are. Indoors it can be off by more than it says.
- The thief can still take the daily cap, every day, until the vault is frozen.
- If nobody notices the theft for the length of the delay, the queued transfer goes through.
- The owner key plus any one second factor (the recovery key or one guardian) is enough to defeat the vault.
- Whoever holds the recovery key, or two guardians, can take the vault if you have lost your phone and do not act first.
- The passkey verifier does not check the website origin on-chain.
- A guardian who approves without calling you can be tricked by a thief. The app asks for the call; it cannot check that it happened.
- The demo creates all the cards in one browser and shows them there. A real setup would create each guardian's key on the guardian's own device.
- Someone has to notice. Alerts depend on one small service, and so does the freeze after a hidden alarm, unless a helper has the page open or runs `npx rob-this-vault watch`. The service can be late or down, and so can the browser's push service. A phone in deep sleep shows an alert only when it wakes up. Alerts last 7 days unless the watch page is opened again.
- The app believes the server it reads the ledger from. When Stellar's own test server does not answer, a second one takes over, run by somebody else; on 29 December 2026 we played the whole story with both of Stellar's data servers switched off. New vaults still need Stellar's test faucet.
- Alerts on an iPhone need the page on the Home Screen, which we have not tested.
- There is no mobile app and no mainnet fee sponsor. The demo is a web page that keeps testnet keys in the browser.

All single-key and two-key cases are in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## More

[AGENTS.md](AGENTS.md) (how to verify each claim) · [docs/HIDDEN-ALARM.md](docs/HIDDEN-ALARM.md) · [docs/SPEC.md](docs/SPEC.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/PROVENANCE.md](docs/PROVENANCE.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
