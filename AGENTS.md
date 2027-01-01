# Guide for judges and coding agents

Unaudited. The page works on testnet; [two vaults and a wallet](docs/DEPLOYMENT.md#robbed-on-the-main-network) are on the main network. No secrets are needed for anything on this page. Run commands from the repository root.

## Commands

| Command | Needs | What success looks like | Time |
|---|---|---|---|
| `./demo.sh` | Node 22.12+ | `Rob This Vault: http://localhost:8788` and the page loads | under 1 minute on the first run, including the install |
| `./demo.sh --smoke` | Node 22.12+ | `Smoke test passed: HTTP 200 on port 8788.` | about 25 s with the install |
| `npm ci && npm run typecheck && npm run lint && npm test` | Node 22.12+ | exit code 0, no failing tests | about 4 minutes after the install |
| `npx rob-this-vault` | Node 20.19+, internet | two payments on the main network, the second says `Help!`; four times `REFUSED` by the main network; then eight steps on testnet, each `done` or `REFUSED` as the story says, with explorer links | about 100 s |
| `npx rob-this-vault check <address>` | Node 20.19+, internet | what one key could send at once, read from the public ledger | seconds |
| `npx rob-this-vault watch` | Node 20.19+, internet | asks for a watch link, then says what happens in that vault; with a helper's link it freezes the vault in time after a hidden alarm | until you stop it |
| `./demo.sh watch` | Node 22.12+, internet | the same from this repository. Given any other wallet, an ordinary account or a smart wallet, and its alarm key, it prints `CALL FOR HELP` with the payment and the place, as soon as one calls | until you stop it |
| `npm ci`, then `cd sdk/compare && npm install && npm test` | Node 22.12+ | `pass 9`, `fail 0`: our own encoding agrees with Stellar's SDK on random values | seconds after the install |
| `cd examples/smart-account-kit && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.`, with explorer links | about a minute after the install |
| `cd examples/passkey-kit && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.`, with explorer links | under a minute after the install |
| `cd examples/ordinary-account && npm install && npm start` | Node 22.12+, internet | `Every step went as expected.`, with explorer links | about 20 seconds after the install |
| `./demo.sh verify` | Node, internet | `0 failed`: recorded transactions, vault code, delays and backup keys match the ledger | about 20 s |
| Open [the page "Check it yourself"](https://rob-this-vault.blackcat.co.ke/#proof), or `/#proof` on your own computer after `./demo.sh` | a browser, internet | `Everything we claim here is on the ledger.`: the same checks, made by the browser | about 30 s |
| `./demo.sh testnet` | Node, internet | every step reports what was expected, with explorer links | several minutes; it waits for real ledgers |
| `./demo.sh contracts` | Docker | fmt, clippy, tests, wasm build and size checks all pass | 10 minutes or more on the first run (builds the toolchain image) |
| `./demo.sh prove` | Docker | `7 successfully verified harnesses, 0 failures` | under a minute, after a first setup of about 8 minutes and 3 GB |
| `node scripts/check-repo.mjs` | Node | `Repository checks passed.` | seconds |

The web tests drive a real browser. They look for Chrome, Chromium, Edge or Brave on Linux and macOS, then for one installed with `npx playwright-core install chromium`. Without a browser those tests are skipped with a notice, and fail in CI. If `TMPDIR` is a very long path, Chrome fails to start; use a short one. For Safari’s engine and for Firefox: `npx playwright-core install webkit firefox`, then `TEST_BROWSER=webkit npm test -w web`, or `firefox`. We have not used a real Mac or iPhone.

Times are from a developer machine and depend on the network. If the port is busy: `PORT=8790 ./demo.sh`. The testnet run depends on friendbot and a public RPC server; if one is slow or down, run it again.

## Repository map

| Path | What is in it |
|---|---|
| `contracts/smart-vault` | The vault: `__check_auth`, delay queue, freeze, recovery |
| `contracts/latch` | The latch: a daily limit, a wait and a freeze for an OpenZeppelin smart account that exists already; `src/rules.rs` holds its money rules, `proofs/` the proofs |
| `contracts/hybrid-verifier` | Checks the phone's P-256 key and the ML-DSA-65 backup keys; soroban-sdk 30, its own workspace |
| `contracts/webauthn-verifier` | Checks passkey signatures |
| `contracts/p256-verifier` | P-256 only; used by the vault's contract tests |
| `sdk/` | XDR, RPC, signing, passkeys, vault client, the latch client, the story engine; `scripts/pack.mjs` builds the npm package from it, `scripts/pack-test.mjs` installs and tries that. `sdk/compare` holds our encoding against Stellar's SDK |
| `web/` | The single-page app; static output in `web/dist` |
| `push/` | Closed-page alerts, and the guard for hidden alarms: a Cloudflare Worker that reads vaults, sends Web Push and freezes a vault with a freeze that was signed in advance. A part of its own (`src/calls.ts`) listens to all other wallets that hide the alarm |
| `people/` | The test for people: two real payments, and one of them called for help. Which? A small page with a box for the answers, on an address of its own |
| `examples/smart-account-kit` | The latch and the hidden alarm in a wallet made with Stellar's Smart Account Kit, and a patch for the option that the kit lacks |
| `examples/passkey-kit` | The hidden alarm in a wallet made with Stellar's Passkey Kit, as the kit is |
| `examples/ordinary-account` | The hidden alarm in an ordinary account without any contract, with nothing but Stellar's SDK |
| `examples/wallets-kit` | An alarm PIN in front of every wallet in an app with Stellar Wallets Kit, and a script that plays Varial, xBull and Albedo in it |
| `examples/varial` | An alarm password for Varial (before: Freighter), Stellar's own browser wallet: our patch, and a script that plays the real extension |
| `scripts/` | Contract toolchain (Docker), testnet run (`testnet.ts`), the vault without the game (`your-wallet.ts`), rent (`extend.ts`), many robberies (`robberies.ts`), recovery between separate people (`rescue.ts`), allowance key and phone-only freeze (`allowance.ts`), alarm PIN (`forced.ts`), 180 demands with a hidden alarm (`demands.ts`) and a program that looks for it (`guess.ts`), the checks behind `./demo.sh verify` and the page "Check it yourself" (`checks.ts`), on the main network a hidden alarm (`mainnet.ts`) and the robberies (`mainnet-vault.ts`), the latch (`latch.ts`, `programs.mjs`, `prove.sh`), the alarm in other makers' wallets (`any-wallet.ts`), all smart wallets on the main network, counted (`census.ts`, `makers.ts`, `state.ts`), and some of them copied (`copies.ts`), mistakes on purpose (`mutants.sh`), ledger check (`check-ledger.ts`), evidence and repository checks |
| `docs/` | [WHO-NEEDS-THIS](docs/WHO-NEEDS-THIS.md), [ALARM-PIN](docs/ALARM-PIN.md) (what a robber sees), [HIDDEN-ALARM](docs/HIDDEN-ALARM.md) (the method), [STOLEN-PHONE](docs/STOLEN-PHONE.md), [LATCH](docs/LATCH.md), [TESTING](docs/TESTING.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [SPEC](docs/SPEC.md), [THREAT-MODEL](docs/THREAT-MODEL.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [COMPARISON](docs/COMPARISON.md), [PROVENANCE](docs/PROVENANCE.md) |
| `testnet-deployment.json` | Machine-readable record of the published testnet run |

## Verify each claim

| Claim | How to check |
|---|---|
| One owner signature cannot move more than the cap before the delay | `__check_auth` in `contracts/smart-vault/src/auth.rs`; the testnet run's refused $85 transfer (#134) |
| The owner key cannot approve an allowance or call another contract | the refused approve step (#135) |
| Riskier settings wait | the public functions in `contracts/smart-vault/src/lib.rs`: there is no instant setter for guardians, recovery key or a higher cap |
| A queued transfer cannot run early, and a cancelled one cannot run | the testnet run's second vault (#114, #138) |
| A panic freeze empties the queue | the queued-then-frozen steps; call `get_queue` on the vault afterwards |
| The thief cannot veto after a panic | the refused veto (#137) |
| Backup keys are post-quantum | `ml_dsa_65_verify` in `contracts/hybrid-verifier/src/lib.rs`; `get_config` on a vault shows backup keys starting `04ffff…`; the run's damaged-signature step |
| The panic key cannot move money | the testnet run's second vault |
| Alerts arrive with the page closed | `npm run build && npm run test:push -w web`: real Chrome, real push servers, a real queued theft on testnet |
| A helper hears a call for help from any wallet that hides the alarm, not only from our vault | `npm run build && npm run test:calls -w web`: the same with an ordinary account that pays on testnet (about two minutes); `sdk/test/calls.test.ts`, `push/test/calls.test.ts`, `web/test/calls.test.ts` |
| When an ordinary account pays and nobody typed a PIN, the helper sees that, and it is no call for help | `npm run test:send -w web` pays in all three ways on testnet (under a minute); `./demo.sh verify` looks at three real payments of one account; `sdk/test/calls.test.ts` ("without a PIN"), `push/test/calls.test.ts`, `web/test/calls.test.ts` |
| The cap holds whatever the thief tries, in any order | `contracts/smart-vault/src/tests_random.rs` plays random robberies against the contract; `testnet-robberies.json` records 100 on testnet, and `./demo.sh verify` reads them back |
| Recovery works from a phone that has never seen the vault | `npx tsx scripts/rescue.ts` on testnet (about 3 minutes); `npm run test:rescue -w web` does it on the live page with five separate browser profiles; `sdk/test/rescue.test.ts` and `web/test/rescue.test.ts` |
| The phone alone can freeze but not unfreeze; an allowance key is limited and checked against Reflector's price | `npx tsx scripts/allowance.ts` on testnet (about 12 minutes); `contracts/smart-vault/src/test.rs` |
| With the alarm PIN the phone looks as it does with the normal PIN | `sdk/test/forced.test.ts` (random demands), `web/test/forced.test.ts` (every change of the screen and its pixels); `npm run test:forced -w web` does it on the live page (about 2 minutes) with a helper and a stranger watching from browsers of their own |
| The public ledger does not show that the alarm PIN was used, until the vault is frozen | `./demo.sh verify` reads the 180 recorded payments again: with the vaults' keys all are told apart, and the program without them does no better than with swapped answers; at `/#spot` you can try two of them yourself (`web/test/spot.test.ts`); `npx tsx scripts/demands.ts` tries it with new vaults (about 2 minutes); `sdk/test/hidden-alarm.test.ts` has the numbers from [docs/HIDDEN-ALARM.md](docs/HIDDEN-ALARM.md) |
| An alarm names the place of the phone, and only a helper's key reads it | `./demo.sh verify` reads the place out of every recorded alarm and compares it with where that phone was; `sdk/test/place.test.ts` (20,000 random places on the whole globe), `sdk/test/hidden-alarm.test.ts` (runs the Python from the document against the code); `/#spot` shows it with a link to the map |
| A hidden alarm works on the main network, in a wallet that is not of our making | `./demo.sh verify` reads both payments there and tells them apart with the published key; `npx tsx scripts/mainnet.ts` makes a new wallet and pays again (about 15 minutes, costs nothing); [the steps](docs/DEPLOYMENT.md#a-hidden-alarm-on-the-main-network) |
| The vault and the latch hold on the main network too | `npx rob-this-vault`, or the button at `/#rob`, signs with the stolen phone's key and asks the main network; `./demo.sh verify` does that too and reads both robberies there; `npx tsx scripts/mainnet-vault.ts --rehearse` plays them on testnet (about seven minutes); `sdk/test/open-vault.test.ts`; [every step](docs/DEPLOYMENT.md#robbed-on-the-main-network) |
| After a hidden alarm the vault freezes before the money can leave | `npx tsx push/test/live-guard.ts` on testnet (about 9 minutes); `push/test/guard.test.ts`. Without our service: `npx rob-this-vault watch` with a helper's link; `sdk/test/keep-watch.test.ts`, and `web/test/watch.test.ts` for the open page |
| With nobody watching, the alarm PIN freezes the vault at once | `npx tsx scripts/forced.ts` on testnet (about 3 minutes) |
| The game works while Stellar's own test servers are down | `WITHOUT=soroban-testnet.stellar.org,horizon-testnet.stellar.org node --import tsx web/test/live.ts browser` plays it in a browser that cannot find them (about 3 minutes); `sdk/test/spare.test.ts` |
| Which key froze a vault is read from the ledger, without asking the phone | `sdk/src/who-froze.ts`, `sdk/test/who-froze.test.ts` |
| The wallet check never calls a wallet safer than the ledger shows | `sdk/src/exposure.ts`, `sdk/src/smart-account.ts` and their tests; try any address at `/#check` |
| The hidden alarm works in other makers' wallets as they are | `npx tsx scripts/any-wallet.ts` makes a wallet with each of the twelve most common programs from the main network and pays twice (under a minute); `./demo.sh verify` checks the recorded wallets' programs and reads their alarms |
| In almost all smart wallets on the main network one key can send everything | `npx tsx scripts/census.ts` counts them again from the complete state of the network (5 GB: about two minutes on a fast line); the workflow `census` does it on GitHub's computer; `sdk/test/census.test.ts`; the published totals are in `mainnet-census.json` |
| The latch works on the programs that wallets run on mainnet | `node scripts/programs.mjs` fetches them by hash; `./demo.sh contracts` runs the latch's tests on those bytes; `npx tsx scripts/latch.ts` does it on testnet (about 5 minutes), with `--beside` on wallets that carry a policy already; `./demo.sh verify` checks that the recorded wallets run them |
| It holds on the wallets that exist on mainnet | `npx tsx scripts/copies.ts` copies every one-key wallet of the last week into the Soroban test host and robs it with and without the latch (about 5 minutes, Docker); `contracts/latch/src/test/copies.rs`; the published totals are in `mainnet-copies.json` |
| A wallet built with Stellar's Smart Account Kit can add the latch and the hidden alarm | `examples/smart-account-kit` does it on testnet with the kit's own calls (about a minute). [The kit's own tests pass with our patch](examples/smart-account-kit/README.md#the-option-that-the-kit-lacks) (about a minute, needs pnpm) |
| A wallet built with Passkey Kit can hide the alarm, with the kit as it is | `examples/passkey-kit` does it on testnet (under a minute); `./demo.sh verify` reads the two recorded payments |
| An ordinary account, without any contract, can hide the alarm in the address that it sends from | `examples/ordinary-account` does it on testnet (about 20 seconds); `./demo.sh verify` reads the two recorded payments; `sdk/test/hidden-alarm.test.ts` |
| An app with Stellar Wallets Kit can put an alarm PIN in front of Varial, xBull and Albedo, as they are | `sdk/test/with-alarm.test.ts`; `sdk/compare` holds the rewriting against Stellar's SDK; `./demo.sh verify` reads the six recorded payments; [examples/wallets-kit](examples/wallets-kit#run-it) repeats them with new wallets (a minute, after a large install) |
| With our patch, Stellar's own browser wallet has an alarm password | [examples/varial](examples/varial#repeat-it) builds the wallet, runs its tests and plays the real extension on testnet (about ten minutes, needs Yarn); `./demo.sh verify` reads the two recorded payments |
| A payment that passes keeps the last 24 hours within the latch's limit, and nothing leaves a frozen wallet | `./demo.sh prove`: `contracts/latch/proofs/src/lib.rs` states both for every input, and tries any three payments in a row as a cross-check; [what the proofs leave out](docs/THREAT-MODEL.md#the-latch) |
| The contracts' tests notice small mistakes | `scripts/mutants.sh` makes 611 of them, one at a time (about 80 minutes; `scripts/mutants.sh -f contracts/latch/src/rules.rs` takes a few) |
| The contracts' tests reach 98% of the lines | `scripts/coverage.sh` measures it, for the library and the alert service too (under ten minutes) |
| Recovery revokes the old key | `is_revoked(old public key)` on the vault, and the last step of the run |
| The deployed vault and latch are this source | `./demo.sh contracts` rebuilds them and compares the hashes with the published ones; so does the contracts job in CI |
| No admin key, no upgrade | search the contract sources for `upgrade` and `admin` |
| The evidence is real | open the transaction links in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); compare with `testnet-deployment.json` |

Read a vault yourself with stellar-cli:

```sh
stellar contract invoke --network testnet --source-account <any funded key> --id <vault id> --send no -- get_config
```

## Rules for coding agents

- [docs/SPEC.md](docs/SPEC.md) and `sdk/src/engine-types.ts` are the interfaces. Do not change them without saying so.
- Never write a transaction hash or contract id by hand. They come from `testnet-deployment.json` through `scripts/render-evidence.mjs`.
- Do not use real funds. `scripts/mainnet.ts` and `scripts/mainnet-vault.ts` are the only scripts that send anything to the main network, and they need no money. Do not commit keys.
