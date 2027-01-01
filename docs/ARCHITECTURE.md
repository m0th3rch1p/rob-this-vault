# How it fits together

```mermaid
flowchart LR
  subgraph you["Your phone: trusted until somebody takes it"]
    P["Phone (owner key)"] --> W["web app + sdk"]
  end
  subgraph others["Other people and devices: each can do only its part"]
    D["Other device (panic code)"]
    R["Recovery key or 2 guardians"]
  end
  subgraph ours["Our services: can stop working, cannot move money"]
    A["Alert service"]
    S["Fee sponsor"]
  end
  subgraph ledger["Stellar: the only place where rules are enforced"]
    V["Smart vault: __check_auth"] --> X["Verifier contracts (P-256, passkey, ML-DSA-65)"]
    V --> T["Test USDC token"]
  end
  D --> W
  R --> W
  W --> S --> V
  V -. "read every 20 s" .-> A -. "push" .-> D
  A -. "a freeze signed in advance" .-> V
```

Each box is a trust boundary: what crosses one is checked again on the other side. Only the last box decides about money. The most that the alert service could misuse is the freeze signed in advance, and that can only stop payments.

The vault uses OpenZeppelin [`stellar-accounts`](https://github.com/OpenZeppelin/stellar-contracts) for signers, context rules and signature verification. Its own `__check_auth` then only narrows what each rule may do; it never allows something OpenZeppelin refused. There is no admin key and no upgrade entry point.

## Other wallets

A wallet that only hides the alarm uses none of the contracts above. It changes one number in what it signs anyway ([hidden-alarm.ts](../sdk/src/hidden-alarm.ts)). The helper's page finds that number on the public ledger: for an ordinary account in Horizon, for a smart wallet through the events of the tokens that it sends ([calls.ts](../sdk/src/calls.ts)). The alert service listens to such wallets in a part of its own, with its own storage and its own limits, so that they can never hold up the guard of a vault ([push/src/calls.ts](../push/src/calls.ts)).

## A quantum computer is just another thief

The vault already assumes that someone else can sign with the phone's key, whether they grabbed the phone or computed the key: they get the daily cap, and the rest waits. That only holds if the keys that take the vault back cannot be computed too. So the recovery key, the guardians and the panic code sign with **ML-DSA-65**, the post-quantum signature that Protocol 30 added. The phone keeps P-256, because that is what passkeys and phone security chips offer today. Stellar's own transactions and validators still use Ed25519.

## What it is built with

| Piece | Where |
|---|---|
| `soroban-sdk` 28.0.0 (September 2026) | [Cargo.toml](../Cargo.toml), the vault and the passkey verifier |
| OpenZeppelin `stellar-accounts` 0.8.0 (October 2026) | [contracts/smart-vault](../contracts/smart-vault) |
| Smart Account Kit 0.11.1 (December 2026) | [examples/smart-account-kit](../examples/smart-account-kit): the latch and the hidden alarm in a wallet made with the kit, and a patch for the option that the kit lacks |
| Passkey Kit 0.20.1 (November 2026) | [examples/passkey-kit](../examples/passkey-kit): the hidden alarm in a wallet made with the kit, as it is |
| Stellar SDK for JavaScript 16.4.1 | [examples/ordinary-account](../examples/ordinary-account): the hidden alarm in an account without any contract |
| Stellar Wallets Kit 2.8.0 (October 2026) | [examples/wallets-kit](../examples/wallets-kit): an alarm PIN in front of every wallet that an app asks to sign |
| Varial 5.55.0, before: Freighter (December 2026) | [examples/varial](../examples/varial): our patch that gives Stellar's own browser wallet an alarm password |
| Reflector price feed (SEP-40) | [contracts/smart-vault/src/oracle.rs](../contracts/smart-vault/src/oracle.rs): an allowance key pays only while the dollar token is worth about a dollar. Contract and testnet run only, not in the game |
| Protocol 30 `ml_dsa_65_verify` through `soroban-sdk` 30.1.0 (December 2026) | [contracts/hybrid-verifier](../contracts/hybrid-verifier) |
| `stellar-cli` 30.1.0 (December 2026), pinned by digest | [scripts/Dockerfile](../scripts/Dockerfile) |

**Why does the page not use Stellar's SDK?** The SDK alone is about 175 KB, compressed. Our whole page is about 120 KB, and a helper may open it on a slow phone while somebody is being robbed. So [xdr.ts](../sdk/src/xdr.ts) and [tx.ts](../sdk/src/tx.ts) read and write the part of Stellar's format that we need. A hand-written layer needs a judge from outside, and that is the SDK: [sdk/compare](../sdk/compare) holds ours against it on every push, with random values of every kind that it knows.

**Why not `soroban-sdk` 30 everywhere?** The latest stable OpenZeppelin `stellar-accounts` (0.8.0) requires `^28`. Support for 30 exists only on OpenZeppelin's unreleased main branch, and a vault should not rest on unreleased code. Contracts built with 28 run on Protocol 30: every transaction linked here is from the live testnet.
