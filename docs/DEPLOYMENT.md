# Deployment

Stellar testnet only. Testnet is reset from time to time; after a reset the ids below no longer resolve and the run has to be repeated.

## Contracts and vaults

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

## Recorded run

A refused call either appears on the ledger as a failed transaction, or was refused in simulation (the network's answer to a trial run), which writes nothing and so has no transaction to link.

<!-- BEGIN:evidence-steps -->
Recorded on 2026-12-27, Stellar testnet.

| Step | Should | Result | Detail | Proof |
|---|---|---|---|---|
| Vault for the unanswered theft | succeed | as expected | accepted, fee paid by Throwaway fee account | [1f678c3b](https://stellar.expert/explorer/testnet/tx/1f678c3b3aa02041ea623d16c88e10b8b4962920ba2d3beda94b8cb3fffa96d2) |
| Thief queues the $85 and nobody answers | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [2e5b67f3](https://stellar.expert/explorer/testnet/tx/2e5b67f3066a0a70dfd2c3ad722a32a8e81f204451f268080f5cb38cce4b7dd7) |
| Collecting before the delay is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Create the vault, check its setup, add 100 test dollars | succeed | as expected | accepted, fee paid by Throwaway fee account | [b1aacff3](https://stellar.expert/explorer/testnet/tx/b1aacff350567599a2ce83f8aeace3c2c466830c347c7f15a8f5d9e698ddc493) |
| Thief buys a $10 coffee | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; balance $90.00 | [07309c67](https://stellar.expert/explorer/testnet/tx/07309c679b86d5c7132c79fbca7a5dbc345952ebf39696c0e1ffb480b62470aa) |
| Thief takes $85 | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger); balance $90.00 | [26a1dfb8](https://stellar.expert/explorer/testnet/tx/26a1dfb85879a65540d347807f4957c386c5479af771733e1b89050b74d839a8) |
| Thief approves an allowance | be refused (#135) | as expected | refused #135 OwnerExternalCallBlocked (on the ledger) | [6176a687](https://stellar.expert/explorer/testnet/tx/6176a6874fa044b4f108a7918d171e5ffd708d45fa19b0e408a88fa4d96c3e38) |
| Thief queues new guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [316fb302](https://stellar.expert/explorer/testnet/tx/316fb3020e0beeefcbd674ea9cc112e7dfd98317feefedd0e41e8f6ebb78a65a) |
| Thief queues a higher limit | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [8861a4c3](https://stellar.expert/explorer/testnet/tx/8861a4c3bc5ba5654042561b7dde1127fe934697226a66c56323dacd65fe42e4) |
| Thief queues the $85 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; 3 waiting | [3a6c5128](https://stellar.expert/explorer/testnet/tx/3a6c5128153ae38334f57d1dc686dca516df21c0ce2fd2346b1b2e30103108ac) |
| Victim enters the panic code | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [aa322c87](https://stellar.expert/explorer/testnet/tx/aa322c87e4fb62163341ecbf3b54b7ee199a33f179413338c870fd537d303af0) |
| The queued theft is gone and the vault is frozen | succeed | as expected | 0 waiting, freeze panic | - |
| Thief spends while frozen | be refused (#107) | as expected | refused #107 Frozen (on the ledger) | [bf30a30b](https://stellar.expert/explorer/testnet/tx/bf30a30b74b336b03902f1e25c481a0a48b824ad5b10bf1bf9afc03ec458258d) |
| Victim starts recovery with two guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [99a98a8d](https://stellar.expert/explorer/testnet/tx/99a98a8d630bd986dc11ace1f47fc202b0739a21a3de073f7dba798b955113cf) |
| Thief tries to veto the recovery | be refused (#137) | as expected | refused #137 SoloVetoBlocked (on the ledger) | [78fc53d7](https://stellar.expert/explorer/testnet/tx/78fc53d73f7b0bc5e1d0e20bd9afc8d72f176dfa15a3688917f016c6c569d35a) |
| Finishing early is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Recovery finishes | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [60a379fb](https://stellar.expert/explorer/testnet/tx/60a379fb8d693fcbf1828d30f981b634191d922535d914e0e4476b0b83e3c6b5) |
| The old key is revoked and the vault is open | succeed | as expected | revoked true, freeze none | - |
| The old key can no longer spend | be refused (#3002) | as expected | refused #3002 UnvalidatedContext (in simulation) | simulation, no ledger entry |
| The new phone spends $5 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels; balance $85.00 | [e28b7d53](https://stellar.expert/explorer/testnet/tx/e28b7d53928c01e86b7719f065a89fb95b2749181a033e7cbe0d2efd6e3c09eb) |
| Stolen: the coffee. Saved: the rest | succeed | as expected | balance $85.00 after $10 stolen and $5 spent by the owner | - |
| Second vault for the other attacks | succeed | as expected | accepted, fee paid by Throwaway fee account | [60e01c8d](https://stellar.expert/explorer/testnet/tx/60e01c8d9903e937701278e6752bc5d70de635f72c10adddd5417d49c00d46b3) |
| Panic freeze with the freeze key | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [841bb46e](https://stellar.expert/explorer/testnet/tx/841bb46e5052637dab49334c164e0b0e5b2006dc45a702d7217306cd21108240) |
| A transfer signed during the freeze is refused while frozen | be refused (#107) | as expected | refused #107 (in simulation) | simulation, no ledger entry |
| Owner and the recovery key unfreeze | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [48bb4be8](https://stellar.expert/explorer/testnet/tx/48bb4be8ae032c277d7c3a856f4c654cd62cc704feb29392c047814ef12518dc) |
| A transfer signed before the freeze is refused afterwards | be refused | as expected | the signature no longer verifies: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier (in simulation) | simulation, no ledger entry |
| A transfer signed while frozen is refused afterwards | be refused | as expected | the signature no longer verifies: Error(Auth, InvalidAction), from Error(Crypto, InvalidInput) in the verifier (in simulation) | simulation, no ledger entry |
| A fresh signature for the same transfer works | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [4c789b6e](https://stellar.expert/explorer/testnet/tx/4c789b6e809099f33cd5c5fe992a5eec3f3af0bb2e289cf6357896b43893b364) |
| Burning the dollars is refused | be refused (#135) | as expected | refused #135 OwnerExternalCallBlocked (on the ledger) | [bb2a66a6](https://stellar.expert/explorer/testnet/tx/bb2a66a662d1df37c872b4af499c34e62407847d95c0200cf97c590c54129b39) |
| A high-S signature is refused | be refused | as expected | refused: Error(Auth, InvalidAction) (in simulation) | simulation, no ledger entry |
| First $10 payment | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [313ab851](https://stellar.expert/explorer/testnet/tx/313ab851f24f6b6bfa2955dc8be46d6b523daec970a906d78d8bafb717c999e4) |
| A second $10 the same day is refused (limit is $15) | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [0f457f9b](https://stellar.expert/explorer/testnet/tx/0f457f9baa96e11e320939cf71bb7ccff1c6e19a499096389e0124615914a068) |
| Thief queues $85 | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [27e90c94](https://stellar.expert/explorer/testnet/tx/27e90c94287e82e65820db87e3e3eeb7ef6388b5754786f8d68157e5741be334) |
| Running it before the delay is refused | be refused (#114) | as expected | refused #114 TimelockNotExpired (in simulation) | simulation, no ledger entry |
| Owner cancels it | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [72d9cc53](https://stellar.expert/explorer/testnet/tx/72d9cc532c5d36d70c8f922d04440256b87fb56c9cface93bf65e5572fe5d31c) |
| The cancelled transfer cannot run | be refused (#138) | as expected | refused #138 QueuedItemNotFound (in simulation) | simulation, no ledger entry |
| Draining directly after the cancel is refused | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [1ea6c021](https://stellar.expert/explorer/testnet/tx/1ea6c0214db714c0365e9deea74d1dea76f287048797cc95adaad2ac1c4fc110) |
| Recovery starts with the recovery key | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [8b07b8d8](https://stellar.expert/explorer/testnet/tx/8b07b8d8c46659abb15e69ed76fdb691adfe89ddb8f3139ca3370625b97fe502) |
| Owner alone vetoes it | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [93203dba](https://stellar.expert/explorer/testnet/tx/93203dba209009e9145e099e48ba30d53061711cef9c601d8f186f73c12296b5) |
| Spending right after a solo veto is refused | be refused (#134) | as expected | refused #134 ExceedsInstantCap (on the ledger) | [96fb55fd](https://stellar.expert/explorer/testnet/tx/96fb55fde996b5d70f2e7c22e139a4ca9882a5e521b741c8aa8b833b967c45b1) |
| Recovery starts with two guardians | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [263bdae6](https://stellar.expert/explorer/testnet/tx/263bdae6996e6582890265d85064987e57723a083af09b0adeebe9f654abe87c) |
| Owner and the third guardian veto it together | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [f03f9dca](https://stellar.expert/explorer/testnet/tx/f03f9dca7c8666ee114886466141e1dccc7a9e5819de3fe539f04bc723c88a24) |
| The panic key cannot move money | be refused (#3002) | as expected | refused #3002 UnvalidatedContext (on the ledger) | [a01c2f72](https://stellar.expert/explorer/testnet/tx/a01c2f727466ffb41766d3bac3b82538f458639863b323bdfec41ccad062542d) |
| A vault with production delays | succeed | as expected | CBZKL4E53VLZF3NJTDVPXQACU57DJ4RJP2MC4Q67X6XOUTJ2Y3B2AUSU: transfers wait 17280 ledgers, recovery 34560 | [8340170d](https://stellar.expert/explorer/testnet/tx/8340170d715b1a64e40a126bf92d022a32d9c38857447266411f3035c148260b) |
| After the delay the thief collects: this round is lost | succeed | as expected | accepted, fee paid by OpenZeppelin Channels | [b46f27a3](https://stellar.expert/explorer/testnet/tx/b46f27a3c412a56e02eddd6d822a42b28f154d94c4533b100f7f8c88ce5d71ee) |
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

In the same run the $85 instant transfer (#134), the veto after the panic (#137) and a $5 payment while frozen (#107) were refused in simulation, so they have no transaction. The vault ended open, with $90 in it. The phone run did not cover spending with the new key or the watch page's notification.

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
