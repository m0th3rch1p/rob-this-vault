# Rob This Vault

**You can't be forced. You can't be emptied. You can take it back.**

Somebody has your unlocked phone, or stands next to you and tells you to pay. In most self-custody wallets, whoever can sign owns the money. Here a signature is not enough to take the savings.

**[Rob it now](https://maweng-orbit.binasta.workers.dev)** · [Watch the video](https://youtu.be/LsxuBqu0ob4) (2:20) · [Spot the hidden alarm](https://maweng-orbit.binasta.workers.dev/#spot) (20 seconds) · [Pay with a robber watching](https://maweng-orbit.binasta.workers.dev/#forced) · [How much could a thief take from your own wallet?](https://maweng-orbit.binasta.workers.dev/#check) · [Protect a wallet you already have](https://maweng-orbit.binasta.workers.dev/#latch)

| You type your PIN | You type your alarm PIN | Your sister's phone | Anybody else who looks up your wallet |
|---|---|---|---|
| ![The phone says $85, waiting](docs/images/robber-pin.png) | ![The phone says $85, waiting](docs/images/robber-alarm.png) | ![Her page says: the alarm PIN was used, do not call or message their phone, the vault freezes by itself in about 7 minutes](docs/images/sister-alarm.png) | ![A stranger's page says: money is leaving, $85 and $85, with no word about an alarm](docs/images/anybody.png) |

All four are from one run on Stellar testnet. The first two pictures are the same file, byte for byte: `sha256sum docs/images/robber-*.png`.

**The call for help is hidden inside the payment.** After the alarm PIN the phone makes the same payment as always, and a number that every such payment has carries the alarm. Without a key it looks random; with the key, your sister's phone sees it at once. We demanded $85 from twelve vaults, 60 times, and let a program look for a difference in the seconds before the answer and in every part of every transaction. It found none. With the vaults' keys, 60 of 60 were told apart ([the test](#what-if-they-force-you), [how it works](docs/HIDDEN-ALARM.md)).

| Promise | What makes it true |
|---|---|
| **You can't be forced** | Two PINs, and both work. The alarm PIN shows the robber the same screen and makes the same payment, with an alarm inside that only the people you chose can see. The vault freezes before the money can leave |
| **You can't be emptied** | The phone alone can send $15 a day. Everything bigger waits about a day, where others can see it |
| **You can take it back** | A code on paper freezes the vault and throws the theft away. A recovery key, or 2 of 3 guardians, move the vault to a new phone, and the thief cannot cancel that |

It is a Soroban smart account on Stellar **testnet** with a web game around it: you make a vault with $100 in test dollars, rob it, then take it back. Every step is a real transaction with a link. **Unaudited. Do not put real money in it.** Where the promises end is under [Honest limits](#honest-limits).

## Run it

Without a clone, in a terminal: `npx rob-this-vault` robs a wallet on testnet, puts the latch on it and tries again. Everything else:

```sh
./demo.sh
```

Open <http://localhost:8788>. Needs Node 22.12 or newer and an internet connection. No accounts, no secrets, no XLM of your own. Works on Linux and macOS. Other modes: `./demo.sh verify` (checks our evidence against the public ledger in about 20 seconds), `./demo.sh testnet` (the same story in a terminal), `./demo.sh contracts` and `./demo.sh prove` (contract checks and proofs, need Docker), `./demo.sh --smoke`.

## For the judges

| Criterion | See it here | Time |
|---|---|---|
| Working product | Rob a vault on the [live page](https://maweng-orbit.binasta.workers.dev): press "Create the vault" (about 25 seconds, no account and no wallet needed) and try to take the $85 | 5 minutes |
| | [Pay with a robber watching](https://maweng-orbit.binasta.workers.dev/#forced): type your alarm PIN, and only your sister's screen changes | 2 minutes |
| | [Put the latch on a wallet](https://maweng-orbit.binasta.workers.dev/#latch) that runs a program from mainnet, and see the same key refused | 2 minutes |
| | `npx rob-this-vault` does the same in a terminal, with a link for every step | 90 seconds |
| | `./demo.sh verify` looks up our recorded transactions, vaults and wallets on the ledger, without keys | 20 seconds |
| Innovation | [Two real payments, one of them calls for help. Which?](https://maweng-orbit.binasta.workers.dev/#spot) No vault, no wallet | 20 seconds |
| | [An alarm that hides inside the payment itself](docs/HIDDEN-ALARM.md), so that neither the robber nor the public ledger shows it; [a panic code that can stop a theft but not commit one, and a recovery the thief cannot veto](#three-mechanisms); [a daily limit for a wallet you already have](#for-the-wallet-you-already-have), [proven for every input](#how-it-is-tested); [backup keys that a quantum computer cannot compute](#a-quantum-computer-is-just-another-thief) | 3 minutes |
| Market fit | [Who it is for, with a count of real smart accounts on mainnet](#who-it-is-for), and [how it differs from similar work](#compared-with-other-work) | 2 minutes |
| Code quality | [How to check each claim](AGENTS.md#verify-each-claim), [how it is tested](#how-it-is-tested): proofs, 611 mistakes on purpose, copies of real wallets; [threat model](docs/THREAT-MODEL.md); [an example in Stellar's Smart Account Kit](examples/smart-account-kit) | 2 to 15 minutes |

## Three mechanisms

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

"Failed" links open a transaction that reached the ledger and was rejected by the contract. "Refused in simulation" means the network rejected the call before it reached the ledger, so there is no hash to link. All 47 recorded steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); `./demo.sh testnet` repeats them with new vaults. The story was also played [on a physical Android phone with a real passkey](docs/DEPLOYMENT.md#the-same-story-on-a-physical-phone).

**Robbed every day.** [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml) GitHub robs a new vault on testnet each morning, forces the owner of another one to pay, puts the latch on a wallet made with Stellar's Smart Account Kit, and looks up our recorded evidence again.

**Recovery from a phone that has never seen the vault.** In the main game one browser holds every key. You can also do it with real people: open "Do it with real people and a second phone", give two friends a guardian code each, and open the new-phone link on another device. Both screens show the same 12-digit number, and the guardian must hear it from you on a call before approving, because a thief can send such a link too. [Recorded on testnet](docs/DEPLOYMENT.md#recovery-between-separate-people).

Demo delays are short (queued transfer about 10 minutes, recovery about 1 minute) and the app labels them. A production vault uses about 24 and 48 hours.

### What if they force you?

Under threat, the phone can send at most the daily cap at once, and nothing on it can hurry the rest. But you may need help, and you cannot ask for it with a robber watching. So the phone can have two PINs, and both work. [Try it](https://maweng-orbit.binasta.workers.dev/#forced):

| They say | Your PIN | Your alarm PIN | The phone shows | The public ledger shows |
|---|---|---|---|---|
| "Send me everything" | $85 is queued and waits | The same, with an alarm inside | "Waiting", both times | The same payment, both times |
| "Then send me $10" | $10 is paid | The same, with an alarm inside | "Paid", both times | The same payment, both times |

- **The payment is the alarm.** Every payment by a smart wallet on Stellar carries a number that only has to be new, so wallets pick it at random. After the alarm PIN the phone works it out from a secret and from the payment. Nobody can tell the two apart without that secret, which your sister's phone has. The phone sends nothing else, so whoever stops the alarm stops the payment too. [How it works, with numbers to test against, so that other wallets can do it](docs/HIDDEN-ALARM.md).
- **It needs no fake wallet.** A large payment from this vault always waits, so "Waiting" is an ordinary screen.
- **It makes no difference if the robber knows about alarm PINs.** They can demand both and still not see which is which. The real PIN does not give them the savings either.
- **The vault freezes in time, and not sooner.** A freeze is public. So our [alert service](push) waits, and freezes the vault an hour before the money can leave, or with a quarter of the time left if that is shorter. It has no key for that, only one freeze that was signed in advance. Your sister can do it earlier with one tap.
- **It does not have to be our service.** `npx rob-this-vault watch` does the same on any computer that stays on: it asks for your sister's link, shows a hidden alarm, and freezes the vault in time. Her page does it too, if it is open and the service is late.
- **The phone hides the alarm only while somebody is watching.** It asks before every payment, with either PIN. If nobody is, the alarm PIN freezes the vault at once, where everyone can see it, and the phone still shows the same. Blocking the service on the phone's network does not help the robber: its last yes counts for a day, and it finds the alarm on the ledger, not on the phone.
- **The phone alone cannot undo a freeze.** Opening the vault again takes the phone and the recovery card.

How we looked for a difference:

| What was compared | Result |
|---|---|
| Every change of the phone's screen, its pixels, the fingerprint prompts, the question to the service | the same with both PINs ([web/test/forced.test.ts](web/test/forced.test.ts)) |
| 60 random sets of demands, and what the ledger has afterwards | the same but for the numbers ([sdk/test/forced.test.ts](sdk/test/forced.test.ts)) |
| 60 demands on testnet, by a program that uses the seconds and every part of every transaction. It learns from eleven vaults and guesses on the twelfth | right 21 times. With the answers swapped at random it gets 18 to 44, so it found nothing ([testnet-demands.json](testnet-demands.json)) |
| The same 60, by somebody who has the vaults' keys | right 60 times |

`./demo.sh verify` does the last two again from the public ledger. Or [try it yourself](https://maweng-orbit.binasta.workers.dev/#spot): the page shows two of these payments, you say which one called for help, and your browser works out the answer with the vault's key ([testnet-demands.json](testnet-demands.json)).

What it cannot do: once the vault is frozen, everyone can see that, and the money does not come. Somebody who copies the phone's storage can try all 10,000 PINs and then find the alarms. If the service promises to watch and then fails for the rest of the delay, and no helper is there, in person or with a page or a computer that watches, the money leaves. And we have no evidence that alarm PINs keep people safer; a [2010 report by the staff of the US FTC](https://www.ftc.gov/node/47107) on emergency PINs for cash machines found that none had been put to use, and warned that they may even increase the danger. That is why the alarm PIN never refuses anything and never lets the phone look different.

**Someone else can watch.** The owner can give a sister or friend a link that shows what is waiting to leave and how long is left. A helper's link also shows hidden alarms and freezes the vault with one tap; with the plain link, that takes the panic code. They can also turn on alerts: a small service ([push/](push)) checks the vault about every 20 seconds and sends a notification even when the page is closed, without an app, an account or a phone number. In our nine tests in Chrome on a computer the alert arrived 2 to 17 seconds after the theft was queued or the alarm PIN was used. On an Android phone it [first got hidden as "Possible spam"](push/README.md#what-chrome-on-android-does-with-an-alert); it no longer does. A phone in deep sleep shows an alert only when it wakes up, so one that still matters is sent again.

## For the wallet you already have

The [wallet check](https://maweng-orbit.binasta.workers.dev/#check) reads the public ledger, mainnet or testnet, and says whether one key can send everything at once. It needs only a public address, sends nothing, and throws away a secret key pasted by mistake. Without an address at hand, look at one of our three test wallets there. It reads the rules of [OpenZeppelin smart accounts](sdk/src/smart-account.ts) too. Where a contract decides in its own way, it says that it cannot tell.

If the answer is "everything" and the wallet is an OpenZeppelin smart account, [the latch](https://maweng-orbit.binasta.workers.dev/#latch) puts the vault's rules on it. **One signature attaches it**, or two where the wallet carries another policy. The money stays in the wallet and the address stays the same. From then on the key can send a daily amount at once. The rest has to be announced and waits, and so does taking the latch off, adding a key or replacing the wallet's code. A paper code freezes the wallet, and two helpers can give it a new key.

We fetched the programs of real wallets on mainnet by their hash, put the same bytes on testnet, and robbed wallets with them there:

<!-- BEGIN:evidence-latch -->
| Program, by the hash it has on mainnet | Before: $30 leaves at once | The latch goes on | The same key: the other $70 | Taking the latch off |
|---|---|---|---|---|
| `c514d35e…` in [this wallet](https://stellar.expert/explorer/testnet/contract/CCSMM5CQ6U7D6MF7SEGQECTZED46FFF64CGAO73EBGWLX3CRDA5JTYTZ) | paid [63d77d98](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73) | one signature [3398bfeb](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f) | failed [6c27da85](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d) | failed [c491beea](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0) |
| `1b5f4534…` in [this wallet](https://stellar.expert/explorer/testnet/contract/CCQMRCNN3VWJMSJ422SVJDOC7PPCHBBXDGBNBA3DUZUFUTH6Q32S2C5V) | paid [0f54c49b](https://stellar.expert/explorer/testnet/tx/0f54c49ba5f02c12df7f4ba35fbeaec32ca0fe36c158b34b264f238c05662c6e) | one signature [27b2f833](https://stellar.expert/explorer/testnet/tx/27b2f8332f090a9abde790d6b8adc35e728f73c9c9997cfacb5eaa2d465dec2f) | failed [51fcb624](https://stellar.expert/explorer/testnet/tx/51fcb6246299bedca764bc5cbdca68be28d4e9d5fcde69702a273c9a8c3f7b04) | failed [0edf3f7b](https://stellar.expert/explorer/testnet/tx/0edf3f7b3a6c5e3768f596559f497addf76ea60b71a275afb811bb933700af76) |
| `f340242d…` in [this wallet](https://stellar.expert/explorer/testnet/contract/CA4K3BQPNJT52TPIEOSJHMQSMY3KSSBMGE5OE73A3UP3VL2DCYAKSFKJ) | paid [f18d62ee](https://stellar.expert/explorer/testnet/tx/f18d62eef36bf8e9ec9fb40a44c084f12d722b2a977260376b4a253cc8c2304f) | one signature [0d1f4ecd](https://stellar.expert/explorer/testnet/tx/0d1f4ecd49f8ae078cdcaf9a55e048991b1c72b098cc522ad4e481ac8a60adf7) | failed [dd6df75c](https://stellar.expert/explorer/testnet/tx/dd6df75ce4811c1f3172aa8c921fdb439c06f0d4265269ddb94a512ee4531f49) | refused in simulation |
| `3e51f5b2…` in [this wallet](https://stellar.expert/explorer/testnet/contract/CBEDA32VUT6TSP3HGWGZYEUMPPKO6ABCSRVFHMNPMIUXN32DU32G64UK) | paid [617ad215](https://stellar.expert/explorer/testnet/tx/617ad21582d5e633798d0694216e5ad6bf6a628505986aa2e9ce2f6e8fa65a6e) | one signature [cb101d77](https://stellar.expert/explorer/testnet/tx/cb101d770c905f16f89d50912a32c66e425d6953e4cecf4cbd70d4ca88988ad1) | failed [cf1e8833](https://stellar.expert/explorer/testnet/tx/cf1e8833f1b384a2754d39b8f2251a2c762faec1367bec2df074b8df4c5df340) | failed [6571c21f](https://stellar.expert/explorer/testnet/tx/6571c21fee040309d673d16d7b85ed7d3211d5731d02ff27a3f26555562372a4) |
| `91a2cd56…` in [this wallet](https://stellar.expert/explorer/testnet/contract/CCXTE2RKSH7KU4RRYLAWFJJF65762AKE3QQTA6DIT75TZFUM4FTDA4CQ) | paid [c71cb044](https://stellar.expert/explorer/testnet/tx/c71cb04426394fcd9f08d790228e4d233dd5cb5c27754f5289ab7e69859d101e) | one signature [bf570c35](https://stellar.expert/explorer/testnet/tx/bf570c355a992f30d6cd5bae0c10b4195891d319f4cf26cce2a7a941b2694ca5) | failed [2ab95de8](https://stellar.expert/explorer/testnet/tx/2ab95de8d904c661b71dadc42b70f8402e766ad7bf8e8a34c8fa0ce0e0a9540f) | failed [2cf02324](https://stellar.expert/explorer/testnet/tx/2cf0232471e4c8f10609e87b5539b1cb1a393e54412c02c6f309737323801166) |
| `c514d35e…` beside another policy, in [this wallet](https://stellar.expert/explorer/testnet/contract/CA5UV5HM6KWNEQH5GTBJRMI6V6AFPKZF4Q7MUJ44QCQY6KZ5GJDLHTKI) | paid [d5edd8ea](https://stellar.expert/explorer/testnet/tx/d5edd8ea84180f6f8779c75dc1efb6390816469b7134f1cac03a570ae85266b9) | two signatures [e8606ef3](https://stellar.expert/explorer/testnet/tx/e8606ef37fc79574daed5a53df4477c90dfcf63db1a831490d363f90ae2532a2) | failed [83d0e1cd](https://stellar.expert/explorer/testnet/tx/83d0e1cdda4b38f7a747e61d74093f6bcc5278286ba2e105624ec81149f31d5b) | failed [391eac5c](https://stellar.expert/explorer/testnet/tx/391eac5c381657ff1e05a76f1a43266d12f276457241e6767b161b591ba01bf7) |
| `f340242d…` beside another policy, in [this wallet](https://stellar.expert/explorer/testnet/contract/CCGKRVZFYWHFGRJM22BJJG6F7IXQHK7SDVVSNPRYAACDTRGM46TJ2LFL) | paid [863b80e9](https://stellar.expert/explorer/testnet/tx/863b80e9e5ac87996637f6469100478ccece3c7420128b7806da369acec405b8) | two signatures [a0269fed](https://stellar.expert/explorer/testnet/tx/a0269fede67283fc2a415e6672ddbe72541b9449d90344cd59dc28790fcec876) | failed [29ee85a7](https://stellar.expert/explorer/testnet/tx/29ee85a7ddd64606b64bb54ea2a1af3d1ce2358c5e48cf525d4ec4f7c11f7ceb) | refused in simulation |
<!-- END:evidence-latch -->

<!-- BEGIN:evidence-copies -->
**Tried on every such wallet we could find on mainnet.** 135 smart accounts announced their rules there between 22 December 2026 and 29 December 2026, and one key can empty 130 of them. We copied those into Soroban's test host: the same address, program, rules and history, next to the real USDC contract. Two things in a copy are ours: $100, and our key in the place of the owner's. Without the latch, that key took all $100 from 127 copies. With it, the same key got its $15 and the rest had to wait, the paper code stopped it, and two helpers gave the wallet a new key. The other 3 cannot carry the latch, because their programs lack a function it needs. Our code notices that and leaves them alone. The copies also showed us a mistake: 41 of these wallets carry a policy that asks for a signature every time, and nobody signs a rescue. There, attaching the latch now also adds a rule that is only good for a rescue.
<!-- END:evidence-copies -->

`npx tsx scripts/copies.ts` copies and robs today's wallets again. It only reads from mainnet.

The latch knows one token, every rule of the wallet needs it, and allowances given earlier still count. [All its limits](docs/THREAT-MODEL.md#the-latch).

## How it is tested

| | What we found | Do it again |
|---|---|---|
| **Proofs** | Seven statements about the latch's money rules hold for every possible input, checked with [Kani](https://github.com/model-checking/kani). Two of them: no 24 hours ever add up to more than the limit, and nothing leaves a frozen wallet. They cover [rules.rs](contracts/latch/src/rules.rs), not the code around it, which has tests | `./demo.sh prove`: under a minute, after a setup of 8 minutes |
| **Mistakes on purpose** | We changed the five contracts in 611 small ways, one at a time: a `<` becomes `<=`, a check always says yes. 71 of the changes do not compile. The tests notice 538 of the other 540, and the last two make no difference | `scripts/mutants.sh`: about 80 minutes, or a few for one file |
| **Copies of real wallets** | [Every smart wallet we could find on mainnet](#for-the-wallet-you-already-have) that one key can empty, copied and robbed with and without the latch | `npx tsx scripts/copies.ts`: five minutes |
| **100 robberies on testnet** | A script tried everything in a different order each time, with the panic code at the end. Each thief got $10 and each vault kept $90 ([testnet-robberies.json](testnet-robberies.json)). It is a script, not 100 people, and somebody always reacts in time; [tests_random.rs](contracts/smart-vault/src/tests_random.rs) also plays the case where nobody does | `./demo.sh verify` reads all 100 from the ledger |
| **60 demands under threat** | [A program could not tell the alarm PIN from the normal one](#what-if-they-force-you) | `./demo.sh verify` guesses again |
| **The pages** | In Chrome, Firefox and Safari’s engine, with every kind of refusal and lost connection we could think of, each view also checked for contrast, names and button sizes. The alarm PIN, the latch and the recovery were also played in all three on testnet. Lighthouse gave the five main views 100 in every category (30 December 2026, a local copy) | `npm test`: about four minutes, in Chrome. `TEST_BROWSER=webkit npm test -w web`: [in the others](AGENTS.md#commands) |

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

## A quantum computer is just another thief

The vault already assumes that someone else can sign with the phone's key. It does not matter whether they grabbed the phone or computed the key: they get the daily cap, and the rest waits.

That only holds if the keys that take the vault back cannot be computed too. So the recovery key, the guardians and the panic code sign with **ML-DSA-65**, the post-quantum signature that Protocol 30 added. The vault stores only a hash of each of those public keys. The phone keeps P-256, because that is what passkeys and phone security chips offer today.

What this does not do: Stellar's own transactions and validators still use Ed25519, and someone who can compute the phone's key can go on spending the daily cap until you freeze the vault.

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

## Who it is for

People who keep savings in dollars on a phone, in places where a phone can be snatched while it is unlocked. Once the thief holds an unlocked phone, a wallet that trusts one signature has nothing left to check.

- **The problem is real.** In Nairobi, people are mugged for their smartphones every 10 minutes, according to Kenya's Directorate of Criminal Investigations, and stolen phones are first used to take online loans and withdraw mobile money ([Institute for Security Studies, May 2024](https://issafrica.org/enactafrica/enact-observer/cellphones-for-a-steal-kenyans-robbed-to-supply-east-africa)). That report is about mobile money, not crypto wallets; dollars in a self-custody wallet add one more thing to take, with no bank to call. People who hold crypto are attacked for it too: CertiK verified [52 such attacks in the first half of 2026](https://www.certik.com/blog/intel3d-wrench-h1-2026), a third more than a year before.
- **Smart wallets do not solve it by default.** They can have limits and extra keys, but somebody has to set them up. We counted:

  <!-- BEGIN:evidence-survey -->
  Between ledgers 66106492 and 66239492, about a week up to 2026-12-28, 225 smart accounts on Stellar mainnet announced their rules. We could read 223 of them. **In 212, one key can send everything at once, with no limit and no wait.** They run 10 different programs, and in 7 of those at least one account is set up like that. One program alone has 120 of the accounts, and only 15 of all of them hold USDC or XLM now, so many may be tests. Counted again on 2026-12-29, when fewer were left in the servers' week of history: 130 of 135, and 127 of those 130 run a program [the latch](#for-the-wallet-you-already-have) is tested on. `npx tsx scripts/survey.ts` counts again. It prints no addresses.
  <!-- END:evidence-survey -->
- **People already use limits like these.** More than [5 million customers of the Brazilian bank Nubank](https://nu.com/pt/sala-de-imprensa/consumidores/carnaval-seguro-pioneiro-modo-rua-do-nubank-ja-protege-mais-de-5-milhoes-de-clientes) have switched on a mode that caps payments whenever the phone is away from a Wi-Fi they trust. Apple's [Stolen Device Protection](https://support.apple.com/120340) makes some security changes on an iPhone wait an hour. There a bank or a phone enforces the rule. Here a contract does, whatever the phone says.
- **It is what wallets are asked for.** The same CertiK report says: "A victim who can unilaterally transfer all assets can be coerced into doing so." It asks wallet makers to "support delayed withdrawals, emergency freezes, spending caps", and families to "establish emergency code words". This vault has all three, the latch adds them to a wallet that exists already, and the alarm PIN is a code word that the payment itself carries.

## Put it in your own wallet

```sh
npx rob-this-vault check <address>   # how much could a thief take from this wallet? Mainnet or testnet, public data only
npx rob-this-vault                   # rob a wallet on testnet, put the latch on it, try again (about 90 seconds)
npx rob-this-vault watch             # guard somebody's vault from this computer, without our service
npm install rob-this-vault           # the same in your app: the check, the latch and the vault
```

The game is one client of the vault. A wallet that already has a passkey can use the vault without it: [scripts/your-wallet.ts](scripts/your-wallet.ts) makes a vault, pays, queues, watches it from another device and freezes it with the paper code, in about 60 lines. The package comes from [sdk/](sdk); [its README](sdk/README.md) shows the check and the latch in code.

**Your wallet is built with Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit)?** Then the latch is two lines, and the hidden alarm is one more. [The example](examples/smart-account-kit) makes a wallet with the kit on testnet, robs it, adds both and robs it again (about a minute):

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

## Compared with other work

Many projects here ask what happens once somebody else can sign. This is what we read in their READMEs on 29 December 2026.

| Project | What it does about a thief who can sign | What is different here |
|---|---|---|
| [PullCord](https://github.com/orjinameh/Pullcord) | Delays large transfers, alerts through Telegram, and a rescue key freezes the stolen key and moves everything to a safe address | Its rescue key can empty the vault alone, and without that file nobody can pull the cord. Here the paper code can only freeze |
| [Vaultline](https://github.com/vickman787/vaultline) | A daily limit, a hold that guardians can cancel, and a second PIN that opens a decoy wallet | Its alarm locks the vault with a call of its own, which everyone can see on the ledger, and its off-phone key can withdraw everything alone. Here the alarm is inside the payment, the screen stays the same, and no single key can take everything |
| [DecoyKey](https://github.com/techAlhaji/DecoyKey) | A second passkey that locks the wallet while the payment looks successful | Its alarm is a transfer from the wallet to itself, which everyone can see on the ledger, and its normal passkey still pays. Here the wait and the limit hold for the real PIN too |
| [Countersign](https://github.com/DiegoPoveda01/countersign) | Two keys, approved destinations, a daily limit and a 24-hour wait with a veto, for exchanges and custodians. It has run on mainnet | This is for one person with one phone, who may be forced |
| [Stolen Key](https://github.com/VladimirRadev/stolen-key) | A daily limit on the everyday key, which it publishes for anyone to rob | Its owner key can do everything at once. Here no single key can |
| [Dialtone](https://github.com/edycutjong/dialtone) | Payments to new people wait, against phone scams | Its phone can still pay people on the list up to the cap, and alerts need an open page |
| [Mora](https://github.com/Jfash-cmd/mora) | The sender can undo a payment for a short time, against mistakes | An undo that belongs to the sender does not stop somebody who holds the sender's phone |
| [Veto402](https://github.com/MuhamadHamzah/Veto402) | Rules for what an AI agent may buy; it can also be added to an OpenZeppelin wallet | The latch is for people: a wait, a freeze and a rescue |
| [Tripwire](https://github.com/adidshaft/tripwire) | A daily limit, and a lock against broken signatures | It leaves stolen phones and leaked keys out |

[OpenZeppelin smart accounts](https://github.com/OpenZeppelin/stellar-contracts) provide the signers, rules and policies that the vault and the latch build on.

## What it uses from the 2026 Stellar stack

| Piece | Where |
|---|---|
| `soroban-sdk` 28.0.0 (September 2026) | [Cargo.toml](Cargo.toml), the vault and the passkey verifier |
| OpenZeppelin `stellar-accounts` 0.8.0 (October 2026) | [contracts/smart-vault](contracts/smart-vault) |
| Smart Account Kit 0.11.1 (December 2026) | [examples/smart-account-kit](examples/smart-account-kit): the latch and the hidden alarm in a wallet made with the kit |
| Reflector price feed (SEP-40) | [contracts/smart-vault/src/oracle.rs](contracts/smart-vault/src/oracle.rs): an allowance key pays only while the dollar token is worth about a dollar. Contract and testnet run only, not in the game |
| Protocol 30 `ml_dsa_65_verify` through `soroban-sdk` 30.1.0 (December 2026) | [contracts/hybrid-verifier](contracts/hybrid-verifier) |
| `stellar-cli` 30.1.0 (December 2026), pinned by digest | [scripts/Dockerfile](scripts/Dockerfile) |

**Why not `soroban-sdk` 30 everywhere?** The latest stable OpenZeppelin `stellar-accounts` (0.8.0) requires `^28`. Support for 30 exists only on OpenZeppelin's unreleased main branch, and a vault should not rest on unreleased code. Contracts built with 28 run on Protocol 30: every transaction linked here is from the live testnet.

What is new here: an alarm that travels inside an ordinary payment (we looked for another wallet that does this and found none), a code that can only freeze, and a recovery the stolen phone cannot veto after a panic. The timelock, the guardians, the daily cap and duress PINs are old ideas, and so is hiding a message in a random-looking number.

## Honest limits

- Unaudited, testnet only.
- The thief can still take the daily cap, every day, until the vault is frozen.
- If nobody notices the theft for the length of the delay, the queued transfer goes through.
- The owner key plus any one second factor (the recovery key or one guardian) is enough to defeat the vault.
- Whoever holds the recovery key, or two guardians, can take the vault if you have lost your phone and do not act first.
- The passkey verifier does not check the website origin on-chain.
- A guardian who approves without calling you can be tricked by a thief. The app asks for the call; it cannot check that it happened.
- The demo creates all the cards in one browser and shows them there. A real setup would create each guardian's key on the guardian's own device.
- Someone has to notice. Alerts depend on one small service, and so does the freeze after a hidden alarm, unless a helper has the page open or runs `npx rob-this-vault watch`. The service can be late or down, and so can the browser's push service. Alerts last 7 days unless the watch page is opened again.
- The app believes the server it reads the ledger from. When Stellar's own test server does not answer, a second one takes over, run by somebody else; we played the whole story with both of Stellar's data servers switched off. New vaults still need Stellar's test faucet.
- Alerts on an iPhone need the page on the Home Screen, which we have not tested.
- There is no mobile app and no mainnet fee sponsor. The demo is a web page that keeps testnet keys in the browser.

All single-key and two-key cases are in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## More

[AGENTS.md](AGENTS.md) (how to verify each claim) · [docs/SPEC.md](docs/SPEC.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/PROVENANCE.md](docs/PROVENANCE.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
