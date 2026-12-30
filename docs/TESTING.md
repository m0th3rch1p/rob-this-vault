# How it is tested

| | What we found | Do it again |
|---|---|---|
| **Proofs** | Seven statements about the latch's money rules hold for every possible input, checked with [Kani](https://github.com/model-checking/kani). Two of them: no 24 hours ever add up to more than the limit, and nothing leaves a frozen wallet. They cover [rules.rs](../contracts/latch/src/rules.rs), not the code around it, which has tests | `./demo.sh prove`: under a minute, after a setup of 8 minutes |
| **Mistakes on purpose** | We changed the five contracts in 611 small ways, one at a time: a `<` becomes `<=`, a check always says yes. 71 of the changes do not compile. The tests notice 538 of the other 540, and the last two make no difference | `scripts/mutants.sh`: about 80 minutes, or a few for one file |
| **Copies of real wallets** | [Every smart wallet we could find on mainnet](DEPLOYMENT.md#smart-wallets-on-mainnet) that one key can empty, copied and robbed with and without the latch | `npx tsx scripts/copies.ts`: five minutes |
| **180 demands under threat** | [A program could not tell the alarm PIN from the normal one](ALARM-PIN.md#how-we-looked-for-a-difference) | `./demo.sh verify` guesses again |
| **The method, twice** | The Python in [HIDDEN-ALARM.md](HIDDEN-ALARM.md) was written from the text and gives the same numbers as our code on 300 random payments | `sdk/test/hidden-alarm.test.ts` |
| **100 robberies on testnet** | A script tried everything in a different order each time, with the panic code at the end. Each thief got $10 and each vault kept $90 ([testnet-robberies.json](../testnet-robberies.json)). It is a script, not 100 people, and somebody always reacts in time; [tests_random.rs](../contracts/smart-vault/src/tests_random.rs) also plays the case where nobody does | `./demo.sh verify` reads all 100 from the ledger |
| **The pages** | In Chrome, Firefox and Safari’s engine, with every kind of refusal and lost connection we could think of, each view also checked for contrast, names and button sizes. The alarm PIN, the latch and the recovery were also played in all three on testnet | `npm test`: about four minutes, in Chrome. `TEST_BROWSER=webkit npm test -w web`: [in the others](../AGENTS.md#commands) |

All of it is by us. Nobody else has reviewed the contracts.
