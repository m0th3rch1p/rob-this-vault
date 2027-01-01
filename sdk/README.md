# rob-this-vault

Covert duress signaling, OpenZeppelin smart-account timelock policies, and single-key drain auditing for Stellar wallets.

Embed an encrypted distress alert + GPS fix inside the 64-bit nonce (or `M...` muxed source ID) of a standard Stellar payment, attach a daily spending cap and 24-hour timelock policy to an existing OpenZeppelin Soroban smart account, or audit how much an attacker with an unlocked device can drain from any Stellar `G...` or `C...` address.

```sh
npx rob-this-vault check <address>   # inspect single-key drain exposure for any G… or C… address (mainnet or testnet)
npx rob-this-vault                   # decode mainnet duress tx, attack live mainnet vault, run testnet latch sequence (~100s)
npx rob-this-vault watch             # monitor a vault or wallet from your terminal and auto-freeze on duress alerts
```

**Security status — unaudited codebase:**

- **Covert payment alerts (`hideAlarm`, `alarmNumber`, `withAlarm`):** client-side only; deploys zero contracts and never holds custody. Verified on Stellar mainnet across [six live XLM and Circle USDC transfers](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial#with-real-money) between self-owned accounts.
- **Smart-vault & latch contracts:** enforce on-chain spending caps and timelock queues. Deployed on mainnet with low-value KALE tokens for live verification only — **do not store real funds in unaudited contracts.**

`TESTNET` exports testnet verifier, vault, and latch contract IDs. Live mainnet deployments include [two vaults and a latched Smart Account Kit wallet](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/DEPLOYMENT.md#robbed-on-the-main-network), including an open challenge vault with a public compromised-phone key. Source, formal proofs, and ledger artifacts: [github.com/m0th3rch1p/rob-this-vault](https://github.com/m0th3rch1p/rob-this-vault) · [Interactive web app](https://rob-this-vault.blackcat.co.ke).

## Hide a call for help in a payment

Every Soroban `SorobanAuthorizationEntry` includes a 64-bit `nonce` chosen by the client prior to signing. Under a secondary duress PIN, `rob-this-vault` packs a 25-bit keyed authenticator and 39-bit compressed GPS fix encrypted against the authorization digest so all 64 bits remain indistinguishable from random nonces to observers without `alarmKey`. Verified live on [Stellar mainnet](https://stellar.expert/explorer/public/tx/bfda2ae9d48f3a3d7954dc077ab66caa60ab89688276b5d3576e35d4a179b819) from an unmodified Smart Account Kit wallet, and on testnet across [all 12 top mainnet smart-wallet WASM builds](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/DEPLOYMENT.md#the-alarm-in-other-wallets) (OpenZeppelin, Passkey Kit, Crossmint, Meridian Pay) with zero contract changes.

Classic `G...` accounts carry the same 64-bit payload inside their `M...` muxed source ID ([20-second Stellar SDK example](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/ordinary-account) · [Varial browser extension duress patch](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial)).

```ts
import { alarmNonce, alarmNumbers, alarmSight, carriesAlarm, hideAlarm, listenForCalls, placeIn, signedBy } from "rob-this-vault";

// alarmKey: 32 random bytes shared beforehand with an emergency contact.
// place: { lat, lon, within: metres } | null — request geolocation under BOTH PINs so prompts never leak duress mode.

// Option A — generate the 64-bit nonce directly when building authorizations:
const next = alarmNumbers(alarmKey, networkPassphrase, used, place);   // used: in-memory Map tracking recent nonces
const nonce = next({ address, expirationLedger, invocation });

// Option B — rewrite an existing SorobanAuthorizationEntry (XDR bytes or Stellar SDK object) prior to signing:
const entry = hideAlarm(entryXdr, alarmKey, networkPassphrase, expirationLedger, place);

// Option C — pass a nonce callback to patched Smart Account Kit (examples/smart-account-kit):
await kit.transfer(token, recipient, 10, { nonce: alarmNonce(alarmKey, networkPassphrase, place, used) });

// Contact decoder — inspect raw transaction envelope XDR (bytes or base64 from Horizon / Soroban RPC):
for (const entry of signedBy(envelopeXdr, address)) {
  if (carriesAlarm(alarmSight(alarmKey), networkPassphrase, entry)) alert(placeIn(alarmKey, networkPassphrase, entry));
}

// Or poll live incoming/outgoing activity for any classic G… or smart C… account on mainnet or testnet:
const stop = listenForCalls(address, alarmKey, (heard) => {
  if (heard.status === "ok") for (const { url, at, place } of heard.fresh) alert(url, at, place);
});
```

For zero-code contact monitoring, format a watch URL with `alarmKey` in base64url or hex:
`https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarmKey>` — plots alerts on a map and delivers Web Push notifications when closed.

Services that should detect alerts without learning GPS coordinates receive `alarmSight(alarmKey)` (detection subkey only). Cryptographic specification and test vectors: [HIDDEN-ALARM.md](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/HIDDEN-ALARM.md).

## An alarm PIN in front of other people's wallets

Available in `0.1.6+`. Wrap any Stellar Wallets Kit or SEP-43 wallet module exposing `signTransaction`:

```ts
import { alarmPins, helperLink, withAlarm } from "rob-this-vault";

const pins = alarmPins(localStorage);
const modules = defaultModules().map((wallet) => withAlarm(wallet, { pins, askPin, place }));
const link = helperLink(address, await pins.choose(pin, alarmPin));   // share once with a trusted contact
```

Classic payment transactions prompt for a PIN and inject the muxed payload before forwarding to the wallet extension; Soroban contract calls pass through unchanged. Verified on testnet with unmodified Varial, xBull, and Albedo extensions ([`examples/wallets-kit`](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/wallets-kit)).

## Savings that a wallet app opens as it is

Available in `0.1.5+`. Use an existing classic `G...` account inside an unmodified wallet extension as sole owner of a new OpenZeppelin `v0.8` smart account pre-configured with the latch policy:

```ts
import { signAuthEntry } from "@stellar/varial-sdk";
import { LEDGERS_PER_DAY, TESTNET, alarmCode, alarmNumbers, createWallet, freezeHeld, latchCodeSigner, latchOn, latchPolicy, readHeld, tokenCalls, type AccountKey } from "rob-this-vault";

const { passphrase: networkPassphrase, contracts, dollar } = TESTNET;
const owner: AccountKey = {
  kind: "account", address: "G…",                                // returned by requestAccess()
  sign: async (preimage) => {
    const { signedAuthEntry, error } = await signAuthEntry(toBase64(preimage), { networkPassphrase, address: "G…" });
    if (!signedAuthEntry) throw new Error(error?.message ?? "Not signed");
    return fromBase64(signedAuthEntry);
  },
};

// Deploy once — alarmKey also derives an emergency freeze key so the contact watch link can freeze queued drains.
const { wallet } = await createWallet(chain, payer, randomBytes(32), program, { library: 8, verifiers }, owner, [latchPolicy(contracts.latch, {
  token: dollar.contract, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY,
  codes: [latchCodeSigner(paper).publicKey, alarmCode(alarmKey).publicKey], helpers: ["G…", "G…"],
})]);

// Transfers exceeding the daily cap enter the timelock queue; under duress, alarmNumbers embeds the alert.
const nonce = alarmPin ? alarmNumbers(alarmKey, networkPassphrase, used, place) : undefined;
await latchOn(chain, contracts.latch, wallet).announce(owner, tokenCalls(dollar.contract).transfer(wallet.address, to, amount), nonce);

// Emergency contact side (testnet):
const held = await readHeld(wallet.address, alarmKey);           // { frozen, leavesInSeconds, freezes }
if (held?.freezes && !held.frozen) await freezeHeld(wallet.address, alarmKey);
```

Live demo at [`/#own`](https://rob-this-vault.blackcat.co.ke/#own) ([testnet verification with unmodified Varial](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/varial#as-it-is)).

## Check a wallet in your own app

```ts
import { checkWallet, explain } from "rob-this-vault";

const found = await checkWallet("G…");
if ("verdict" in found) console.log(explain(found).title);   // "Everything. At once."
```

## Put the latch on an OpenZeppelin smart account

Retrofits an existing OpenZeppelin Soroban smart account with an instant daily cap, 24-hour timelock queue (covering large transfers and policy removal), offline paper-code freeze, and 2-of-2 guardian key rotation without moving funds. `attach` inspects the account's context rules and attaches in a single owner signature (or composes cleanly alongside existing policies):

```ts
import { LEDGERS_PER_DAY, TESTNET, TestnetChain, WALLET_PROGRAMS, latchCodeSigner, latchOn, randomBytes } from "rob-this-vault";

const wallet = {
  address: "C…",
  library: WALLET_PROGRAMS["<wallet wasm sha256>"]!,             // OpenZeppelin smart-account ABI version
  verifiers: { p256: "C…", webauthn: "C…" },
};
const latch = latchOn(chain, TESTNET.contracts.latch, wallet);
const paper = randomBytes(16);                                   // store offline on paper, never on the phone

await latch.attach(owner, {
  token: TESTNET.dollar.contract, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY,
  codes: [latchCodeSigner(paper).publicKey], helpers: ["G…", "G…"],
});
await latch.freeze(latchCodeSigner(paper));                      // callable from any device without the phone key
```

In browser clients, construct WebAuthn passkey signers via `browserPasskeys(randomBytes).signer(key)`.

With Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit), attach directly using `kit.policies.add`:

```ts
const settings = xdr.ScVal.fromXdr(latchParams({ token, daily: 15_0000000n, delayLedgers: LEDGERS_PER_DAY, codes: [paper.publicKey], helpers }));
await kit.signAndSubmitAdmin(await kit.policies.add(0, TESTNET.contracts.latch, settings));
```

Runnable walkthrough: [`examples/smart-account-kit`](https://github.com/m0th3rch1p/rob-this-vault/tree/main/examples/smart-account-kit). Scope and invariants: [latch threat model](https://github.com/m0th3rch1p/rob-this-vault/blob/main/docs/THREAT-MODEL.md#the-latch).

## Use the vault

[`scripts/your-wallet.ts`](https://github.com/m0th3rch1p/rob-this-vault/blob/main/scripts/your-wallet.ts) deploys a standalone vault, executes instant and queued transfers, monitors from a secondary client, and triggers a paper-code freeze in ~60 lines.

Supports modern browsers and Node 20.19+. Pure ESM. Apache-2.0.
