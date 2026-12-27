# Deployment

Stellar testnet only. Testnet is reset from time to time; after a reset the ids below no longer resolve and the run has to be repeated.

## Contracts and vaults

<!-- BEGIN:evidence-contracts -->
<!-- FILL:evidence-contracts -->
No testnet run is recorded in this copy yet.
<!-- END:evidence-contracts -->

## Recorded run

A refused call either appears on the ledger as a failed transaction, or was refused in simulation (the network's answer to a trial run), which writes nothing and so has no transaction to link.

<!-- BEGIN:evidence-steps -->
<!-- FILL:evidence-steps -->
No testnet run is recorded in this copy yet.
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

Live URL: <!-- FILL:live-url -->not yet published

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
