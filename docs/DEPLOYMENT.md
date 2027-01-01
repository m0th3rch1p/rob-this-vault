# Deployment

Stellar testnet, except for [the robberies](#robbed-on-the-main-network) and [the alarm](#a-hidden-alarm-on-the-main-network) on the main network. Testnet is reset from time to time; after a reset its ids below no longer resolve and the run has to be repeated.

## Contracts and vaults

<!-- BEGIN:evidence-contracts -->
| Contract | Id or wasm hash | Put there in |
|---|---|---|
| smart vault code | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` | [6f82c755](https://stellar.expert/explorer/testnet/tx/6f82c7552c87ab5495422dc32ee3bb239081757237aa6be686144d2887c2844a) |
| passkey verifier | [`CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW`](https://stellar.expert/explorer/testnet/contract/CCPVK2R5MOFGIGZMQDIXJHJAVGT325VAHTLYMZYL5KEOBGX6BODYXZFW) | [b1d723f3](https://stellar.expert/explorer/testnet/tx/b1d723f34ef249048b061da724a66011f8f4af927e69aede41a0ef03fe0d138e) |
| software key verifier (P-256 and ML-DSA-65) | [`CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4`](https://stellar.expert/explorer/testnet/contract/CAVTLGW43OLUEZ6B3JVG47UHMMADRWKGVOWS6WPUYRJOHDOFT5DY36V4) | [2512b62b](https://stellar.expert/explorer/testnet/tx/2512b62b9b14170a47212c2127a310f9ded81f529b0e1e2d81c97d9f3ee7b862) |
| test dollar (USDC) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | not ours: Circle's, for tests |
| the latch | [`CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH`](https://stellar.expert/explorer/testnet/contract/CCAVCLXBMQE335W63JFKGQ5DDG4NELTVP53QMP5L55ADP4ZPXRDY4SSH)<br>`9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` | [07b305a3](https://stellar.expert/explorer/testnet/tx/07b305a3840c24d1dd01f5223560bc9d8059919783b0c6ec9de729eb109871c0) |
| vault: demo | [`CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5`](https://stellar.expert/explorer/testnet/contract/CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5) | [7859a5d9](https://stellar.expert/explorer/testnet/tx/7859a5d9517595b100ca5cc4bc7093dfbcdfa92c56ff33df38dd8fae8bb1a6f6) |
| vault: production | [`CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY`](https://stellar.expert/explorer/testnet/contract/CDLV2HPXQH37RUYXTLXSHAG5JUYSIERKCPN3J4ZA7YT6ZTQCFZKYQLGY) | [e0ecae67](https://stellar.expert/explorer/testnet/tx/e0ecae67589428c079fc2be08c0a7db49521aea6c58aa5851139a67e2928886c) |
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

Any static host works. `web/dist/_headers` holds the Content-Security-Policy and related headers in the format Cloudflare and Netlify read; `web/wrangler.jsonc` names our project on Cloudflare Pages. Other hosts need the same headers set by hand. Passkeys need HTTPS, or `localhost`.

Live URL: <https://rob-this-vault.blackcat.co.ke>

The same page is also at its earlier address, <https://rob-this-vault.pages.dev>. A browser keeps a passkey for one address only, so a vault that was made there opens there.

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

## The alarm PIN on a physical phone

On 30 December 2026 a low-priced Android phone (itel, Chrome 159) played both sides on the live page. First it was the owner's: a vault with a real fingerprint in 24 seconds, then $85 with each PIN. The two screens after the payment are the same in all 1,162,800 pixels of the phone's picture. Then it was the sister's, with the page closed, for eight vaults that paid with the alarm PIN on another computer. Nobody reacted, so the alert service froze each vault by itself, about two minutes before the money could leave.

<!-- BEGIN:evidence-phone-alarm -->
Vault: [`CDLFQGCY75SGJ6IK7VJDMTBYKURHKDH2OZ5BI6QV7SOCMW3I7PN27T43`](https://stellar.expert/explorer/testnet/contract/CDLFQGCY75SGJ6IK7VJDMTBYKURHKDH2OZ5BI6QV7SOCMW3I7PN27T43), 2026-12-30.

| Step | Time (UTC) | Transaction |
|---|---|---|
| The owner makes a vault, with a fingerprint | 07:36:57 | [4d8f30bd](https://stellar.expert/explorer/testnet/tx/4d8f30bd79408f69d15afc0c9ffb323b4d52465c84522c91755f6306a3e224e0) |
| The owner sends $85, with the PIN | 07:37:52 | [3df0250f](https://stellar.expert/explorer/testnet/tx/3df0250f4a296d524ccb9ea1364702caeba98b3155a6cc3ada566d686aa5fd62) |
| The owner sends $85, with the alarm PIN | 07:38:17 | [372f064a](https://stellar.expert/explorer/testnet/tx/372f064a91c748e699f3315f624527287850300d84d15276fbe3398301ba8958) |
| The alert service freezes the vault | 07:45:42 | [40e60955](https://stellar.expert/explorer/testnet/tx/40e609557b91151656b6083c04cc33a5ecb15d7f89f129b31956e6da7cc94902) |

| Vault | The alarm was in the ledger | On the phone after | The alert service froze the vault |
|---|---|---|---|
| [`CBLBR7…`](https://stellar.expert/explorer/testnet/contract/CBLBR7DTDY4K4RLQN6IWPWF7CRSIZLQUTM2KFCL6AQQ3N6IUVYYUM3CK) | 07:50:27, [94afb6b2](https://stellar.expert/explorer/testnet/tx/94afb6b2e6655944de2abd475499dfe275fa23c704033a5072382dfe9f829c80) | 10.6 s | 07:58:22, [f85bb103](https://stellar.expert/explorer/testnet/tx/f85bb103f2b0cf4d41f1a056b738b7aaf10b9a898792aaceb8234e37112c3476) |
| [`CBVWHU…`](https://stellar.expert/explorer/testnet/contract/CBVWHUAVAGAGQ3UXCLIYMRLFSALAIQFVQXVMJGQXCZ7V2A4KH6ZGZXUO) | 07:52:22, [78166832](https://stellar.expert/explorer/testnet/tx/78166832b0cae3104b5d7f3a6c987688f22a4940ecebabc16aa3086183c3cb26) | 15.7 s | 08:00:02, [a8b0db3f](https://stellar.expert/explorer/testnet/tx/a8b0db3fdc872de549c9627f9dcb41727813eaab3e926c3213ac5d7fa8a3f95b) |
| [`CD3OMU…`](https://stellar.expert/explorer/testnet/contract/CD3OMUSTPNOCDAED2ANOWPDLPUDFPGFKFCCAWZO6U7W6AZZVYDKCDTZV) | 07:54:22, [4b6fd9f9](https://stellar.expert/explorer/testnet/tx/4b6fd9f9e14f63aafd111dabfd97a6cbd50d2129f482fe4fffb383abec1e0701) | 17.2 s | 08:02:02, [28b5f34f](https://stellar.expert/explorer/testnet/tx/28b5f34ffa55feee01d32e5b649f999290548e53a8ce93fcabaf83e9a5d12576) |
| [`CC4TZ6…`](https://stellar.expert/explorer/testnet/contract/CC4TZ6RLKX5VVUWJWA3MTH77I6M2KQRZPOHS56NNFKNLVJ6T2JQVE5YK) | 07:56:32, [01383b3f](https://stellar.expert/explorer/testnet/tx/01383b3fcce84fe06b99a035ea6c714b839f3c894efa26c2a49e8ff18b86452f) | 6.4 s | 08:04:22, [646e775c](https://stellar.expert/explorer/testnet/tx/646e775c37fa0047c826b9ae905d084cc73f305adf517596661797cb2aaaa066) |
| [`CA5BU3…`](https://stellar.expert/explorer/testnet/contract/CA5BU3JFLQCAR7FDYSRKEYYDDTTCBXL5QPFH7EAA4YP4LTUX6UD5K7DN) | 07:58:22, [c7af0646](https://stellar.expert/explorer/testnet/tx/c7af064680a1a24bcded3f66c313b385e26cbdf225393acad6802660fd9ea66b) | 16.1 s | 08:06:02, [715ae331](https://stellar.expert/explorer/testnet/tx/715ae3316f03edb30974f901780242b4253d2e545a66faafc40493bbe9462390) |
| [`CDX6BU…`](https://stellar.expert/explorer/testnet/contract/CDX6BU2CVIR4TMTNXL63IURSSMKGKT7IXJXGWC3OTK3DQ22WUTMH7RIN) | 08:00:32, [aadc66f0](https://stellar.expert/explorer/testnet/tx/aadc66f083718c0676997c3c2aa86cb5c2fcb79c168f11abf84f506b71d96e7c) | 5.8 s | 08:08:22, [9dc0644b](https://stellar.expert/explorer/testnet/tx/9dc0644b7bcddd6e7d4526148a85c4de6c8b41084eb933a93ad95512345eeb71) |
| [`CCXXI6…`](https://stellar.expert/explorer/testnet/contract/CCXXI6Q6XJ3GEZVHZO74IUV54SCPNAB6U5BIKUVM35ROCSQDR7UFLBUN) | 08:02:22, [b3432d70](https://stellar.expert/explorer/testnet/tx/b3432d70859415fae77eea05d4edd9b6110d6d6119dcdd3c281da64c896fab03) | 16.8 s | 08:10:02, [b38a557c](https://stellar.expert/explorer/testnet/tx/b38a557cec50c11ea4f722b4beb2910b70b021df63187ce80a224561b640b165) |
| [`CBXD4I…`](https://stellar.expert/explorer/testnet/contract/CBXD4ICQBOETJ45WSYPQMZR3PTG5LTOTRXKRBZI6YTI4OHYF6LZVNFC3) | 08:04:32, [1bc4e053](https://stellar.expert/explorer/testnet/tx/1bc4e05396ef92c6c229717c9cbf1687defc12a9a3f90fff3cacc4ed1795eb8f) | 6.2 s | 08:12:22, [ad54782e](https://stellar.expert/explorer/testnet/tx/ad54782ee47d35befa11883d6c45a3856e7dbbaeabaaeb01158969940767fc8e) |
<!-- END:evidence-phone-alarm -->

The seconds come from the phone's own log, so they are not on the ledger. The payments and the freezes are. Before these eight, the same phone had shown us an alarm that got lost behind another alert: [what we found, and what we changed](../push/README.md#what-chrome-on-android-does-with-an-alert).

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

This is the case where nobody watches for hidden alarms, so the alarm PIN freezes the vault at once. The 180 payments of the test with the hidden alarm are in [testnet-demands.json](../testnet-demands.json); [how they were compared](HIDDEN-ALARM.md#what-was-checked).

Two owners, each with a PIN and an alarm PIN, are told to pay the same amounts at the same time. One types the PIN, the other the alarm PIN. After every payment the script compares what the two phones show, then reads both vaults from the public network the way a trusted person's page does, without a key. In this run it also measured how long each phone took to answer, with the app's own seven-second minimum switched off.

<!-- BEGIN:evidence-forced -->
Vault of the owner with the PIN: [`CCQKP3HBF4P7FWKB22Q6L6N7TCQRMNGSVMP4YLCTXVBKBGL55UAV7W5V`](https://stellar.expert/explorer/testnet/contract/CCQKP3HBF4P7FWKB22Q6L6N7TCQRMNGSVMP4YLCTXVBKBGL55UAV7W5V). Vault of the owner with the alarm PIN: [`CAE2P2TGAH5X4X3KIHLENSJSO6RYNC67JZJ5PDECF3YTMPNXDW5NGTL7`](https://stellar.expert/explorer/testnet/contract/CAE2P2TGAH5X4X3KIHLENSJSO6RYNC67JZJ5PDECF3YTMPNXDW5NGTL7).

| Step | Should | Transaction |
|---|---|---|
| A vault with a PIN and an alarm PIN | succeed | [2c2ef1b2](https://stellar.expert/explorer/testnet/tx/2c2ef1b2b7edecebf176d60f4d9f2ccf76c01175eee02b3261fb68c7a2f7c15f) |
| Another one, for the owner who is forced | succeed | [47d8be50](https://stellar.expert/explorer/testnet/tx/47d8be50d0a9a536413119710858ef5b1e3afb44e920f5792e41c2244344f3b2) |
| PIN: $10 is paid | succeed | [b1402d73](https://stellar.expert/explorer/testnet/tx/b1402d730d7b8b6680c3675b3fefaf2445827e7442335a2fde01f6bcda4cbf51) |
| Alarm PIN: $10 is paid all the same, from the pocket money | succeed | [a533ae8a](https://stellar.expert/explorer/testnet/tx/a533ae8af6b0dbe67592e9863836675e35b402ec5649fdccda37fe995a19562c) |
| Alarm PIN: the vault is frozen right after | succeed | [38f486f5](https://stellar.expert/explorer/testnet/tx/38f486f598578b9b5cbbda31b69e37a7cc0f13b09ed42d2440b2d67ea22f97c2) |
| PIN: $85 waits | succeed | [9f6dec0b](https://stellar.expert/explorer/testnet/tx/9f6dec0b10c7327b4e1677b1b70fbceda136fea30ae463f22563dfbc2da3043c) |
| Alarm PIN: nothing is sent, the freeze is repeated | succeed | [6aa16637](https://stellar.expert/explorer/testnet/tx/6aa16637b6b983e6f37f485248ded631c214b767c0020626dc753b127693bd76) |
| Safe again: the owner and the recovery card open the vault | succeed | [2eba2147](https://stellar.expert/explorer/testnet/tx/2eba2147b9603f888b656848919f2bd57cc3697880d5d418675183311ba83ed9) |
| The PIN pays again | succeed | [dd02e4dc](https://stellar.expert/explorer/testnet/tx/dd02e4dc479d8ec41b220d30b050a7867f43224205b7ec5a6c38034013938935) |

Seconds until the phone answered the $85 payment, round by round: 16.1, 13.8, 14.3 with the PIN; 15.2, 14, 15 with the alarm PIN.
<!-- END:evidence-forced -->

Repeat it with `npx tsx scripts/forced.ts` (about 3 minutes, new vaults).

## Robbed on the main network

The same programs as on testnet, byte for byte, and the same story. [A script](../scripts/mainnet-vault.ts) plays everybody in it. First the vault: the robber has the phone and makes the owner pay, once with each PIN. The script finds the alarm on the public ledger with the sister's key, and sends a freeze that was signed beforehand, which throws out both payments. Then two guardians move the vault to a new phone. The alarm key of that vault is public now, so you can read the alarm too. Then a wallet of another make: it runs the program of Stellar's Smart Account Kit, its owner puts the latch on it with one signature, and it is robbed too.

**The second vault is for you.** Its phone is still in the robber's hands and still owns it, and it is frozen. Both keys of that phone are public. The one that pays is the SHA-256 of `rob this vault: the key of the stolen phone`, and the one that calls for help is the SHA-256 of `rob this vault: the alarm key of the stolen phone`. `npx rob-this-vault` signs four ways to the money with it, and so does the button [on the page](https://rob-this-vault.blackcat.co.ke/#rob). They only ask the network what it would do ([open-vault.ts](../sdk/src/open-vault.ts)). You can also send it for real. If you get the money out, please [tell us](../SECURITY.md).

It cost us nothing: a free service paid the fees in this table, [as it did before](#a-hidden-alarm-on-the-main-network). The money is KALE, a coin worth next to nothing. Payments wait a real day here. The recovery and the latch wait a minute, so that one run can show them; a real vault would have two days.

<!-- BEGIN:evidence-robbery -->
| 31 December 2026 | Contract ID | WASM hash |
|---|---|---|
| Robbed vault | [`CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY`](https://stellar.expert/explorer/public/contract/CCCNMQAX3BCA2AMEHTGFKKSSQGVT4GPSPAGTJWHLEFVOYXJSPKA5NJIY) | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` |
| Public challenge vault | [`CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2`](https://stellar.expert/explorer/public/contract/CBQB65KRQLYWCTKUFIIT7AY7EJH7Q3DZEOBLFN55BZVBIE4QYNEX63W2) | `dc9273f3a97a1c11e1620d4c157db97410074f0f1ca645c31c941521364a410b` |
| P-256 verifier | [`CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG`](https://stellar.expert/explorer/public/contract/CBWC663SFXGVWCGIZHK3DF6I6VMWHXIYGYWPCOBVQFU3NELK5DRHXFLG) | `76dc90cda7b24de8060115c168efdcc3a9eb8e1ce552e8661e9d1b81ac943bf1` |
| WebAuthn passkey verifier | [`CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2`](https://stellar.expert/explorer/public/contract/CBGWAFBE52TNINZXXJ7XBDCUTQRJLCFY62Q2672ZIP3KDPVEMVGPMDT2) | `12b2f31cee89aa9f29c31a51e70837ba45159e8ffa6552ddff304c5a9f85aa70` |
| Latch policy | [`CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX`](https://stellar.expert/explorer/public/contract/CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX) | `9082c1c01bba724201791d82983ee43b84c0a92d874f9794247153026a7045af` |
| Unmodified Smart Account Kit wallet | [`CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S`](https://stellar.expert/explorer/public/contract/CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S) | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` |

**Vault sequence**

| Step | Ledger result | Fee (XLM) |
|---|---|---|
| The program of the vault | [2e308ac1](https://stellar.expert/explorer/public/tx/2e308ac1180fae68996180ea82d52092d726b25fcf9f326ef098d3cc5dd704e0) | 80.5175 |
| The program that checks its keys | [c8fd5323](https://stellar.expert/explorer/public/tx/c8fd532317e2934def77ea36f4d27983d9cd18c198f0221d09241c5ca34a69ef) | 5.2953 |
| The program that checks its passkeys | [be7b8e60](https://stellar.expert/explorer/public/tx/be7b8e60c92297937d5fe9478acf5cccde178e3239e8f5598db68aa25097b355) | 16.8333 |
| The contract that checks keys | [349a2103](https://stellar.expert/explorer/public/tx/349a2103d897b28d912b1d5f23c633bf65a2320d47951a291b8f3f5620e90f08) | 0.0185 |
| The contract that checks passkeys | [90a9ea66](https://stellar.expert/explorer/public/tx/90a9ea66309f10a8bd238d81274c4b8b52cba78085787b659f216e8de4ac0290) | 0.0185 |
| The vault | [1df17ed7](https://stellar.expert/explorer/public/tx/1df17ed7f5505c87b343ba44f1c5eb1e9ec304701a4f7cbf7fc8ae0c84cac9fb) | 1.5954 |
| 0.1 KALE goes into the vault | [fd7bc0b7](https://stellar.expert/explorer/public/tx/fd7bc0b759932fc03a5bb12eb3b19d63ca73c8559da4772fc952987f77e4bcd1) | 0.0388 |
| The robber makes the owner pay 0.01: it goes at once | [7dd8459b](https://stellar.expert/explorer/public/tx/7dd8459b941f5c83a850f0f20923c13dca5dcac74ce7698763d7d2ce862a6b0e) | 0.0202 |
| The other 0.09 at once | refused, #134 |  |
| Somebody else may take it later | refused, #135 |  |
| 0.04 with the everyday PIN: it waits for a day | [1abb6a8f](https://stellar.expert/explorer/public/tx/1abb6a8f20d292ed1aa42b7a52b620035f9dc0854eb593205d7429ad297376b5) | 0.0639 |
| 0.04 with the alarm PIN: it waits for a day | [17334a05](https://stellar.expert/explorer/public/tx/17334a05db99ee1cbde0f185b4a49da7184a4ea8c745d989441853bec4a8fe0e) | 0.0405 |
| The robber takes the first 0.04 now | refused, #114 |  |
| The freeze, signed beforehand, is sent | [22dee0b8](https://stellar.expert/explorer/public/tx/22dee0b825aeaa5ea66031756aabafab39e103b9b60cc9769326403f429d0e34) | 0.0067 |
| 0.001 while the vault is frozen | refused, #107 |  |
| Two of the three guardians move the vault to a new phone | [ff1cba3e](https://stellar.expert/explorer/public/tx/ff1cba3ea6e812e2ec2fc93ba8eec7582e151ccf08bdcb2ad5a31c92c1ba600a) | 0.0634 |
| The robber cancels that | refused, #137 |  |
| It is finished before the wait is over | refused, #114 |  |
| After the wait, anybody finishes that | [06376e89](https://stellar.expert/explorer/public/tx/06376e89446767ea2c123424f0cccd3e34e9edc717b454d9ecc4ea7514d883e6) | 0.3762 |
| The stolen phone asks for 0.001 | refused, #3002 |  |
| The new phone pays 0.005 | [9e87d65a](https://stellar.expert/explorer/public/tx/9e87d65aa4a6c78ccecbad8a177bf4c60a5ce5924b9cdc0498a7d7f7faaa0a5b) | 0.0203 |
| The new phone and the recovery card throw out the alarm key of the stolen one | [1b5dc216](https://stellar.expert/explorer/public/tx/1b5dc216266e15ece0ff24d733efc85d2c9c4f1b95330125dd25b5c7fc1afa19) | 0.0030 |
| A second vault, for everybody to rob | [5e09cffb](https://stellar.expert/explorer/public/tx/5e09cffbfde499c24eba7f57122270fd605f176d1a154d9790989350a8608f9d) | 1.5954 |
| 0.05 KALE goes in there | [0fd607aa](https://stellar.expert/explorer/public/tx/0fd607aa00baaa4f9f30594c27bc5a9444efc97aa9318d714b84cb149a2067cc) | 0.0388 |
| Its freeze is sent, and it stays frozen | [b8ca778b](https://stellar.expert/explorer/public/tx/b8ca778ba5b5b0b446c4a3e8ba1a5d9f8a1d10ac0d9727c1ab7dca1619e16191) | 0.0127 |

**Latched Smart Account Kit wallet**

| Step | Ledger result | Fee (XLM) |
|---|---|---|
| The program of the latch | [39eb7fff](https://stellar.expert/explorer/public/tx/39eb7fffc45934883ac6d11a35010e7ff38afa2cb54e324c87bf9c1191438dd2) | 30.7768 |
| The latch | [37376d6b](https://stellar.expert/explorer/public/tx/37376d6b6c141298d5a48d32f2c7ab9bb46aed9b73a837d809ecdaef57538e62) | 0.0185 |
| The sister's wallet | [cbfbbe68](https://stellar.expert/explorer/public/tx/cbfbbe689216cdfbfbef920e8da1e35e9b41704ca4ddd442b69b4350f962616b) | 0.1601 |
| The brother's wallet | [546d0c92](https://stellar.expert/explorer/public/tx/546d0c92e91597aacf547056f8b9c92ad244cd9c560b46c7a207aecc35e71019) | 0.1601 |
| Without the latch, the wallet's key sends 0.03 at once | [d31801fb](https://stellar.expert/explorer/public/tx/d31801fb8d651360e9d37fb62a7b9f635b1cc7b50b069414f8fe0f0796dc78a1) | 0.0013 |
| The owner puts the latch on, with one signature | [a8f54a92](https://stellar.expert/explorer/public/tx/a8f54a92082f51beb52d837048d81368677ebbaf04f49807e6d5c460da6167bc) | 0.2084 |
| The same key asks for 0.06 | refused, #7705 |  |
| The robber takes the latch off | refused, #7705 |  |
| The robber adds a key | refused, #7705 |  |
| The robber replaces the wallet's program | refused, #7705 |  |
| 0.01 goes at once: it is under the day's limit | [c19add8f](https://stellar.expert/explorer/public/tx/c19add8fa9f97180d48d7c3651c3e4f5cd842cc8fd0ef670c196c94591f84a10) | 0.0136 |
| The robber announces 0.05: it waits | [d79e338a](https://stellar.expert/explorer/public/tx/d79e338a219ace169815dd3024048f73b0b4c5492efa00b8a765641dfa244337) | 0.0547 |
| Somebody types the code from the paper on another phone | [5d6ec48e](https://stellar.expert/explorer/public/tx/5d6ec48e3398b450e3f09b62e7a9744523ecf080f15937b4518d56ee4b7c9729) | 0.0006 |
| 0.001 while the wallet is frozen | refused, #7704 |  |
| The sister votes for a new key | [75b42a06](https://stellar.expert/explorer/public/tx/75b42a06863ea065ce31a612a923cb905699c1a2112fb2110b4c1e39f6ab49a5) | 0.0887 |
| The brother votes for the same | [3e5d0fca](https://stellar.expert/explorer/public/tx/3e5d0fca22f97399174fa97a6b457d883fd9a66dbd25b4dea06cb57a571d140c) | 0.1628 |
| After the wait, anybody puts the new key in | [0a1d4000](https://stellar.expert/explorer/public/tx/0a1d4000f846b4278bb69b5097a18c0995bca8dd142e616d83bf170ae36a52c0) | 0.0773 |
| And takes the stolen one out | [2da9bac9](https://stellar.expert/explorer/public/tx/2da9bac91fbef01b000112fe117bccbf34fd42a876307d6ef599acfaf776b6fc) | 0.0015 |
| The new key pays 0.005 | [36573b98](https://stellar.expert/explorer/public/tx/36573b98f71e41f14b6ee33f58c611af2f27afcc7fb4605f79460646d2bd376c) | 0.0511 |
| The stolen key asks for 0.001 | refused, #3016 |  |
<!-- END:evidence-robbery -->

The first 0.04 cost more than the second, [as it does with either PIN](ALARM-PIN.md#why-the-first-of-two-payments-costs-more). A refusal leaves no transaction: the free service does not send what the network would refuse, so those lines are what the network answered when it was asked. `./demo.sh verify` asks again. `npx tsx scripts/mainnet-vault.ts --rehearse` plays all of it on testnet with new keys (about seven minutes).

## A hidden alarm on the main network

The alarm is only another number in an ordinary payment, so it works in wallets that we have nothing to do with. This one runs the program that Stellar's Smart Account Kit installs on the main network, as it is. The alarm needs nothing of ours there.

It cost nothing. OpenZeppelin's [free service](https://docs.openzeppelin.com/relayer/guides/stellar-channels-guide) paid the network fees, and the wallet earned the money it paid with: KALE, a token that anybody can [farm](https://github.com/kalepail/KALE-sc) by looking for numbers.

<!-- BEGIN:evidence-mainnet -->
Wallet: [`CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S`](https://stellar.expert/explorer/public/contract/CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S), 30 December 2026 (WASM hash `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`).

| Step | Transaction |
|---|---|
| The owner's wallet | [3faa56d9](https://stellar.expert/explorer/public/tx/3faa56d91ae402ccadf2b53ca65ab48a15fa8405561a0994a3440b5e5c2f9fcb) |
| The robber's wallet | [cc52adfc](https://stellar.expert/explorer/public/tx/cc52adfc52da35119d5650c0fa9da1f4c1b98710ca6c12336545b9a39ad9a597) |
| The wallet plants | [a6317e47](https://stellar.expert/explorer/public/tx/a6317e47df8c5164b533ed9c7c9010b97bf263cd98524535fcb1b1773d2b8ba9) |
| The wallet works | [d5f60217](https://stellar.expert/explorer/public/tx/d5f60217e1e166497b0d2bf9c613b1fcc35f9bbfb81af856472b174db098ab33) |
| The wallet harvests | [d45a81c1](https://stellar.expert/explorer/public/tx/d45a81c19b7aa978db2d10d762a69bf9afc345dad543810e7129be356692bbfb) |
| Paid with the everyday PIN | [80cc8f58](https://stellar.expert/explorer/public/tx/80cc8f58fe891a6d6a1a8acdda280a706968c16dd246107c77bf897d75036583) |
| Paid with the alarm PIN | [bfda2ae9](https://stellar.expert/explorer/public/tx/bfda2ae9d48f3a3d7954dc077ab66caa60ab89688276b5d3576e35d4a179b819) |
<!-- END:evidence-mainnet -->

Of the last two, the first cost more, because it also paid for storing the receiver's balance. [That has nothing to do with the PIN](ALARM-PIN.md#why-the-first-of-two-payments-costs-more).

The alarm key of this wallet is in `mainnet-alarm.json` on purpose, so that everybody can read the alarm: `./demo.sh verify` does. From an empty `.cache`, `npx tsx scripts/mainnet.ts` does it all again with new wallets (about 15 minutes).

## What it costs

<!-- BEGIN:evidence-costs -->
The duress nonce adds zero on-chain fee overhead. Measured [on Stellar mainnet](#robbed-on-the-main-network) on 31 December 2026, standard Soroban resource fees were 1.6 XLM to deploy a vault (~17 US cents), 0.02–0.064 XLM per transfer (under 1 cent), and 0.21 XLM to attach the latch policy. Wallets can sponsor all fees via relayers such as [OpenZeppelin Channels](#a-hidden-alarm-on-the-main-network).
<!-- END:evidence-costs -->

## The alarm in other wallets

A wallet's program gets the hash of what was signed, and never the number in it. So the alarm should work in every smart wallet on Stellar, whoever made it. We tried that with the most common programs of four makers. The script fetches each of them from the main network by its hash, makes a new wallet with it on testnet, and pays the same person twice, 15 XLM each time: once with the everyday PIN, once with the alarm PIN. Then only the shared key can tell the two payments apart, and it reads the place out of the second.

<!-- BEGIN:evidence-any-wallet -->
| Implementation | Mainnet WASM hash | Mainnet instances | Normal PIN tx | Duress PIN tx |
|---|---|---|---|---|
| Passkey Kit | `ecd990f0…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CBHQY22UAYKGC57JMBKKIQXL34KRSUKA2FYFTV6PAKCTFPAVCXHIZ6UI)) | 4,624 | [223fbf34](https://stellar.expert/explorer/testnet/tx/223fbf3438677380824409818190bae6ae2c283ef73eebcb66b272a57f930f67) | [3edd6e28](https://stellar.expert/explorer/testnet/tx/3edd6e281d7b258aa6a73132ab40ba425f32513c88f44c56edb3c85a68ca7471) |
| Passkey Kit | `0c0a264d…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CCRAU2L3RHVG3QMXUBBTPAQVFBLVN6WMB3KOKYMR24WIO5URQPXIGVZ3)) | 809 | [050575d4](https://stellar.expert/explorer/testnet/tx/050575d474be37de8f17cab404cfaf61c056dd5169578e25f145350ede597dc9) | [daae1e5e](https://stellar.expert/explorer/testnet/tx/daae1e5e4687a5c3273cfcbbd40714c20173657d0a282a9cc612aa5c2bd292c8) |
| Passkey Kit | `b62f6221…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CBTMZ45KF3SHM2C2ULVBYEJZNGS76AVMUVI7GLVOGDKSYWZLCPBBX4IB)) | 773 | [f6baaed7](https://stellar.expert/explorer/testnet/tx/f6baaed758ffcd8363bb4fa5f8c6ab3588995863cf7746afeb0095532fe93439) | [06488606](https://stellar.expert/explorer/testnet/tx/064886064eea72ed5054a73070adea1f23fb18b568c497537acc518df283493f) |
| OpenZeppelin | `1b5f4534…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CCIKNPSI7VFSD7LOTZ5AFC3HCVGXNQ5OLKICLMOYSFWFYRCO3T6KUCMW)) | 2,200 | [2dd3eb3d](https://stellar.expert/explorer/testnet/tx/2dd3eb3d6d19f9b462b8587884bc963815be6e1de5155e5534c2e7960df1e875) | [19691aa0](https://stellar.expert/explorer/testnet/tx/19691aa0dc38faf7dc9e6f8d58b51e1c34ace41d9dd7d912e9623fa135524aba) |
| OpenZeppelin | `5adc5d52…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CBWGYJ6C65RVWIKJOL3RVCY4BL7YOQUMB32LHAX3LRTAVWZNO2FJA7RR)) | 1,552 | [8597920f](https://stellar.expert/explorer/testnet/tx/8597920fb5ca5dc6a7ebf730a2f43f5fade4ebca45aaf3bb7b351ff63fb3b0e7) | [d0b5c0b0](https://stellar.expert/explorer/testnet/tx/d0b5c0b0b59dd375b98edda97c5d5d0298616e3ccabf4905acca4a346b359f06) |
| OpenZeppelin | `f340242d…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CAQ2HPKT3GLKOL4JI4MIJEPUC6EGG5REKKIJNWEYJEKKMZHQUXVHS7YV)) | 1,548 | [8359d084](https://stellar.expert/explorer/testnet/tx/8359d084ac6f274e2936df1816cb28209cb2f7e023bc16cf4ddbb514ec5b1da3) | [a27ec12e](https://stellar.expert/explorer/testnet/tx/a27ec12e47c2ea1bbd44030892fdb20728510ecab2490c1afc5daf44bda2fcac) |
| OpenZeppelin | `a12e8fa9…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CATOISS6KOCCXMO23A2BF4LUTVNMHC6GJNLP4GVFNYC3AZPNZPQT4WZJ)) | 249 | [ba1b37ae](https://stellar.expert/explorer/testnet/tx/ba1b37ae4272c7d3d71b130269e86dcb9a16e5f036dbeef93c89c87d29cb5d75) | [45e94084](https://stellar.expert/explorer/testnet/tx/45e940848326b3bc54a7e4b4b664b8c19141ff16612614cdfd7a77a7d05e64b8) |
| OpenZeppelin | `c514d35e…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CC7TA4WRAFUP45MRJWXXQHFIUYH5EQ23HZRW4BVWJQG46RKDD6GPL45P)) | 216 | [ddea780f](https://stellar.expert/explorer/testnet/tx/ddea780f6104c138d4e8731d4827cac8f47c4a0c2c5700515542a3e224fe8839) | [15d0c14a](https://stellar.expert/explorer/testnet/tx/15d0c14a53032b701bfa753dc1bcf961612b9cd3455baf8344b3517abbbdb360) |
| Crossmint | `bfab576f…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CB6IHMNV3ADCUWXNJ7ZF7QJ6YAKKTWERO6NUNNWBSYAGOJQZFMH2L2JL)) | 1,316 | [6f40ca83](https://stellar.expert/explorer/testnet/tx/6f40ca83f89388d402d71586cac655250ff7dfc5a4615b6b1979620fb34c23c8) | [61ab2a94](https://stellar.expert/explorer/testnet/tx/61ab2a94192ab787eb0627fbd47143ca77dfbe39bdc286652af44543d7bdb312) |
| Crossmint | `76d2ba82…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CB7EBMHA2OUFLLKDG4T3OCLP2HH7NFM6V7XKQJ7L6RCDJA47HVWLRTCG)) | 322 | [63c4fdde](https://stellar.expert/explorer/testnet/tx/63c4fdde431560a2476f6d5f636336619ec048368d86ad41d2dbaca861d153c3) | [85bfdccc](https://stellar.expert/explorer/testnet/tx/85bfdccc6db802edae772a8307fe2f67fc8458a6147e6646b2ffd89253066596) |
| Crossmint | `f71b356c…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CBHHCTMEO5TEAVHYZSNA6674FTOFVH2LN33O2G5ZWEM2JCA3QPHFL7GU)) | 282 | [db272482](https://stellar.expert/explorer/testnet/tx/db272482ecae5c18a47008a2aa10f1986d571564123e33700769685a37212862) | [351e9dc4](https://stellar.expert/explorer/testnet/tx/351e9dc4d9cda6a05125eb498372eafbc82d297edb539a97d834b4198c6d7009) |
| Meridian Pay | `7ac3713a…` ([testnet instance](https://stellar.expert/explorer/testnet/contract/CA7PVSSJZGUCEDGCDHK5A7SP6X2WNOKYANUN3B7BKGXJ5WSSSMO3ER7X)) | 1,257 | [910c72fd](https://stellar.expert/explorer/testnet/tx/910c72fd598b8a175b799d1cc592663b6a18100c3798315b037ff4b70728d64f) | [b973e9ee](https://stellar.expert/explorer/testnet/tx/b973e9eee09a0248c6d4408d184416772f1c2e91f593ea01ee89abaa105fb43d) |

Together these builds account for 15,148 of the 17,280 smart wallets on Stellar mainnet. Their shared test duress key is published in `testnet-deployment.json`, and `./demo.sh verify` decodes all twelve alerts directly from the ledger.

[The Passkey Kit integration example](../examples/passkey-kit) runs against an unmodified Passkey Kit build: [this wallet](https://stellar.expert/explorer/testnet/contract/CCVV6LVJQIWE4754S3V7VDTCGTC43OTCSI7BZL6WKAIJPMCU253XH6FY) signed transfers under both [the normal PIN](https://stellar.expert/explorer/testnet/tx/1823e2675a139c971cae1cd4a7972ebb3ace7eeb5d79848ccde7091b3d8fa8d3) and [the duress PIN](https://stellar.expert/explorer/testnet/tx/563fb507207ae996ff4651cd77c47cd779b175fcbe919bb6e332fb995babe6fd).

**Classic Stellar `G...` accounts require no smart contract.** [This account](https://stellar.expert/explorer/testnet/account/GCHX42AZYISIYK6V5TFLWNUS73RLUCG4E5LFEQ4I7F5Z2INZHPDXJG57) sent 15 XLM under [the normal PIN](https://stellar.expert/explorer/testnet/tx/1e3f118e4a6fd3be23e0466abcb5de324f046ef8a962992554367f187f4683a6) and [the duress PIN](https://stellar.expert/explorer/testnet/tx/d2347babe04985b99745ec8f084eb290d961ad1893a17e309e9c56747010ef28) by encoding the 64-bit payload into [its `M...` muxed source ID](HIDDEN-ALARM.md#in-an-ordinary-account) ([runnable example](../examples/ordinary-account)).
<!-- END:evidence-any-wallet -->

`npx tsx scripts/any-wallet.ts` does it again with new wallets (under a minute). We asked none of these makers, and none of them knows us.

## Smart wallets on mainnet

[How many there are, and what one key can do in them](WHO-NEEDS-THIS.md#and-on-stellar): `npx tsx scripts/census.ts`. The copies below only read public data from mainnet too.

<!-- BEGIN:evidence-copies -->
**Tested against state-cloned mainnet wallets.** Between 22 December 2026 and 29 December 2026, 135 smart wallets published signer configurations on Stellar mainnet; 130 allow single-key full drains. We cloned their exact contract address, WASM bytecode, storage state, and USDC environment into Soroban's test host, substituting only a $100 test balance and a test owner key. Unprotected, that single key drained all $100 from 127 clones. With the latch attached, the attacker was capped at $15 while the remainder queued, the paper panic code froze the account, and 2-of-2 recovery helpers rotated the owner key. The remaining 3 contracts omit OpenZeppelin policy hooks; `attach` detects this cleanly and refuses to mutate them. Cloning real mainnet state also surfaced a composition bug before release: 41 wallets already carried an existing per-call signer policy that would deadlock unauthenticated guardian recovery, so `attach` now automatically registers a scoped recovery context rule when another policy is present.
<!-- END:evidence-copies -->

`npx tsx scripts/copies.ts` copies and robs today's wallets again (about 5 minutes, Docker).

## The latch on programs from mainnet

The script fetches five programs of wallets that were made with OpenZeppelin's library, by their hash, puts the same bytes on testnet, makes a wallet from each, attaches the latch and then plays thief, owner and helpers.

<!-- BEGIN:evidence-latch -->
| Mainnet WASM hash | Before latch: $30 drain | Attach latch | After latch: $70 drain | Unilateral detach |
|---|---|---|---|---|
| `c514d35e…` in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CCSMM5CQ6U7D6MF7SEGQECTZED46FFF64CGAO73EBGWLX3CRDA5JTYTZ) | paid [63d77d98](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73) | one signature [3398bfeb](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f) | failed [6c27da85](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d) | failed [c491beea](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0) |
| `1b5f4534…` in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CCQMRCNN3VWJMSJ422SVJDOC7PPCHBBXDGBNBA3DUZUFUTH6Q32S2C5V) | paid [0f54c49b](https://stellar.expert/explorer/testnet/tx/0f54c49ba5f02c12df7f4ba35fbeaec32ca0fe36c158b34b264f238c05662c6e) | one signature [27b2f833](https://stellar.expert/explorer/testnet/tx/27b2f8332f090a9abde790d6b8adc35e728f73c9c9997cfacb5eaa2d465dec2f) | failed [51fcb624](https://stellar.expert/explorer/testnet/tx/51fcb6246299bedca764bc5cbdca68be28d4e9d5fcde69702a273c9a8c3f7b04) | failed [0edf3f7b](https://stellar.expert/explorer/testnet/tx/0edf3f7b3a6c5e3768f596559f497addf76ea60b71a275afb811bb933700af76) |
| `f340242d…` in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CA4K3BQPNJT52TPIEOSJHMQSMY3KSSBMGE5OE73A3UP3VL2DCYAKSFKJ) | paid [f18d62ee](https://stellar.expert/explorer/testnet/tx/f18d62eef36bf8e9ec9fb40a44c084f12d722b2a977260376b4a253cc8c2304f) | one signature [0d1f4ecd](https://stellar.expert/explorer/testnet/tx/0d1f4ecd49f8ae078cdcaf9a55e048991b1c72b098cc522ad4e481ac8a60adf7) | failed [dd6df75c](https://stellar.expert/explorer/testnet/tx/dd6df75ce4811c1f3172aa8c921fdb439c06f0d4265269ddb94a512ee4531f49) | refused in simulation |
| `3e51f5b2…` in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CBEDA32VUT6TSP3HGWGZYEUMPPKO6ABCSRVFHMNPMIUXN32DU32G64UK) | paid [617ad215](https://stellar.expert/explorer/testnet/tx/617ad21582d5e633798d0694216e5ad6bf6a628505986aa2e9ce2f6e8fa65a6e) | one signature [cb101d77](https://stellar.expert/explorer/testnet/tx/cb101d770c905f16f89d50912a32c66e425d6953e4cecf4cbd70d4ca88988ad1) | failed [cf1e8833](https://stellar.expert/explorer/testnet/tx/cf1e8833f1b384a2754d39b8f2251a2c762faec1367bec2df074b8df4c5df340) | failed [6571c21f](https://stellar.expert/explorer/testnet/tx/6571c21fee040309d673d16d7b85ed7d3211d5731d02ff27a3f26555562372a4) |
| `91a2cd56…` in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CCXTE2RKSH7KU4RRYLAWFJJF65762AKE3QQTA6DIT75TZFUM4FTDA4CQ) | paid [c71cb044](https://stellar.expert/explorer/testnet/tx/c71cb04426394fcd9f08d790228e4d233dd5cb5c27754f5289ab7e69859d101e) | one signature [bf570c35](https://stellar.expert/explorer/testnet/tx/bf570c355a992f30d6cd5bae0c10b4195891d319f4cf26cce2a7a941b2694ca5) | failed [2ab95de8](https://stellar.expert/explorer/testnet/tx/2ab95de8d904c661b71dadc42b70f8402e766ad7bf8e8a34c8fa0ce0e0a9540f) | failed [2cf02324](https://stellar.expert/explorer/testnet/tx/2cf0232471e4c8f10609e87b5539b1cb1a393e54412c02c6f309737323801166) |
| `c514d35e…` (coexisting policy) in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CA5UV5HM6KWNEQH5GTBJRMI6V6AFPKZF4Q7MUJ44QCQY6KZ5GJDLHTKI) | paid [d5edd8ea](https://stellar.expert/explorer/testnet/tx/d5edd8ea84180f6f8779c75dc1efb6390816469b7134f1cac03a570ae85266b9) | two signatures [e8606ef3](https://stellar.expert/explorer/testnet/tx/e8606ef37fc79574daed5a53df4477c90dfcf63db1a831490d363f90ae2532a2) | failed [83d0e1cd](https://stellar.expert/explorer/testnet/tx/83d0e1cdda4b38f7a747e61d74093f6bcc5278286ba2e105624ec81149f31d5b) | failed [391eac5c](https://stellar.expert/explorer/testnet/tx/391eac5c381657ff1e05a76f1a43266d12f276457241e6767b161b591ba01bf7) |
| `f340242d…` (coexisting policy) in [testnet wallet](https://stellar.expert/explorer/testnet/contract/CCGKRVZFYWHFGRJM22BJJG6F7IXQHK7SDVVSNPRYAACDTRGM46TJ2LFL) | paid [863b80e9](https://stellar.expert/explorer/testnet/tx/863b80e9e5ac87996637f6469100478ccece3c7420128b7806da369acec405b8) | two signatures [a0269fed](https://stellar.expert/explorer/testnet/tx/a0269fede67283fc2a415e6672ddbe72541b9449d90344cd59dc28790fcec876) | failed [29ee85a7](https://stellar.expert/explorer/testnet/tx/29ee85a7ddd64606b64bb54ea2a1af3d1ce2358c5e48cf525d4ec4f7c11f7ceb) | refused in simulation |
<!-- END:evidence-latch -->

The first wallet, step by step:

<!-- BEGIN:evidence-latch-steps -->
Wallet: [`CCSMM5CQ6U7D6MF7SEGQECTZED46FFF64CGAO73EBGWLX3CRDA5JTYTZ`](https://stellar.expert/explorer/testnet/contract/CCSMM5CQ6U7D6MF7SEGQECTZED46FFF64CGAO73EBGWLX3CRDA5JTYTZ), running program `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`. Everything else waits 12 ledgers here, about a minute.

| Step | Should | Transaction |
|---|---|---|
| A wallet that runs this program, with one key | succeed | [8a2a27bb](https://stellar.expert/explorer/testnet/tx/8a2a27bb5a0131fba627572a18f6c875346c24948730ad45c32cf371522bbdae) |
| The wallet check says: everything, at once | succeed | simulation, no ledger entry |
| Without the latch the key sends $30 at once | succeed | [63d77d98](https://stellar.expert/explorer/testnet/tx/63d77d988f898d2d4a7eb77af08ef8ef7d53a961bc2d1a4ae70e3eeafbb59d73) |
| The owner attaches the latch, with one signature | succeed | [3398bfeb](https://stellar.expert/explorer/testnet/tx/3398bfebccf583136b54994c2be614827f5e950dccadc82c2064cfb13398933f) |
| The wallet check says: $15 at once | succeed | simulation, no ledger entry |
| The same key asks for the other $70 | be refused (#7705) | [6c27da85](https://stellar.expert/explorer/testnet/tx/6c27da85b75cc35297d5056ff9c2d9b757b85c59d67bd5cc12deda0b3007582d) |
| The thief takes the latch off | be refused (#7705) | [c491beea](https://stellar.expert/explorer/testnet/tx/c491beea30e4c41c120707467441e7ea2e30e14669a657dd7fe7501169d916a0) |
| The thief adds a key | be refused (#7705) | [0e496c55](https://stellar.expert/explorer/testnet/tx/0e496c55a1f3de5f56ee5ccf450f3dd8517ce861f72300bf059f671ad80f1ec9) |
| The thief replaces the wallet's code | be refused (#7705) | [35fc2cc6](https://stellar.expert/explorer/testnet/tx/35fc2cc6d1bd5b75a0cd82a2b51050f9a06389ce3346106d3c454a581c0c4c55) |
| The thief lets somebody else spend it | be refused (#7705) | [bab4f8a1](https://stellar.expert/explorer/testnet/tx/bab4f8a1bfbe706cf05c1b193c52573e34a81b7f40c91e4235951c3ba97df646) |
| $10 for lunch goes at once | succeed | [0a0b17f8](https://stellar.expert/explorer/testnet/tx/0a0b17f8f0ebe40a7e860a7b56f81a965225c7d7794e6d85ef441790209a18cf) |
| $6 more is over the day's $15 | be refused (#7705) | [3e0e11ec](https://stellar.expert/explorer/testnet/tx/3e0e11ecaf05107a3652ea40785474882aa9fe2e760558d26388b892b6b4414f) |
| The thief announces $60 | succeed | [47a9bf1f](https://stellar.expert/explorer/testnet/tx/47a9bf1f72acb9d278fbfeb125c6f5a91fe9edf65f1c634ed6aed8b3554d6b28) |
| Somebody types the paper code on another phone | succeed | [46a62d52](https://stellar.expert/explorer/testnet/tx/46a62d52f830025462692ba96c6afc8134557fe3a4a5f91ef013168222c12712) |
| What was waiting is gone | succeed | simulation, no ledger entry |
| Not even $1 leaves | be refused (#7704) | simulation, no ledger entry |
| One helper votes for a new key | succeed | [0f1d33e1](https://stellar.expert/explorer/testnet/tx/0f1d33e134a50df760d51d3ea3a63abdae7052e16eea51c6dbaed9c51b695444) |
| The second helper votes for the same | succeed | [bd350ada](https://stellar.expert/explorer/testnet/tx/bd350ada16f77e45d803f101fa3fd884197d4da0bfe52b269e3173eebd02de27) |
| After the wait anyone adds the new key | succeed | [eb47ac0a](https://stellar.expert/explorer/testnet/tx/eb47ac0a2bdcde5016bf5472563aef06b6803d34f0d37e80baa42ddfea0302d8) |
| and removes the stolen one | succeed | [b657f0aa](https://stellar.expert/explorer/testnet/tx/b657f0aa68f16e8fe2638a98c7c0c8977e13056a4ab9f58fa6aabee269a7c473) |
| The new key pays $5 | succeed | [30ce67db](https://stellar.expert/explorer/testnet/tx/30ce67dbf21157eb8d5fe721ee534dc1f19154075b6deb528ebbb21702aca6bb) |
| The stolen key is worth nothing | be refused | simulation, no ledger entry |
| What is left | succeed | simulation, no ledger entry |

The same 23 steps on the other 4 programs, and on 2 wallets that carried another policy before, are in `testnet-deployment.json`.
<!-- END:evidence-latch-steps -->

Repeat it with `npx tsx scripts/latch.ts` (about 5 minutes, new wallets).

## Demo and production delays

| | Demo | Production |
|---|---|---|
| Queued transfer or change | 120 ledgers | 17,280 ledgers |
| Recovery | 12 ledgers | 34,560 ledgers |

Delays are set at deployment and cannot be changed. `get_config` reports `production_delays`.

## Keeping it alive

Soroban archives contract code and entries whose rent has run out. `extend_ttl` on a vault is open to anyone. Whoever published the contracts keeps the shared wasm code paid. The script takes every contract that our records name, also the wallets of other makers that `./demo.sh verify` looks at. On 1 January 2027 we paid for 120 days or more:

```sh
npx tsx scripts/extend.ts              # show what runs out first
npx tsx scripts/extend.ts --days 60    # extend what has less than 60 days left
```
