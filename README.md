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
| Buy a $10 coffee | Nothing. It is under the $15 daily cap, and that is the most an instant payment can cost | paid <!-- TX:Thief buys a $10 coffee -->[07309c67](https://stellar.expert/explorer/testnet/tx/07309c679b86d5c7132c79fbca7a5dbc345952ebf39696c0e1ffb480b62470aa)<!-- /TX --> |
| Send $85 at once | #134 ExceedsInstantCap | failed <!-- TX:Thief takes $85 -->[26a1dfb8](https://stellar.expert/explorer/testnet/tx/26a1dfb85879a65540d347807f4957c386c5479af771733e1b89050b74d839a8)<!-- /TX --> |
| Approve an allowance to drain later | #135 OwnerExternalCallBlocked: only `transfer` of the one token is allowed | failed <!-- TX:Thief approves an allowance -->[6176a687](https://stellar.expert/explorer/testnet/tx/6176a6874fa044b4f108a7918d171e5ffd708d45fa19b0e408a88fa4d96c3e38)<!-- /TX --> |
| Swap the guardians or raise the limit | Nothing changes yet: the vault has no instant function for it, so the thief can only queue a change that waits | queued <!-- TX:Thief queues new guardians -->[316fb302](https://stellar.expert/explorer/testnet/tx/316fb3020e0beeefcbd674ea9cc112e7dfd98317feefedd0e41e8f6ebb78a65a)<!-- /TX -->, <!-- TX:Thief queues a higher limit -->[8861a4c3](https://stellar.expert/explorer/testnet/tx/8861a4c3bc5ba5654042561b7dde1127fe934697226a66c56323dacd65fe42e4)<!-- /TX --> |
| Queue the $85 | The panic code empties the queue | queued <!-- TX:Thief queues the $85 -->[3a6c5128](https://stellar.expert/explorer/testnet/tx/3a6c5128153ae38334f57d1dc686dca516df21c0ce2fd2346b1b2e30103108ac)<!-- /TX -->, wiped <!-- TX:Victim enters the panic code -->[aa322c87](https://stellar.expert/explorer/testnet/tx/aa322c87e4fb62163341ecbf3b54b7ee199a33f179413338c870fd537d303af0)<!-- /TX --> |
| Queue the $85 and nobody reacts | Nothing. After the delay the thief collects it, and the demo lets you watch that happen | paid <!-- TX:After the delay the thief collects: this round is lost -->[b46f27a3](https://stellar.expert/explorer/testnet/tx/b46f27a3c412a56e02eddd6d822a42b28f154d94c4533b100f7f8c88ce5d71ee)<!-- /TX --> |
| Veto the victim's recovery after the panic | #137 SoloVetoBlocked | failed <!-- TX:Thief tries to veto the recovery -->[78fc53d7](https://stellar.expert/explorer/testnet/tx/78fc53d73f7b0bc5e1d0e20bd9afc8d72f176dfa15a3688917f016c6c569d35a)<!-- /TX --> |
| Spend from the frozen vault | #107 Frozen | failed <!-- TX:Thief spends while frozen -->[bf30a30b](https://stellar.expert/explorer/testnet/tx/bf30a30b74b336b03902f1e25c481a0a48b824ad5b10bf1bf9afc03ec458258d)<!-- /TX --> |
| Sign payments now and send them after the victim unfreezes | Every signature covers a random value that changes at each freeze and unfreeze, so the old ones no longer verify | refused in simulation; a fresh signature works <!-- TX:A fresh signature for the same transfer works -->[4c789b6e](https://stellar.expert/explorer/testnet/tx/4c789b6e809099f33cd5c5fe992a5eec3f3af0bb2e289cf6357896b43893b364)<!-- /TX --> |
| Keep using the old phone after recovery | The old key is revoked for good | recovered <!-- TX:Recovery finishes -->[60a379fb](https://stellar.expert/explorer/testnet/tx/60a379fb8d693fcbf1828d30f981b634191d922535d914e0e4476b0b83e3c6b5)<!-- /TX -->; the old key is then refused in simulation |

"Failed" links open a transaction that reached the ledger and was rejected by the contract. "Refused in simulation" means the network rejected the call before it reached the ledger, so there is no hash to link. All 46 recorded steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); `./demo.sh testnet` repeats them with new vaults. The story was also played [on a physical Android phone with a real passkey](docs/DEPLOYMENT.md#the-same-story-on-a-physical-phone).

In the demo, one browser holds every key and you act each person in turn. In real use the recovery key, the guardians and the panic code would be in other hands.

Demo delays are short (queued transfer about 10 minutes, recovery about 1 minute) and the app labels them. A production vault uses about 24 and 48 hours.

**Watch link.** A delay only helps if someone notices. The vault owner can give a sister or friend a read-only link that shows what is waiting to leave and how long is left. If that person also has the panic code, they can freeze the vault from there. The link itself holds no key.

## Contracts and evidence

Filled from `testnet-deployment.json` by `scripts/render-evidence.mjs`; nothing here is typed by hand. Full run in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

<!-- BEGIN:evidence-contracts -->
| Contract | Id or wasm hash | Transaction |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | - |
| passkey verifier | [`CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW`](https://stellar.expert/explorer/testnet/contract/CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW) | - |
| P-256 verifier | [`CCLQARE4JWWELWUDPVFEVL6GCFUX53MA7CQ6RPDMDVGNORW3YUY4PVDN`](https://stellar.expert/explorer/testnet/contract/CCLQARE4JWWELWUDPVFEVL6GCFUX53MA7CQ6RPDMDVGNORW3YUY4PVDN) | - |
| test dollar (USDC) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | - |
| vault: demo | [`CAODXFXBC5KT2HVWYC3WF5756USDZ6UHKB6WEZXPV36QLHFL6FQIMRSZ`](https://stellar.expert/explorer/testnet/contract/CAODXFXBC5KT2HVWYC3WF5756USDZ6UHKB6WEZXPV36QLHFL6FQIMRSZ) | - |
| vault: production | [`CBZKL4E53VLZF3NJTDVPXQACU57DJ4RJP2MC4Q67X6XOUTJ2Y3B2AUSU`](https://stellar.expert/explorer/testnet/contract/CBZKL4E53VLZF3NJTDVPXQACU57DJ4RJP2MC4Q67X6XOUTJ2Y3B2AUSU) | - |
<!-- END:evidence-contracts -->

## How it fits together

```mermaid
flowchart LR
  P["Phone (owner key)"] --> W["web app + sdk"]
  D["Other device (panic code)"] --> W
  R["Recovery key or 2 guardians"] --> W
  W --> S["Fee sponsor"] --> N["Stellar testnet"]
  N --> V["Smart vault: __check_auth"]
  V --> X["Verifier contracts (P-256, passkey)"]
  V --> T["Test USDC token"]
```

The vault uses OpenZeppelin [`stellar-accounts`](https://github.com/OpenZeppelin/stellar-contracts) for signers, context rules and signature verification. Its own `__check_auth` then only narrows what each rule may do; it never allows something OpenZeppelin refused. There is no admin key and no upgrade entry point.

## Who it is for

People who keep savings in dollars on a phone, in places where a phone can be snatched while it is unlocked. Once the thief holds an unlocked phone, a wallet that trusts one signature has nothing left to check.

- **The problem is real.** In Nairobi, people are mugged for their smartphones every 10 minutes, according to Kenya's Directorate of Criminal Investigations, and stolen phones are first used to take online loans and withdraw mobile money ([Institute for Security Studies, May 2024](https://issafrica.org/enactafrica/enact-observer/cellphones-for-a-steal-kenyans-robbed-to-supply-east-africa)). That report is about mobile money, not crypto wallets; dollars in a self-custody wallet add one more thing to take, with no bank to call.
- **The idea is already accepted elsewhere.** Apple's [Stolen Device Protection](https://support.apple.com/120340) makes some security changes on an iPhone wait an hour. This vault applies a delay to the money itself, and the contract enforces it whatever the phone does.

## Compared with other work

- [Mora](https://github.com/Jfash-cmd/mora), also a Full Orbit entry, holds a payment for a short window in which the sender can undo it. As we read it, it is aimed at mistakes and lookalike addresses; the undo belongs to the sender, so it is not a defence against someone who is using the sender's phone.
- [Tripwire](https://github.com/adidshaft/tripwire) protects a smart account against broken elliptic-curve signatures and has its own daily limit and lock. Its README lists stolen phones and leaked keys among the things it does not address.
- [OpenZeppelin smart accounts](https://github.com/OpenZeppelin/stellar-contracts) provide signers, rules and policies. This project builds on them and adds the delay queue, the panic wipe and the veto rule.

## What it uses from the 2026 Stellar stack

| Piece | Where |
|---|---|
| `soroban-sdk` 28.0.0 (September 2026) | [Cargo.toml](Cargo.toml), all three contracts |
| OpenZeppelin `stellar-accounts` 0.8.0 (October 2026) | [contracts/smart-vault](contracts/smart-vault) |
| `stellar-cli` 30.1.0 (December 2026), pinned by digest | [scripts/Dockerfile](scripts/Dockerfile) |

**Why not `soroban-sdk` 30?** The latest stable OpenZeppelin `stellar-accounts` (0.8.0) requires `^28`. Support for 30 exists only on OpenZeppelin's unreleased main branch, and a vault should not rest on unreleased code. Contracts built with 28 run on Protocol 30: every transaction linked here is from the live testnet.

Signature verification uses secp256r1, which is older than 2026. What is new here is the set of rules, not a new protocol primitive.

## Honest limits

- Unaudited, testnet only.
- The thief can still take the daily cap, every day, until the vault is frozen.
- If nobody notices the theft for the length of the delay, the queued transfer goes through.
- The owner key plus any one second factor (the recovery key or one guardian) is enough to defeat the vault.
- Whoever holds the recovery key, or two guardians, can take the vault if you have lost your phone and do not act first.
- The passkey verifier does not check the website origin on-chain.
- Someone has to notice. The watch page warns a person you trust, but only while it is open; there is no push service.

All single-key and two-key cases are in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## Not finished

- No security audit and no mainnet deployment.
- No push alerts: the watch page works only while it is open.
- No native mobile app in this repository; the demo is a web page that keeps testnet keys in the browser.
- No mainnet fee sponsor.

## More

[AGENTS.md](AGENTS.md) (how to verify each claim) · [docs/SPEC.md](docs/SPEC.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/PROVENANCE.md](docs/PROVENANCE.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · Licence: [Apache-2.0](LICENSE)
