# Rob This Vault

**A thief has your unlocked phone and can sign. Your savings still don't move.**

Live demo: <https://maweng-orbit.binasta.workers.dev>

A Soroban smart account on Stellar **testnet** with a web game around it: you create a vault, play the thief who holds the phone, then play the victim. **Unaudited. Do not put real money in it.**

## Run it

```sh
./demo.sh
```

Open <http://localhost:8788>. Needs Node 22.12 or newer and an internet connection. No accounts, no secrets, no XLM of your own. Other modes: `./demo.sh testnet` (the same story in a terminal), `./demo.sh contracts` (contract checks, needs Docker), `./demo.sh --smoke`.

| You are the thief | The panic code | The end |
|---|---|---|
| ![The thief tries to take $85 and the vault refuses](docs/images/refused.png) | ![The vault is frozen and the queued theft is wiped](docs/images/frozen.png) | ![The thief got $10, the owner kept $90](docs/images/ending.png) |

Screens from a real run on testnet.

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

In the demo, one browser holds every key and you act each person in turn. In real use the recovery key, the guardians and the panic code would be in other hands.

Demo delays are short (queued transfer about 10 minutes, recovery about 1 minute) and the app labels them. A production vault uses about 24 and 48 hours.

**Watch link.** A delay only helps if someone notices. The vault owner can give a sister or friend a read-only link that shows what is waiting to leave and how long is left. If that person also has the panic code, they can freeze the vault from there. The link itself holds no key.

**Alerts with the page closed.** That person can also turn on alerts. A small service ([push/](push)) checks the vault about every 20 seconds and sends a notification through the browser's own push service, even when the page is closed. No app, no account, no phone number. In our two tests the alert arrived 5 and 13 seconds after the theft was queued; `npm run test:push -w web` repeats it.

## Contracts and evidence

Filled from `testnet-deployment.json` by `scripts/render-evidence.mjs`; nothing here is typed by hand. Full run in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

<!-- BEGIN:evidence-contracts -->
| Contract | Id or wasm hash | Transaction |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | - |
| passkey verifier | [`CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW`](https://stellar.expert/explorer/testnet/contract/CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW) | - |
| software key verifier (P-256 and ML-DSA-65) | [`CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4`](https://stellar.expert/explorer/testnet/contract/CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4) | [2512b62b](https://stellar.expert/explorer/testnet/tx/2512b62b9b14170a47212c2127a310f9ded81f529b0e1e2d81c97d9f3ee7b862) |
| test dollar (USDC) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | - |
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
  V -. "read every 20 s" .-> P["Alert service"] -. "push" .-> D
  W --> S["Fee sponsor"] --> N["Stellar testnet"]
  N --> V["Smart vault: __check_auth"]
  V --> X["Verifier contracts (P-256, passkey, ML-DSA-65)"]
  V --> T["Test USDC token"]
```

The vault uses OpenZeppelin [`stellar-accounts`](https://github.com/OpenZeppelin/stellar-contracts) for signers, context rules and signature verification. Its own `__check_auth` then only narrows what each rule may do; it never allows something OpenZeppelin refused. There is no admin key and no upgrade entry point.

## Who it is for

People who keep savings in dollars on a phone, in places where a phone can be snatched while it is unlocked. Once the thief holds an unlocked phone, a wallet that trusts one signature has nothing left to check.

- **The problem is real.** In Nairobi, people are mugged for their smartphones every 10 minutes, according to Kenya's Directorate of Criminal Investigations, and stolen phones are first used to take online loans and withdraw mobile money ([Institute for Security Studies, May 2024](https://issafrica.org/enactafrica/enact-observer/cellphones-for-a-steal-kenyans-robbed-to-supply-east-africa)). That report is about mobile money, not crypto wallets; dollars in a self-custody wallet add one more thing to take, with no bank to call.
- **The idea is already accepted elsewhere.** Apple's [Stolen Device Protection](https://support.apple.com/120340) makes some security changes on an iPhone wait an hour. This vault applies a delay to the money itself, and the contract enforces it whatever the phone does.

## Compared with other work

- [PullCord](https://github.com/orjinameh/Pullcord), also a Full Orbit entry, is the closest to this one: it also delays large transfers and freezes a stolen key. Both projects send alerts (theirs through Telegram) and both use Protocol 30's post-quantum signatures. The main difference is what the backup key can do. As its README says, whoever gets the rescue key file can empty the vault with it alone, and without that file there is no recovery. Here the panic code can only freeze, never move money, and a recovery key or 2 of 3 guardians can bring the vault back.
- [Mora](https://github.com/Jfash-cmd/mora), also a Full Orbit entry, holds a payment for a short window in which the sender can undo it. As we read it, it is aimed at mistakes and lookalike addresses; the undo belongs to the sender, so it is not a defence against someone who is using the sender's phone.
- [Tripwire](https://github.com/adidshaft/tripwire) protects a smart account against broken elliptic-curve signatures and has its own daily limit and lock. Its README lists stolen phones and leaked keys among the things it does not address.
- [OpenZeppelin smart accounts](https://github.com/OpenZeppelin/stellar-contracts) provide signers, rules and policies. This project builds on them and adds the delay queue, the panic wipe and the veto rule.

## What it uses from the 2026 Stellar stack

| Piece | Where |
|---|---|
| `soroban-sdk` 28.0.0 (September 2026) | [Cargo.toml](Cargo.toml), the vault and the passkey verifier |
| OpenZeppelin `stellar-accounts` 0.8.0 (October 2026) | [contracts/smart-vault](contracts/smart-vault) |
| Protocol 30 `ml_dsa_65_verify` through `soroban-sdk` 30.1.0 (December 2026) | [contracts/hybrid-verifier](contracts/hybrid-verifier) |
| `stellar-cli` 30.1.0 (December 2026), pinned by digest | [scripts/Dockerfile](scripts/Dockerfile) |

**Why not `soroban-sdk` 30 everywhere?** The latest stable OpenZeppelin `stellar-accounts` (0.8.0) requires `^28`. Support for 30 exists only on OpenZeppelin's unreleased main branch, and a vault should not rest on unreleased code. Contracts built with 28 run on Protocol 30: every transaction linked here is from the live testnet.

The timelock, the guardians and the daily cap are old ideas. What is new here is the set of rules, and treating a quantum computer as one more thief.

## Honest limits

- Unaudited, testnet only.
- The thief can still take the daily cap, every day, until the vault is frozen.
- If nobody notices the theft for the length of the delay, the queued transfer goes through.
- The owner key plus any one second factor (the recovery key or one guardian) is enough to defeat the vault.
- Whoever holds the recovery key, or two guardians, can take the vault if you have lost your phone and do not act first.
- The passkey verifier does not check the website origin on-chain.
- Someone has to notice. Alerts depend on one small service and on the browser's push service, and either can be late or down. They last 7 days unless the watch page is opened again.

All single-key and two-key cases are in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## Not finished

- No security audit and no mainnet deployment.
- Alerts have been tested in Chrome on a computer. On an iPhone they need the page on the Home Screen, which we have not tested.
- No native mobile app in this repository; the demo is a web page that keeps testnet keys in the browser.
- No mainnet fee sponsor.

## More

[AGENTS.md](AGENTS.md) (how to verify each claim) · [docs/SPEC.md](docs/SPEC.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/PROVENANCE.md](docs/PROVENANCE.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
