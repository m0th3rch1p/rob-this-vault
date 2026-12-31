# Provenance

What was built when, by whom, and on top of what.

## During the hackathon

Stellar Hacks: Full Orbit ran from 14 December 2026. Its deadline was moved from 29 December to 1 January 2027. The dates below come from the git history of the author's own development repository, where this work started before being given its own folder. That earlier history is private and is not part of this repository, so you cannot check these dates from here. Two of them left a trace on the public testnet:

- 22 December, 03:07 UTC: [the first version 1 contract code is uploaded](https://stellar.expert/explorer/testnet/tx/ea0485795562aab5466f3302c644fbab7de651506c9a257a722d024e1f6c48e2).
- 23 December, 03:32 UTC: [the passkey verifier that the vault still uses is uploaded](https://stellar.expert/explorer/testnet/tx/62f1f65e5c98890d10211b1e3bf4a5385016d7e0c1149cf2d748b6813248200a), by the same account.

| Date (2026) | Work |
|---|---|
| 21 December | First client code for the vault (signature preimage) |
| 22 December | First commit of the version 1 vault contracts, and the client that drives them |
| 27 December | Version 2: the specification, daily cap, delay queue, new veto rules, SDK and web app |
| 28 December | Post-quantum backup keys, closed-page alerts, the alarm PIN |
| 29 December | The latch, its proofs, and its runs on programs from mainnet. The alarm that hides inside a payment, and the guard that freezes the vault in time |
| 30 December | The place of the phone inside the same number, a hidden alarm on the main network, and the option for the Smart Account Kit |
| 31 December | The vault and the latch robbed on the main network, and a vault there that everybody may rob |

Version 2 starts from a copy of the version 1 vault contract and its client, both written in the week above. The daily cap, the delay queue, the narrowed owner permissions and the new veto rules are version 2.

## AI assistance

The code and documents were written with AI coding assistants (Claude), directed and reviewed by the author. There has been no independent review or audit.

## Third-party work

| Piece | Used for | Licence |
|---|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 | Signers, context rules, secp256r1 and WebAuthn verification | MIT |
| `soroban-sdk` 28.0.0 and 30.1.0, `stellar-cli` 30.1.0 | Contracts and builds | Apache-2.0 |
| `@noble/curves`, `@noble/hashes`, `@noble/ed25519`, `@noble/post-quantum`, `@noble/ciphers` | Keys, signatures and sealed messages in the client | MIT |
| RustCrypto `p256` | Signing in contract tests | Apache-2.0 or MIT |
| [Kani](https://github.com/model-checking/kani) | Proofs of the latch's rules | MIT or Apache-2.0 |
| Five wallet programs from mainnet, by other authors | Fetched by hash to test the latch on; not part of this repository | Not stated on the ledger |
| Preact | Web interface | MIT |
| uqr | Draws the code that a wallet app's camera reads | MIT |
| Archivo, Courier Prime (via Fontsource) | Self-hosted fonts | SIL OFL 1.1 |
| esbuild, TypeScript, tsx, Playwright | Build and test only | MIT or Apache-2.0 |

Exact versions are in `Cargo.lock` and `package-lock.json`.
