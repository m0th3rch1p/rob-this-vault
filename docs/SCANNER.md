# What a security scanner says about our contracts

[Scout](https://github.com/CoinFabrik/scout-audit) looks for patterns that have gone wrong in other Stellar contracts. CoinFabrik makes it. On 1 January 2027 we let version 0.3.19 read all five contracts. It has **82 findings: 13 critical, 42 medium and 27 enhancements.** The ratings are the scanner's, one for each pattern, whatever the code around it does.

We went through each of them in the source. **We found no mistake behind any, and changed nothing.** This is our own reading. It is not an audit, and somebody from outside may see it differently, so here is the reason for every kind.

| Rated | Pattern | Times | Why it is no mistake here |
|---|---|---|---|
| Critical | A sum may become too large | 13 | `overflow-checks = true` stands in both [release](../Cargo.toml) [profiles](../contracts/hybrid-verifier/Cargo.toml). So such a sum stops the transaction, and never gives a wrong number. And none can come near the edge in use: three add a wait, which is 518,400 ledgers at most. Two work with a price of 18 decimals at most. Four subtract one positive number from another. Two count to three, one adds two constants, and one numbers the announced payments, up to four billion. The sum of a day's payments itself uses `checked_add`, and [proofs](TESTING.md) cover it in the latch |
| Medium | A list grows without access control | 14 | Twelve are in the vault. Such a list is built new in memory for one call, or only somebody with a key of the vault can make it longer, up to a fixed length: 5 waiting payments and 5 changes, 5 sessions, 3 freeze keys, 32 payments a day. The other two build a list from what the caller sends, for one answer, and store nothing |
| Medium | A list or map comes in unchecked | 9 | The latch only counts the signers, and reads each field of a rule by name and type. A wrong one ends in `InvalidSettings`. The three key checkers convert keys that the caller sends, and store nothing |
| Medium | A list in the contract's own storage | 7 | They have the fixed lengths above. The guardians are three or none, and the list of roles follows from the keys |
| Medium | `get` on a map may fail | 5 | Each one handles the empty case, and refuses with an error of its own |
| Medium | A loop without an end | 4 | Two loops inside two others, over the guardians: three at most |
| Medium | `unwrap` may fail | 2 | The length is checked a few lines above |
| Medium | `init` in place of a constructor | 1 | It is a function inside the vault, and [the constructor](../contracts/smart-vault/src/lib.rs) is the only one that calls it. Nobody can call it from outside |
| Enhancement | A change without an event | 23 | They all write one, in a function that they call. The scanner does not follow that call |
| Enhancement | Not the newest version of Soroban's SDK | 4 | True. We use version 28, because OpenZeppelin's account library needs it |

## Known holes in the libraries

Scout has a list of these too, but it could not read it: its log says "Failed to load vulnerability database". So we asked [OSV](https://osv.dev), which has the same reports, about every library in our lock files, on 1 January 2027. Two have a known hole: crypto-bigint 0.5.5 ([RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387.html)) and curve25519-dalek 4.1.3 ([RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html)). Neither is in a contract: `cargo tree --target wasm32v1-none -e normal -i crypto-bigint@0.5.5` finds nothing, and the same goes for the other.

One library in the four older contracts has notes of the kind "unsound", with no known attack: heapless 0.8.0. It comes with Soroban's SDK 28, so every contract made with that version has it.

## Do it again

GitHub runs it after every change to a contract: "security scanner" under Actions, about 15 minutes. [The script](../scripts/scout.sh) repairs the scanner's image first, which could not build itself any more on that day, and says how. Then [a second script](../scripts/scout.mjs) compares what it finds with [the list of what we have looked at](../contracts/scout.json), and fails at anything new.

With Docker, on your own computer, in the project's folder:

```sh
docker run --rm -e SCOUT_OFFLINE=1 -v "$PWD:/code" --entrypoint bash \
  coinfabrik/scout@sha256:93be7dedd4ec1f1eb5b054ca2a55cb91c132369e11aaf6c853ace47ec68a7ed7 /code/scripts/scout.sh
node scripts/scout.mjs report.json contracts/hybrid-verifier/report.json
```
