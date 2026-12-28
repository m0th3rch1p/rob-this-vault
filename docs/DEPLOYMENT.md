# Deployment

Stellar testnet only. Testnet is reset from time to time; after a reset the ids below no longer resolve and the run has to be repeated.

## Contracts and vaults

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

## Recorded run

A refused call either appears on the ledger as a failed transaction, or was refused in simulation (the network's answer to a trial run), which writes nothing and so has no transaction to link.

<!-- BEGIN:evidence-steps -->
Recorded on 2026-12-28, Stellar testnet.

| Step | Should | Result | Detail | Proof |
|---|---|---|---|---|
| Vault for the unanswered theft | succeed | as expected | accepted, fee paid by Throwaway fee account | [5ffbda94](https://stellar.expert/explorer/testnet/tx/5ffbda94ea1bdbd7716b0f5cdb52cb9217b56fc0d4cc591bf3fbbd4be655e613) |
| Thief queues the $85 and nobody answers | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [2e8f8676](https://stellar.expert/explorer/testnet/tx/2e8f8676a376f671d5cd605ee33bfada7f821264641624d080731c282e779bfe) |
| Collecting before the delay is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Create the vault, check its setup, add 100 test dollars | succeed | as expected | accepted, fee paid by Throwaway fee account | [3eff7ed1](https://stellar.expert/explorer/testnet/tx/3eff7ed1b853b12905e590cd351f1ceb0c82c778f86d01d16316746813b29efb) |
| Thief buys a $10 coffee | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; balance $100.00 | [16ca33e3](https://stellar.expert/explorer/testnet/tx/16ca33e3127bb40ab767b2eac91930db494027203fbb144e6b94abb53fa7070f) |
| Thief takes $85 | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger); balance $100.00 | [7599f2fa](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199) |
| Thief approves an allowance | be refused (#135) | as expected | refused #135 OwnerExternalCallBlocked (on the ledger) | [e23fc5e1](https://stellar.expert/explorer/testnet/tx/e23fc5e16cbbfbc8458c14e7047e4268a18a59ef783e81c2623dee0bc00f31a7) |
| Thief queues new guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [331983b3](https://stellar.expert/explorer/testnet/tx/331983b35306a417bbebdcf1b8083066c6465bf02d90893eb3fb11f96462010f) |
| Thief queues a higher limit | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [662dd6c9](https://stellar.expert/explorer/testnet/tx/662dd6c9a13c9472286d298ab325dfa0188e967b17e6ae4f7bd08995e663bbe7) |
| Thief queues the $85 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; 3 waiting | [01c25557](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e) |
| Victim enters the panic code | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [7c765b5c](https://stellar.expert/explorer/testnet/tx/7c765b5c99b9d02ac9b1137c38d1a6e51ae3c3138e5c0e5af592610300d3bae6) |
| The queued theft is gone and the vault is frozen | succeed | as expected | 0 waiting, freeze panic | - |
| Thief spends while frozen | be refused (#107) | as expected | refused #107 Frozen (on the ledger) | [771765df](https://stellar.expert/explorer/testnet/tx/771765df0d88b1ebfe620c0408533ea1101c2a6dfb8b0895bb7c6b127b54b7c4) |
| Victim starts recovery with two guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [ff6a39a9](https://stellar.expert/explorer/testnet/tx/ff6a39a9cd81e11892796ad1fe8959960acb72aa1032f22abce68fd095e1466a) |
| Thief tries to veto the recovery | be refused (#137) | as expected | refused #137 SoloVetoBlocked (on the ledger) | [8b56d805](https://stellar.expert/explorer/testnet/tx/8b56d8055ab8178b687f4d09e3c054fc697eb57019b4776d0e79f3adfc7f004a) |
| Finishing early is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Recovery finishes | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [652c9498](https://stellar.expert/explorer/testnet/tx/652c9498afc9d200463de977e58960167e25b4a4256fac3a02ee5089fb1838dc) |
| The old key is revoked and the vault is open | succeed | as expected | revoked true, freeze none | - |
| The old key can no longer spend | be refused (#3002) | as expected | refused #3002 UnvalidatedContext (in simulation) | simulation, no ledger entry |
| The new phone spends $5 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; balance $85.00 | [cbffb16b](https://stellar.expert/explorer/testnet/tx/cbffb16b6f77090ff904b823d819393201846871a300b8995cb0017acf5aabe7) |
| Stolen: the coffee. Saved: the rest | succeed | as expected | balance $85.00 after $10 stolen and $5 spent by the owner | - |
| Second vault for the other attacks | succeed | as expected | accepted, fee paid by Throwaway fee account | [aa4b3fdf](https://stellar.expert/explorer/testnet/tx/aa4b3fdf47723a06c9fc8480644e0925418ada8376b3c48ef5cab5c377161ccc) |
| Panic freeze with the freeze key | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [34eacb1a](https://stellar.expert/explorer/testnet/tx/34eacb1a39b047cffe9a08dac0296f8ee1186d5089a4104159f260022129fe4f) |
| A transfer signed during the freeze is refused while frozen | be refused (#107) | as expected | refused #107 (in simulation) | simulation, no ledger entry |
| A damaged post-quantum signature is refused | be refused | as expected | ML-DSA-65 verification failed: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier (in simulation) | simulation, no ledger entry |
| Owner and the recovery key unfreeze | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [545a63e0](https://stellar.expert/explorer/testnet/tx/545a63e07e4c2eb23b9eb76cf0aaaa3ff996a1e672b5913bebfc1b0b6a3a60cb) |
| A transfer signed before the freeze is refused afterwards | be refused | as expected | the signature no longer verifies: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier (in simulation) | simulation, no ledger entry |
| A transfer signed while frozen is refused afterwards | be refused | as expected | the signature no longer verifies: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier (in simulation) | simulation, no ledger entry |
| A fresh signature for the same transfer works | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [30446561](https://stellar.expert/explorer/testnet/tx/304465619d7f64e61c8013f4636782eeeb4a92b3ebd2e926f19d149f16a9b43e) |
| Burning the dollars is refused | be refused (#135) | as expected | refused #135 OwnerExternalCallBlocked (on the ledger) | [bd4ae85d](https://stellar.expert/explorer/testnet/tx/bd4ae85d7a3b3ffeefd6691970885539223baf011198ee9ef8faf43f4acf6b6e) |
| A high-S signature is refused | be refused | as expected | refused: Error(Auth, InvalidAction) (in simulation) | simulation, no ledger entry |
| First $10 payment | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [3958c2e6](https://stellar.expert/explorer/testnet/tx/3958c2e692f2f4be078163315e82bbb318f6ef0958f49ab6064c52a675f5bcf1) |
| A second $10 the same day is refused (limit is $15) | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [47c1e3c5](https://stellar.expert/explorer/testnet/tx/47c1e3c5440217baaef03a9eb34711744c52d7120502b561da747b32b1560b7e) |
| Thief queues $85 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [efb9ca9f](https://stellar.expert/explorer/testnet/tx/efb9ca9f20f5d2855bbdde6d4744bef891bb999072b7280946f73d92aabf3332) |
| Running it before the delay is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Owner cancels it | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [b70cb416](https://stellar.expert/explorer/testnet/tx/b70cb416a652730785d30d7b5ac7cbde7bef6068b3ac2bb26c8b39ad18d7f77f) |
| The cancelled transfer cannot run | be refused (#138) | as expected | refused #138 QueuedItemNotFound (in simulation) | simulation, no ledger entry |
| Draining directly after the cancel is refused | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [b838069b](https://stellar.expert/explorer/testnet/tx/b838069b1fd5cd445a15e68bba2d6ae74946aed2f76db6a3e923caa7a601f00e) |
| Recovery starts with the recovery key | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [51dae591](https://stellar.expert/explorer/testnet/tx/51dae591bfd87f3b839c1a866554742541d0baf23f3598eafbad56ebc235e1eb) |
| Owner alone vetoes it | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [bfb71faa](https://stellar.expert/explorer/testnet/tx/bfb71faa967ece65c7982760bf03a11e72c563bfd85582d89af44ac187345dc4) |
| Spending right after a solo veto is refused | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [342a98c7](https://stellar.expert/explorer/testnet/tx/342a98c711cd35eea84d43bbb2d57bdf163c96c52262cca96e9e6359edde2f91) |
| Recovery starts with two guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [7067108d](https://stellar.expert/explorer/testnet/tx/7067108dda11432ec03aa9de763a0401abc298200197fc5779434548df713ad2) |
| Owner and the third guardian veto it together | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [41142ab9](https://stellar.expert/explorer/testnet/tx/41142ab93e2cfe266bb3564c65decd83a30119b0e9f268c3e491b9fb87c87f98) |
| The panic key cannot move money | be refused (#3002) | as expected | refused #3002 UnvalidatedContext (on the ledger) | [46e0e8a0](https://stellar.expert/explorer/testnet/tx/46e0e8a0eae7550846cda1955856ad0818b73254d3aa492186483bd8d61fa461) |
| A vault with production delays | succeed | as expected | CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY: transfers wait 17280 ledgers, recovery 34560 | [e0ecae67](https://stellar.expert/explorer/testnet/tx/e0ecae67589428c079fc2be08c0a7db49521aea6c58aa5851139a67e2928886c) |
| After the delay the thief collects: this round is lost | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [499ae24f](https://stellar.expert/explorer/testnet/tx/499ae24ff5bd2233634603e8993e546b23e7234a387ca4d082fe959d0b9f736e) |
| Without the panic code the $85 is gone | succeed | as expected | balance $15.00 | - |
<!-- END:evidence-steps -->

## Reproduce it

```sh
./demo.sh testnet      # new throwaway keys, friendbot funding, new vaults, every step
./demo.sh contracts    # build the wasm with the pinned toolchain (Docker)

# upload your own build and run against it
./demo.sh testnet --deploy .cache/target/wasm32v1-none/release
```

To replace the recorded evidence (maintainers):

```sh
npm run testnet -- --deploy .cache/target/wasm32v1-none/release --publish
node scripts/render-evidence.mjs
node scripts/check-repo.mjs --release
```

## Web app

```sh
npm ci
npm run build          # static files in web/dist
```

Any static host works. `web/dist/_headers` holds the Content-Security-Policy and related headers in the format Cloudflare and Netlify read; `web/wrangler.jsonc` configures Cloudflare static assets. Other hosts need the same headers set by hand. Passkeys need HTTPS, or `localhost`.

Live URL: <https://maweng-orbit.binasta.workers.dev>

## The same story on a physical phone

On 27 December 2026 the author played the story on the live page with an Android 15 phone, Chrome and a real passkey. This run is separate from the scripted one above; its transactions were read back from the network's event log for that vault and recorded under `phone` in `testnet-deployment.json`.

<!-- BEGIN:evidence-phone -->
Vault: [`CDAG7IP2PR5E3MYNXELIM6HOZFULSWG5YJDZSAC2EH43WCQW3GJNWD74`](https://stellar.expert/explorer/testnet/contract/CDAG7IP2PR5E3MYNXELIM6HOZFULSWG5YJDZSAC2EH43WCQW3GJNWD74), 2026-12-27.

| Step | Time (UTC) | Transaction |
|---|---|---|
| Vault created | 19:52:20 | [8bf57905](https://stellar.expert/explorer/testnet/tx/8bf579053afa00d5050ff15d86362357e604a4717a0070ceb75a1a255861c49d) |
| Thief buys a $10 coffee, signed with the passkey | 19:53:25 | [95907112](https://stellar.expert/explorer/testnet/tx/959071122bf6da26cd9f954ed3806ce16dc96bd19b5e3bbc5d8a9d56d06438f2) |
| Thief queues the $85, signed with the passkey | 19:53:55 | [367113e3](https://stellar.expert/explorer/testnet/tx/367113e35c07594836945b3efb56b8f4c4e923028d5da9b7576feebea986fd5a) |
| Panic code freezes the vault and wipes the queue | 19:54:35 | [c756160a](https://stellar.expert/explorer/testnet/tx/c756160a16d055407332f61ea1289ee43722410937770d596b7097d6adc5f998) |
| Recovery starts | 19:54:50 | [e951d1ff](https://stellar.expert/explorer/testnet/tx/e951d1ffa059778c5dec38144f40ea94341a02592429fffec784084057ecb83f) |
| Recovery finishes, the old key is revoked | 19:57:45 | [d4104dc0](https://stellar.expert/explorer/testnet/tx/d4104dc08af5ac49e46c1882cc33dc189d1017015fbc820bedd71806aeaa3124) |
<!-- END:evidence-phone -->

In the same run the $85 instant transfer (#134), the veto after the panic (#137) and a $5 payment while frozen (#107) were refused in simulation, so they have no transaction. The vault ended open, with $90 in it. The phone run did not cover spending with the new key or the watch page's notification. It used the verifier published the day before, when backup keys were still P-256.

## Recovery between separate people

`scripts/rescue.ts` plays every person with their own empty storage: the owner, the thief, a sister with the panic code, two guardians with one code each, and a new phone that has never seen the vault. Approvals travel through the live mailbox. They all run on one computer, so this is not a test on separate physical phones.

<!-- BEGIN:evidence-separate -->
Vault: [`CBCYLYFVDJ4RSODUJNQKI6I4GG5LFGPRHZL7GUJS757UNDNBLNP26KL6`](https://stellar.expert/explorer/testnet/contract/CBCYLYFVDJ4RSODUJNQKI6I4GG5LFGPRHZL7GUJS757UNDNBLNP26KL6).

| Step | Should | Transaction |
|---|---|---|
| The owner makes a vault with $100 | succeed | [ff0d1dce](https://stellar.expert/explorer/testnet/tx/ff0d1dced716a1ce86cfffc53e9778107983de4ab62527a36793da5a29fdb9b7) |
| The thief queues the $85 | succeed | [ec134ed8](https://stellar.expert/explorer/testnet/tx/ec134ed88076e2f7f779021a95a35691fe893438ea51b359c9178a6f90db6d76) |
| The sister freezes it with the panic code | succeed | [62be6175](https://stellar.expert/explorer/testnet/tx/62be61751d67e90ae6c84826a0612887afed8dddca67cb1d9756eb4245b34b3e) |
| Two guardians approve separately and recovery starts | succeed | [932d2651](https://stellar.expert/explorer/testnet/tx/932d2651ae94acd117cb8749819efed888c1d356294feced4854f4070bb5b734) |
| The thief cannot veto it | be refused | [753b795b](https://stellar.expert/explorer/testnet/tx/753b795bf36d9a3828a9957a9d6d468d7a739429806205d7f8f8c783d0520320) |
| The new key finishes the recovery | succeed | [dcf83801](https://stellar.expert/explorer/testnet/tx/dcf838015bfe5208bda294d271838b5ca93f99c9ffc18b1a3724dae0d0d1239c) |
| The new key pays $5 | succeed | [3a43ae1c](https://stellar.expert/explorer/testnet/tx/3a43ae1c0f1054c9022df7a957b4bcf6875b5ddfc77d7feec32a8f9529975f5c) |
<!-- END:evidence-separate -->

The thief's veto reached the ledger and was rejected there. Repeat it with `npx tsx scripts/rescue.ts` (about 3 minutes, new vault).

## An allowance key, and a freeze from the phone alone

The vault can also give a second key a small allowance: listed shops only, a limit per payment and per day, an end date, and a stop when [Reflector](https://reflector.network)'s price feed says the dollar token has left $1. Adding such a key waits like any other risky change. The game does not show it; `scripts/allowance.ts` runs it on testnet (about 12 minutes).

The run ends with the owner freezing the vault from the phone itself, without the paper card.

<!-- BEGIN:evidence-allowance -->
Vault: [`CCCOSGDILO2QWXJGAB26WF7C6J7QGCHEVME3PRGIHZOBGOEE5IRSTDIO`](https://stellar.expert/explorer/testnet/contract/CCCOSGDILO2QWXJGAB26WF7C6J7QGCHEVME3PRGIHZOBGOEE5IRSTDIO).

| Step | Should | Transaction |
|---|---|---|
| The owner makes a vault with $100 | succeed | [d66baceb](https://stellar.expert/explorer/testnet/tx/d66baceb55d3696f7f3ae5a401da1a12df0f243c3df1d44e121b0149cde180f6) |
| The owner asks for an allowance key | succeed | [326cdb42](https://stellar.expert/explorer/testnet/tx/326cdb4292425ec7f936162cb16cdf754727aea01f5bafe433e24d755aeb684b) |
| Adding it before the delay is refused | be refused (#114) | simulation, no ledger entry |
| After the delay the key is added | succeed | [94327676](https://stellar.expert/explorer/testnet/tx/943276766ef2e43ea38e9297b925a79d93fbbe507995103509b87547a2a66733) |
| The allowance key pays the shop $5, checked against Reflector's price | succeed | [aa1773df](https://stellar.expert/explorer/testnet/tx/aa1773df245b1c8ea10bb154ab4d1cf573954f8733ecebd178390c94cddd74c6) |
| Paying anyone else is refused | be refused (#120) | simulation, no ledger entry |
| More than $5 at a time is refused | be refused (#122) | simulation, no ledger entry |
| More than $8 a day is refused | be refused (#123) | simulation, no ledger entry |
| The phone alone freezes the vault | succeed | [66eb5e00](https://stellar.expert/explorer/testnet/tx/66eb5e00f3bb40a9252716f55d0accae4d764db402d08e89d9fc540957da9579) |
| The allowance key is dead after the freeze | be refused (#106) | simulation, no ledger entry |
| The phone alone cannot unfreeze it | be refused (#107) | [47c6c7b7](https://stellar.expert/explorer/testnet/tx/47c6c7b745be25ded7b5aefed1723fe466b1ec26eeea09c2275214bf299b7885) |
<!-- END:evidence-allowance -->

## Paying under threat

Two owners, each with a PIN and an alarm PIN, are told to pay the same amounts at the same time. One types the PIN, the other the alarm PIN. After every payment the script compares what the two phones show, then reads both vaults from the public network the way a trusted person's page does, without a key. In this run it also measured how long each phone took to answer, with the app's own seven-second minimum switched off.

<!-- BEGIN:evidence-forced -->
Vault of the owner with the PIN: [`CDPY4KP6NDHG5EVNMF2FURPMLESYHNWMLSNV6OOEEZCGE4N54TGOZMNX`](https://stellar.expert/explorer/testnet/contract/CDPY4KP6NDHG5EVNMF2FURPMLESYHNWMLSNV6OOEEZCGE4N54TGOZMNX). Vault of the owner with the alarm PIN: [`CBMFBDPZBEIKAETX7JLWHHF5YS5URJWFQNRH7WFH6R7ELFYYEW7UUXY4`](https://stellar.expert/explorer/testnet/contract/CBMFBDPZBEIKAETX7JLWHHF5YS5URJWFQNRH7WFH6R7ELFYYEW7UUXY4).

| Step | Should | Transaction |
|---|---|---|
| A vault with a PIN and an alarm PIN | succeed | [0165ab86](https://stellar.expert/explorer/testnet/tx/0165ab862776b2ff6b1719418d638e84f088bfa3a0a0671b9747809c28168970) |
| Another one, for the owner who is forced | succeed | [8aa7700a](https://stellar.expert/explorer/testnet/tx/8aa7700a0a4a85061278d897602f45db4f54f06c034558922e120db129566d44) |
| PIN: $10 is paid | succeed | [78c1e77f](https://stellar.expert/explorer/testnet/tx/78c1e77fbb554af2ae3d52a103df74ef08cbffcadf7b27c80b8776a07a854f80) |
| Alarm PIN: $10 is paid all the same, from the pocket money | succeed | [84c5c09c](https://stellar.expert/explorer/testnet/tx/84c5c09cc5cf1c30140d0c2f8c5bfed03ea6ad99aa545f42e537662ebe65f6db) |
| Alarm PIN: the vault is frozen right after | succeed | [0551eccb](https://stellar.expert/explorer/testnet/tx/0551eccba81a0e64f4bd82ef74b96ee9847e7499488429518e9dfdcc05f6737e) |
| PIN: $85 waits | succeed | [f44ce59c](https://stellar.expert/explorer/testnet/tx/f44ce59c7f3f41cbfc7fcf46892af2e2cee50056ac21bef51a1043103fe8d5f1) |
| Alarm PIN: nothing is sent, the freeze is repeated | succeed | [40272c7b](https://stellar.expert/explorer/testnet/tx/40272c7bf8fc593c59749ee886025f0d6db2315b900c914cd819329f1b88176c) |
| Safe again: the owner and the recovery card open the vault | succeed | [a95a533d](https://stellar.expert/explorer/testnet/tx/a95a533d66ec409200d643d1358b0c2cf8ac8bc71809a8707e8bad2b6c88ae4b) |
| The PIN pays again | succeed | [8cec9129](https://stellar.expert/explorer/testnet/tx/8cec9129c9c1b66d4927be26065b327df0011aeff33d6cedac85cf5c493270d1) |

Seconds until the phone answered the $85 payment, round by round: 15.8, 8.2, 14.4 with the PIN; 16.2, 15.6, 12.7 with the alarm PIN.
<!-- END:evidence-forced -->

Repeat it with `npx tsx scripts/forced.ts` (about 3 minutes, new vaults).

## Demo and production delays

| | Demo | Production |
|---|---|---|
| Queued transfer or change | 120 ledgers | 17,280 ledgers |
| Recovery | 12 ledgers | 34,560 ledgers |

Delays are set at deployment and cannot be changed. `get_config` reports `production_delays`.

## Keeping it alive

Soroban archives contract code and entries whose rent has run out. `extend_ttl` on a vault is open to anyone. Whoever published the contracts keeps the shared wasm code paid:

```sh
npx tsx scripts/extend.ts              # show how long everything published stays paid
npx tsx scripts/extend.ts --days 60    # extend what has less than 60 days left
```
