# Guide for judges and coding agents

Unaudited contracts. Interactive vaults run on Stellar testnet; [two vaults, a latched Smart Account Kit wallet, and real XLM/USDC covert transfers](docs/DEPLOYMENT.md#robbed-on-the-main-network) are live on Stellar mainnet. Zero secrets or environment variables are needed to run any command below from the repository root.

## Commands

| Command | Needs | What success looks like | Time |
|---|---|---|---|
| `./demo.sh` | Node 22.12+ | Prints `Rob This Vault: http://localhost:8788` and serves the built SPA | < 1 min first run (includes `npm ci`) |
| `./demo.sh --smoke` | Node 22.12+ | `Smoke test passed: HTTP 200 on port 8788.` | ~25 s with install |
| `npm ci && npm run typecheck && npm run lint && npm test` | Node 22.12+ | Exit code 0 across all workspaces (521 tests) | ~4 min after install |
| `npx rob-this-vault` | Node 20.19+, internet | Decodes mainnet distress payment (`Help!`), simulates 4 drain attempts against the live mainnet vault (each `REFUSED`), then runs an 8-step testnet robbery & latch sequence with explorer links | ~100 s |
| `npx rob-this-vault check <address>` | Node 20.19+, internet | Audits single-key immediate drain exposure from public ledger state | seconds |
| `npx rob-this-vault watch` | Node 20.19+, internet | Watches a vault or wallet URL; prints incoming alerts and broadcasts pre-signed freezes before timelock expiry | continuous |
| `./demo.sh watch` | Node 22.12+, internet | Local repo equivalent; prints `CALL FOR HELP` + decrypted GPS coordinates for any watched `G...` or `C...` wallet | continuous |
| `npm ci`, then `cd sdk/compare && npm install && npm test` | Node 22.12+ | `pass 9`, `fail 0`: differential fuzzing of our zero-dependency XDR codec against `@stellar/stellar-sdk` | seconds after install |
| `cd examples/smart-account-kit && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.` with testnet explorer links | ~1 min after install |
| `cd examples/passkey-kit && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.` with testnet explorer links | < 1 min after install |
| `cd examples/ordinary-account && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.` with testnet explorer links | ~20 s after install |
| `./demo.sh verify` | Node, internet | `67 passed, 0 failed`: independently verifies all recorded mainnet & testnet transactions, WASM hashes, timelocks, and ML-DSA-65 keys | ~20 s |
| Open [`/#proof`](https://rob-this-vault.blackcat.co.ke/#proof) (or `http://localhost:8788/#proof`) | Browser, internet | `Everything we claim here is on the ledger.` — runs the same 67 live RPC/Horizon checks client-side | ~30 s |
| `./demo.sh testnet` | Node, internet | Deploys and executes the full end-to-end vault robbery and recovery on testnet | several minutes (waits for real ledgers) |
| `./demo.sh contracts` | Docker | `cargo fmt`, `clippy`, 172 contract unit tests, reproducible WASM builds, and size checks | ~10 min first run (builds toolchain image) |
| `./demo.sh prove` | Docker | `7 successfully verified harnesses, 0 failures` (Kani CBMC formal proofs) | < 1 min after initial ~8 min / 3 GB image build |
| `node scripts/check-repo.mjs --release` | Node | `Repository checks passed (release).` | seconds |

Browser tests drive real headless browsers via `playwright-core`, auto-detecting Chrome, Chromium, Edge, or Brave on Linux/macOS (or `npx playwright-core install chromium`). Very long `TMPDIR` paths can exceed Chromium's Unix domain socket limit; set a short `TMPDIR` if launch fails. To run cross-browser suites in WebKit and Firefox: `npx playwright-core install webkit firefox`, then `TEST_BROWSER=webkit npm test -w web` or `TEST_BROWSER=firefox npm test -w web`.

If port 8788 is occupied, run `PORT=8790 ./demo.sh`. Live testnet scripts rely on Friendbot and public Soroban RPC endpoints; retry once on transient RPC timeouts.

## Repository map

| Path | Contents |
|---|---|
| `contracts/smart-vault` | Standalone Soroban smart-account vault: `__check_auth`, daily cap, timelock queue, panic freeze, guardian recovery |
| `contracts/latch` | Attachable policy contract for existing OpenZeppelin smart accounts; `src/rules.rs` isolates accounting invariants proved in `proofs/` |
| `contracts/hybrid-verifier` | Dual P-256 + Protocol 30 `ml_dsa_65_verify` post-quantum verifier (`soroban-sdk 30.1` workspace) |
| `contracts/webauthn-verifier` | On-chain WebAuthn passkey signature verifier |
| `contracts/p256-verifier` | Standalone secp256r1 verifier |
| `sdk/` | Zero-Stellar-SDK TypeScript implementation (XDR, Soroban RPC, Horizon, WebAuthn passkeys, covert nonce/muxed codec, vault & latch clients, CLI); packaged by `scripts/pack.mjs` and verified by `scripts/pack-test.mjs` & `sdk/compare` |
| `web/` | Preact single-page interactive demo & verifier (`web/dist`) |
| `push/` | Cloudflare Worker delivering closed-page Web Push notifications, Telegram ringing, and non-custodial pre-signed dead-man freezes (`src/calls.ts` monitors arbitrary external wallets) |
| `people/` | Blind distinguishability & user-feedback web study (`/#spot` companion) |
| `examples/smart-account-kit` | Latch + covert duress nonce integration with Stellar Smart Account Kit (`kit-nonce.patch` adds 1-line nonce injection) |
| `examples/passkey-kit` | Covert duress nonce integration with unmodified Passkey Kit |
| `examples/ordinary-account` | Covert duress signaling from classic `G...` accounts using `@stellar/stellar-sdk` and `M...` muxed IDs |
| `examples/wallets-kit` | `withAlarm` drop-in wrapper for Stellar Wallets Kit, tested with unmodified Varial, xBull, and Albedo |
| `examples/varial` | Client-side duress password patch for Varial (formerly Freighter) + unmodified Varial mainnet/testnet runners |
| `scripts/` | Reproducible Docker builds (`verify.sh`), live runners (`testnet.ts`, `rescue.ts`, `allowance.ts`, `forced.ts`, `robberies.ts`, `demands.ts`, `mainnet.ts`, `mainnet-vault.ts`, `latch.ts`, `any-wallet.ts`), 780-feature classifier (`guess.ts`), Horizon bucket-list census (`census.ts`), mainnet state cloning (`copies.ts`), `cargo-mutants` runner (`mutants.sh`), Kani runner (`prove.sh`), and evidence/hygiene checks (`checks.ts`, `render-evidence.mjs`, `check-repo.mjs`) |
| `docs/` | [WHO-NEEDS-THIS](docs/WHO-NEEDS-THIS.md), [ALARM-PIN](docs/ALARM-PIN.md), [HIDDEN-ALARM](docs/HIDDEN-ALARM.md), [STOLEN-PHONE](docs/STOLEN-PHONE.md), [LATCH](docs/LATCH.md), [TESTING](docs/TESTING.md), [SCANNER](docs/SCANNER.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [SPEC](docs/SPEC.md), [THREAT-MODEL](docs/THREAT-MODEL.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [COMPARISON](docs/COMPARISON.md), [PROVENANCE](docs/PROVENANCE.md) |
| `testnet-deployment.json` | Machine-readable ledger record powering auto-rendered documentation tables and `./demo.sh verify` |

## Verify each claim

| Claim | How to check |
|---|---|
| Single owner signature cannot spend above the daily cap without waiting | `__check_auth` in `contracts/smart-vault/src/auth.rs`; testnet refused $85 transfer (`#134`) |
| Owner key cannot bypass caps via `approve` allowances or arbitrary contract calls | Testnet refused `approve` step (`#135`) |
| Security-critical config changes enforce the same timelock | Public entrypoints in `contracts/smart-vault/src/lib.rs` expose zero instant setters for guardians, recovery key, or cap increases |
| Queued transfers cannot execute early or after cancellation | Testnet second-vault assertions (`#114`, `#138`) |
| Panic freeze atomically clears the timelock queue | Inspect `get_queue` after the queued-then-frozen steps |
| Compromised phone key cannot solo-veto recovery after a panic freeze | Testnet refused veto (`#137`) |
| Recovery keys use Protocol 30 post-quantum ML-DSA-65 | `ml_dsa_65_verify` in `contracts/hybrid-verifier/src/lib.rs`; `get_config` backup keys prefixed `04ffff…`; corrupted-signature rejection test |
| Panic key has zero transfer authority | Testnet second-vault unauthorized transfer rejection |
| Web Push alerts arrive with the page closed | `npm run build && npm run test:push -w web` (real Chromium, real push service, real testnet queued drain) |
| Watcher detects covert alerts from any `G...` or `C...` wallet | `npm run build && npm run test:calls -w web`; `sdk/test/calls.test.ts`, `push/test/calls.test.ts`, `web/test/calls.test.ts` |
| Direct wallet transfers bypassing the PIN UI trigger `"Used without a PIN"` | `npm run test:send -w web`; `./demo.sh verify` checks live mainnet transfers; `sdk/test/calls.test.ts` |
| Daily cap holds across arbitrary attack orderings | Property tests in `contracts/smart-vault/src/tests_random.rs`; 100 live testnet vaults in `testnet-robberies.json` verified by `./demo.sh verify` |
| Recovery succeeds from a clean replacement device | `npx tsx scripts/rescue.ts`; `npm run test:rescue -w web` (5 isolated browser profiles); `sdk/test/rescue.test.ts` |
| Phone-only freeze cannot self-unfreeze; allowance key enforces Reflector oracle cap | `npx tsx scripts/allowance.ts`; `contracts/smart-vault/src/test.rs` |
| Victim UI is pixel-identical under normal and duress PINs | `sdk/test/forced.test.ts`, `web/test/forced.test.ts`, and `npm run test:forced -w web` |
| No difference found between duress and normal transactions on the public ledger without `alarmKey` | `./demo.sh verify` re-runs the 780-feature classifier (`scripts/guess.ts`) across 180 testnet transfers (`109/180` vs. `56–115` random baseline; `180/180` with key); `sdk/test/hidden-alarm.test.ts` |
| Encrypted 39-bit location decodes accurately across the globe | `./demo.sh verify` checks every recorded alert; `sdk/test/place.test.ts` (20,000 random global coordinates) |
| Covert duress alerts work on Stellar mainnet in unmodified third-party wallets | `./demo.sh verify` decodes `mainnet-alarm.json` and `mainnet-payments.json` (real XLM + Circle USDC in unmodified Varial) |
| Vault and latch hold live on Stellar mainnet | `npx rob-this-vault`, `/#rob`, and `./demo.sh verify` simulate attacks on the live vault and check `mainnet-robbery.json` |
| Push guard Worker auto-freezes before timelock maturity without holding keys | `npx tsx push/test/live-guard.ts`; `push/test/guard.test.ts`; CLI fallback via `npx rob-this-vault watch` |
| With no watcher configured, duress PIN triggers immediate on-chain freeze | `npx tsx scripts/forced.ts` |
| Client survives primary Stellar testnet RPC/Horizon outages via fallback endpoints | `WITHOUT=soroban-testnet.stellar.org,horizon-testnet.stellar.org node --import tsx web/test/live.ts browser`; `sdk/test/spare.test.ts` |
| Freezing signer identity is derived directly from ledger state | `sdk/src/who-froze.ts`, `sdk/test/who-froze.test.ts` |
| Exposure checker never understates single-key drain risk | `sdk/src/exposure.ts`, `sdk/src/smart-account.ts`, and `/#check` |
| Covert nonce works across 12 unmodified mainnet smart-wallet WASM builds | `npx tsx scripts/any-wallet.ts` and `./demo.sh verify` |
| 15,512 of 15,535 decoded mainnet smart wallets allow single-key full drains | `npx tsx scripts/census.ts` (verifies 5 GB Horizon archive bucket hashes); `mainnet-census.json` |
| Latch works on exact mainnet wallet WASM binaries (including coexisting policies) | `node scripts/programs.mjs`, `./demo.sh contracts`, and `npx tsx scripts/latch.ts --beside` |
| Latch protects state-cloned copies of live mainnet smart wallets | `npx tsx scripts/copies.ts` (`127/130` protected in Soroban test host); `contracts/latch/src/test/copies.rs` |
| Official Stellar kits & wallets integrate cleanly | `examples/smart-account-kit` (703 upstream tests pass with patch), `examples/passkey-kit`, `examples/ordinary-account`, `examples/wallets-kit`, and `examples/varial` (4,598 upstream tests pass) |
| Latch accounting never exceeds the rolling 24h cap or leaks while frozen | `./demo.sh prove` (`contracts/latch/proofs/src/lib.rs`) |
| Mutation testing catches 538/540 viable contract mutants (98% line coverage) | `scripts/mutants.sh` and `scripts/coverage.sh` |
| Completed recovery permanently revokes the compromised key | `is_revoked(old_pk)` on-chain check |
| Mainnet WASM hashes match this repository byte-for-byte | `scripts/verify.sh` in CI + 4 independent `sv.blocksmith.co` reports linked in `README.md` |
| Zero admin keys or upgrade backdoors | Inspect `contracts/*/src/*.rs` for `upgrade` / `admin` |

Inspect any deployed vault directly with `stellar-cli`:

```sh
stellar contract invoke --network testnet --source-account <any funded key> --id <vault id> --send no -- get_config
```

## Rules for coding agents

- Treat [docs/SPEC.md](docs/SPEC.md) and `sdk/src/engine-types.ts` as frozen public contracts unless explicitly instructed otherwise.
- Never hardcode transaction hashes or contract IDs in prose — render them from JSON artifacts via `node scripts/render-evidence.mjs`.
- Never commit private keys, seeds, or personal paths. `scripts/mainnet.ts` and `scripts/mainnet-vault.ts` are the only automated mainnet scripts.
