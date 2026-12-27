# Rob This Vault

**A thief has your unlocked phone and can sign. Your savings still don't move.**

Live demo: <!-- FILL:live-url -->not yet published

A Soroban smart account on Stellar **testnet** with a web game around it: you create a vault, play the thief who holds the phone, then play the victim. **Unaudited. Do not put real money in it.**

## Run it

```sh
./demo.sh
```

Open <http://localhost:8788>. Needs Node 22.12 or newer and an internet connection. No accounts, no secrets, no XLM of your own. Other modes: `./demo.sh testnet` (the same story in a terminal), `./demo.sh contracts` (contract checks, needs Docker), `./demo.sh --smoke`.

## Three mechanisms

1. **Capped spending with a delay.** The phone alone can pay up to a daily cap. Anything bigger, and any change that would weaken the vault, is queued and waits about 24 hours.
2. **A panic code.** 28 characters you can keep on paper and type on another device, next to the vault address. It names a freeze-only key: it freezes the vault and empties the queue, and it cannot move money.
3. **Recovery the thief cannot veto.** A recovery key or 2 of 3 guardians move the vault to a new phone. After a panic freeze, the old phone alone cannot stop them.

| The thief tries | What stops it | Proof |
|---|---|---|
| Buy a $10 coffee | Nothing. It is under the $15 daily cap, and that is the most an instant payment can cost | ledger transaction |
| Send $85 at once | #134 ExceedsInstantCap | refusal |
| Approve an allowance to drain later | #135 OwnerExternalCallBlocked: only `transfer` of the one token is allowed | refusal |
| Swap the guardians or raise the limit | Nothing changes yet: the vault has no instant function for it, so the thief can only queue a change that waits | queue transaction |
| Queue the $85 | The panic code empties the queue | queue and freeze transactions |
| Queue the $85 and nobody reacts | Nothing. After the delay the thief collects it, and the demo lets you watch that happen | ledger transaction |
| Veto the victim's recovery after the panic | #137 SoloVetoBlocked | refusal |
| Spend from the frozen vault | #107 Frozen | refusal |
| Sign payments now and send them after the victim unfreezes | Every signature covers a random value that changes at each freeze and unfreeze, so the old ones no longer verify | refusal |
| Keep using the old phone after recovery | The old key is revoked for good | refusal |

"Refusal" means the contract rejected the call. Where the app can, it also submits the refused call so that it shows as a failed transaction; otherwise the proof is the network's simulation, which has no hash. The evidence table says which. Run `./demo.sh testnet` to reproduce the story.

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
