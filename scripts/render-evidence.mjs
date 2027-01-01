#!/usr/bin/env node
/**
 * Fills the evidence tables in the README and in docs/ from testnet-deployment.json,
 * so that no hash or contract id is ever typed by hand.
 *
 *   node scripts/render-evidence.mjs           rewrite the tables
 *   node scripts/render-evidence.mjs --check   exit 1 if a table is out of date
 *
 * A single link inside a sentence or table cell is written as `<!-- TX:step name -->...<!-- /TX -->`, or as
 * `<!-- TX:step name|words -->...<!-- /TX -->` to link these words; the step must be in a recorded run and have a transaction.
 *
 * testnet-deployment.json is written by scripts/testnet.ts, rescue.ts, allowance.ts and forced.ts with --publish, except "phone" and "phoneAlarm": the runs on a
 * physical phone, copied from the network's event log for their vaults. Publishing keeps them.
 *
 *   {
 *     "network": "testnet",
 *     "date": "2026-12-28",                       // ISO date of the run
 *     "contracts": {                              // every id or hash the docs link to
 *       "<name>": "C... id | 64-hex wasm hash"    // or { "id"?, "wasmHash"?, "tx"?, "by"? }; "tx" made it, "by" is whose it is if it is not ours
 *     },
 *     "vaults": { "demo": "C...", "production": "C..." },
 *     "vaultsMadeIn": { "demo": "64-hex", "production": "64-hex" },
 *     "steps": [{
 *       "step": "Thief takes $85",
 *       "ok": true,                               // the network did what was expected
 *       "expected": "success" | "refused",
 *       "code": 134,                              // contract error, for refusals
 *       "detail": "plain words",
 *       "tx": "64-hex"                            // absent when refused in simulation
 *     }],
 *     "pictures": { "vault", "withPin", "withAlarm", "freeze", "alarmKey" },   // the run whose screens the README shows: web/test/live-forced.ts
 *     "phone": { "date", "vault", "steps": [{ "step", "time", "tx" }] },
 *     "phoneAlarm": { "date", "vault", "steps": [{ "step", "time", "tx" }], "alerts": [{ "vault", "paid", "tx", "seconds", "frozen", "freeze" }] },
 *     "separate": { "vault", "steps": [{ "step", "expected", "tx" }] }   // scripts/rescue.ts --publish
 *     "allowance": { "vault", "steps": [{ "step", "expected", "code"?, "tx"? }] }   // scripts/allowance.ts --publish
 *     "forced": { "vaults": { "pin", "alarm" }, "seconds": { "pin": [], "alarmPin": [] }, "steps" }   // scripts/forced.ts --publish
 *     "ordinary": { "wallet", "pin", "alarm", "alarmKey", "place", "placeName" }   // two payments by examples/ordinary-account
 *     "varial": { "version", "tests", "wallet", "pin", "alarm", "alarmKey" }   // two payments by examples/varial --record; "tests": how many of the wallet's own pass, with the patch and without it
 *     "unchanged": { "version", "place", "placeName", "ordinary": { "wallet", "pin", "alarm", "alarmKey" }, "savings": { "wallet", "usual", "alarm", "freeze", "alarmKey" } }   // examples/varial/unchanged.ts --record
 *     "anyWallet": { "alarmKey", "place", "placeName", "wallets": [{ "maker", "program", "wallet", "pin", "alarm" }] }   // scripts/any-wallet.ts --publish
 *     "latch": { "delayLedgers", "wallets": [{ "program", "wallet", "steps": [{ "step", "expected", "code"?, "tx"? }] }],   // scripts/latch.ts --publish
 *                "besideAPolicy": [{ "program", "policy", "policyCode", "wallet", "steps" }] }   // scripts/latch.ts --beside --publish
 *   }
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const MAIN = "https://stellar.expert/explorer/public";
const TARGETS = ["README.md", "docs/DEPLOYMENT.md", "docs/LATCH.md", "docs/STOLEN-PHONE.md", "docs/WHO-NEEDS-THIS.md", "examples/varial/README.md", "examples/wallets-kit/README.md"];
const SECTIONS = ["contracts", "pictures", "steps", "phone", "phone-alarm", "separate", "allowance", "forced", "latch-steps", "latch-one", "latch", "census", "census-one", "any-wallet", "any-wallet-one", "varial", "unchanged", "wallets-kit", "wallets-kit-one", "paid", "paid-one", "copies", "market", "wallets", "mainnet", "mainnet-one", "mainnet-latch", "mainnet-contracts", "robbery", "costs", "people", "people-first", "people-last"];

const count = (n) => n.toLocaleString("en-US");
const NUMBERS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const inWords = (n) => NUMBERS[n] ?? count(n);
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const running = (census) => Object.assign({}, ...census.makers.map((m) => m.mostCommon));
/** How many smart wallets on the main network run a program that scripts/any-wallet.ts tried the alarm in. */
export const reach = (census, { wallets }) => wallets.reduce((n, { program }) => n + running(census)[program], 0);

const cell = (value) => String(value ?? "").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

function link(value) {
  if (/^C[A-Z2-7]{55}$/.test(value)) return `[\`${value}\`](${EXPLORER}/contract/${value})`;
  return `\`${cell(value)}\``;
}

/** Links words to a step of scripts/mainnet-vault.ts. */
const robberyLink = (r) => (words, step) => {
  const { tx } = [...r.vault.steps, ...r.latch.steps].find((s) => s.step === step) ?? {};
  if (!tx) throw new Error(`No recorded transaction for "${step}"`);
  return `[${words}](${MAIN}/tx/${tx})`;
};

const FEW = 5;
/** Everybody who answered is counted. `picks`: also how many saw which payment it was. With so few answers that shows nothing, so it stands only where that is said. */
function peopleSaid(p, picks) {
  // The README has the first quote and the doubt in one sentence. docs/WHO-NEEDS-THIS.md has both as they were written.
  const shown = picks || !p.doubt ? p.quotes : p.quotes.slice(0, 1);
  const words = shown.flatMap((i) => p.words[i] ?? []).map(({ words: said, name }) => `"${cell(said)}"${name ? ` (${cell(name)}).` : ""}`).join(" Another: ");
  const one = shown.length === 1 ? p.words[shown[0]] : undefined;
  if (p.people === 1) {
    return `**One person outside this project has taken our online test so far.** ${p.would.yes ? "They would want" : p.would.maybe ? "They would maybe want" : "They would not want"} a duress PIN in their mobile money or wallet app${words ? `, and wrote: ${words}` : "."}`;
  }
  const others = [[p.would.maybe, "maybe"], [p.would.no, "would not"]].filter(([n]) => n).map(([n, what]) => `${inWords(n)} ${what}`).join(", and ");
  return `**${capital(inWords(p.people))} people outside this project have taken our online test so far.** ${picks ? `Asked which of two transactions carried the distress signal, ${inWords(p.right)} identified the right one (random guessing averages 50%${p.people < 20 ? ", and N < 20 is too small for statistical inference" : ""}). ` : ""}`
    + `${capital(inWords(p.would.yes))} would want a duress PIN in their own mobile money or wallet app${others && `, ${others}`}.${one?.name ? ` ${cell(one.name)} wrote: "${cell(one.words)}".` : words ? ` One tester wrote: ${words}` : ""}${!picks && p.doubt ? ` ${p.doubt}` : ""}`;
}

const txLink = (tx) => (tx ? `[${tx.slice(0, 8)}](${EXPLORER}/tx/${tx})` : "-");

function entries(group = {}, prefix = "") {
  return Object.entries(group).map(([name, value]) => {
    const item = typeof value === "string" ? { id: value } : value;
    const ids = [item.id, item.wasmHash].filter(Boolean).map(link).join("<br>");
    return `| ${cell(prefix + name)} | ${ids || "-"} | ${item.by ? `not ours: ${cell(item.by)}` : txLink(item.tx)} |`;
  });
}

const renderers = {
  contracts: (data) =>
    ["| Contract | Id or wasm hash | Put there in |", "|---|---|---|",
      ...entries(data.contracts),
      ...entries(Object.fromEntries(Object.entries(data.vaults).map(([name, id]) => [name, { id, tx: data.vaultsMadeIn?.[name] }])), "vault: ")].join("\n"),
  pictures: ({ pictures: p }) => {
    if (!p) return missing("pictures");
    const tx = (hash) => `${EXPLORER}/tx/${hash}`;
    return `All four screenshots come from a single Stellar testnet run: [$85 queued with the normal PIN](${tx(p.withPin)}), [$85 queued with the duress PIN](${tx(p.withAlarm)}), and [the contact's freeze transaction](${tx(p.freeze)}) before either matured. Demo vaults use a 10-minute timelock instead of 24 hours. The first two screenshots are identical byte-for-byte.`;
  },
  steps: (data) => {
    const rows = (data.steps ?? []).map((s) => {
      const expected = s.expected === "refused" ? `be refused${s.code ? ` (#${s.code})` : ""}` : "succeed";
      const proof = s.tx ? txLink(s.tx) : s.expected === "refused" ? "simulation, no ledger entry" : "-";
      return `| ${cell(s.step)} | ${expected} | ${s.ok ? "as expected" : "NOT as expected"} | ${cell(s.detail)} | ${proof} |`;
    });
    return [`Recorded on ${cell(data.date)}, Stellar ${cell(data.network)}.`, "",
      "| Step | Should | Result | Detail | Proof |", "|---|---|---|---|---|", ...rows].join("\n");
  },
  phone: ({ phone }) => (phone ? [`Vault: ${link(phone.vault)}, ${cell(phone.date)}.`, "",
    "| Step | Time (UTC) | Transaction |", "|---|---|---|",
    ...phone.steps.map((s) => `| ${cell(s.step)} | ${cell(s.time)} | ${txLink(s.tx)} |`)].join("\n") : missing("phone")),
  "phone-alarm": ({ phoneAlarm: p }) => (p ? [`Vault: ${link(p.vault)}, ${cell(p.date)}.`, "",
    "| Step | Time (UTC) | Transaction |", "|---|---|---|",
    ...p.steps.map((s) => `| ${cell(s.step)} | ${cell(s.time)} | ${txLink(s.tx)} |`), "",
    "| Vault | The alarm was in the ledger | On the phone after | The alert service froze the vault |", "|---|---|---|---|",
    ...p.alerts.map((a) => `| [\`${a.vault.slice(0, 6)}…\`](${EXPLORER}/contract/${a.vault}) | ${cell(a.paid)}, ${txLink(a.tx)} | ${a.seconds.toFixed(1)} s | ${cell(a.frozen)}, ${txLink(a.freeze)} |`)].join("\n") : missing("phoneAlarm")),
  separate: ({ separate }) => scenario("separate", separate),
  allowance: ({ allowance }) => scenario("allowance", allowance),
  census: ({ census: c }) => {
    if (!c) return missing("census");
    const read = c.wallets - c.notRead;
    const NAMES = { OpenZeppelin: "OpenZeppelin smart-account contracts", others: "Unclassified custom WASM" };
    const row = (m) => `| ${NAMES[m.name] ?? m.name} | ${count(m.wallets)} | ${count(m.wallets - m.asleep)} | ${count(m.usdc)} | ${count(m.wallets - m.notRead)} | ${count(m.oneKey)} | ${count(m.several)} |`;
    return [`**A single key can immediately drain almost every smart wallet on Stellar.** At ledger close on ${day(c.closed)}, Stellar mainnet held ${count(c.contracts)} deployed contracts, of which ${count(c.wallets)} were smart accounts implementing \`__check_auth\`. We decoded the storage and signer rules of ${count(read)}. **In ${count(c.oneKey)} of them, a single key can transfer the entire balance immediately with zero cap and zero timelock. Only ${c.several} require a second factor.**`, "",
      "| Implementation | Deployed | Active (unarchived) | Total USDC | Rules decoded | Single-key drain | Multi-signer / policy |", "|---|---|---|---|---|---|---|", ...c.makers.map(row), "",
      "Caveats on these numbers:", "",
      "- Single-key control is the default UX configuration, not a bug in those contracts. OpenZeppelin, Passkey Kit, and Crossmint contracts support additional signers or policies, though almost no deployments enable them.",
      `- ${count(c.asleep)} accounts are currently archived due to expired Soroban state rent. Among the ${count(c.awake.wallets)} active smart wallets, we decoded ${count(c.awake.wallets - c.awake.notRead)}; ${c.awake.several} enforce multi-key rules.`,
      `- Aggregate balances remain early-stage: ${count(c.usdc)} USDC and ${count(c.xlm)} XLM total across ${count(c.holding)} funded contracts.`,
      `- Counts reflect contract instances rather than unique humans: one administrative key controls ${count(c.keys.mostWalletsWithOne)} instances across ${count(c.keys.different)} distinct public keys.`, "",
      `Re-run via \`npx tsx scripts/census.ts\`${c.run ? ` ([automated GitHub Actions run](${c.run}))` : ""}. The script streams the full 5 GB Horizon history archive bucket state (ledger ${c.ledger}), verifying SHA-256 bucket hashes against the ledger header so results cannot be tampered with in transit. It outputs aggregate totals only — never individual addresses.`].join("\n");
  },
  "census-one": ({ census: c }) => (c ? `**On Stellar, one key is enough.** On ${day(c.closed)} we scanned all ${count(c.wallets)} smart wallets on Stellar mainnet and decoded the signer rules of ${count(c.wallets - c.notRead)}. Only ${c.several} enforce a second signer; in the other ${count(c.oneKey)}, a single key can drain everything immediately.${c.asleep * 2 > c.wallets ? " Ecosystem usage is still early — most deployed instances are currently archived." : ""} [Census methodology and balances](docs/WHO-NEEDS-THIS.md#and-on-stellar).` : missing("census-one")),
  "any-wallet": ({ census: c, anyWallet: a, passkeyKit: k, ordinary: o }) => (c && a ? ["| Implementation | Mainnet WASM hash | Mainnet instances | Normal PIN tx | Duress PIN tx |", "|---|---|---|---|---|",
    ...a.wallets.map((w) => `| ${w.maker} | \`${w.program.slice(0, 8)}…\` ([testnet instance](${EXPLORER}/contract/${w.wallet})) | ${count(running(c)[w.program])} | ${txLink(w.pin)} | ${txLink(w.alarm)} |`), "",
    `Together these builds account for ${count(reach(c, a))} of the ${count(c.wallets)} smart wallets on Stellar mainnet. Their shared test duress key is published in \`testnet-deployment.json\`, and \`./demo.sh verify\` decodes all twelve alerts directly from the ledger.`,
    ...(k ? ["", `[The Passkey Kit integration example](../examples/passkey-kit) runs against an unmodified Passkey Kit build: [this wallet](${EXPLORER}/contract/${k.wallet}) signed transfers under both [the normal PIN](${EXPLORER}/tx/${k.pin}) and [the duress PIN](${EXPLORER}/tx/${k.alarm}).`] : []),
    ...(o ? ["", `**Classic Stellar \`G...\` accounts require no smart contract.** [This account](${EXPLORER}/account/${o.wallet}) sent 15 XLM under [the normal PIN](${EXPLORER}/tx/${o.pin}) and [the duress PIN](${EXPLORER}/tx/${o.alarm}) by encoding the 64-bit payload into [its \`M...\` muxed source ID](HIDDEN-ALARM.md#in-an-ordinary-account) ([runnable example](../examples/ordinary-account)).`] : [])].join("\n") : missing("any-wallet")),
  "any-wallet-one": ({ census: c, anyWallet: a, varial: v }) => (c && a ? `**Works with existing smart wallet contracts unmodified.** ${Math.floor((100 * reach(c, a)) / c.wallets)}% of smart wallets on Stellar mainnet run one of ${inWords(a.wallets.length)} WASM builds. [Our duress nonce worked across all ${inWords(a.wallets.length)} builds](docs/DEPLOYMENT.md#the-alarm-in-other-wallets) on testnet without recompiling a single contract — wallet contracts never inspect the 64-bit Soroban auth nonce, so integration is a single client-side call before signing.${v ? `\n\n**Classic Stellar \`G...\` accounts work without any contract,** as alert only: the money settles at once ([muxed-ID encoding](docs/HIDDEN-ALARM.md#in-an-ordinary-account) · [20-second example](examples/ordinary-account)). [Our client-side patch](examples/varial#with-the-patch) adds a duress unlock password directly to Varial ([testnet duress tx](${EXPLORER}/tx/${v.alarm})), with all ${count(v.tests)} upstream Varial tests passing.` : ""}` : missing("any-wallet-one")),
  varial: ({ varial: v }) => (v ? `Both transfers come from a single testnet run by [this account](${EXPLORER}/account/${v.wallet}): [85 XLM unlocked with the primary password](${EXPLORER}/tx/${v.pin}), and [85 XLM unlocked with the duress password](${EXPLORER}/tx/${v.alarm}), embedding an encrypted distress alert. The two "Sent!" confirmation screenshots are byte-identical. \`./demo.sh verify\` and [the contact watch page](https://rob-this-vault.blackcat.co.ke/#watch/${v.wallet}/${v.alarmKey}) both decode the alert on-chain using the published test key.

All ${count(v.tests)} upstream Varial unit tests pass alongside 9 new duress tests (the only upstream test adjustment adds our storage key to Varial's reset-wipe manifest).` : missing("varial")),
  unchanged: ({ unchanged: u }) => (u ? `**[Pay from the wallet you have](https://rob-this-vault.blackcat.co.ke/#send).** Using [this classic \`G...\` account](${EXPLORER}/account/${u.ordinary.wallet}), unmodified Varial signed [15 XLM](${EXPLORER}/tx/${u.ordinary.pin}) under the normal PIN and [15 XLM with an embedded distress alert](${EXPLORER}/tx/${u.ordinary.alarm}) (${u.placeName}). Both wallet popups and web confirmations were byte-identical, and funds settled immediately. Also verified on mainnet: [live mainnet payments](#with-real-money).${u.app ? `

**Unmodified Varial Android app (v${u.app.version} from Google Play, Android 15).** Paired over WalletConnect ([client implementation](../../sdk/src/wallet-connect.ts)), the mobile app signed [1 XLM (normal)](${EXPLORER}/tx/${u.app.onPhone.pin}) and [1 XLM (duress)](${EXPLORER}/tx/${u.app.onPhone.alarm}) from Chrome on the same phone, plus [1 XLM (normal)](${EXPLORER}/tx/${u.app.besideComputer.pin}) and [1 XLM (duress, ${u.placeName})](${EXPLORER}/tx/${u.app.besideComputer.alarm}) paired against a desktop browser. Automated UI-hierarchy inspection confirmed identical confirmation text under both PINs (Android \`FLAG_SECURE\` blocks pixel capture), and tapping "Cancel" aborted cleanly.` : ""}

**[Keep your wallet](https://rob-this-vault.blackcat.co.ke/#own).** The same account acts as sole signer for [this latched savings contract](${EXPLORER}/contract/${u.savings.wallet}). [$85 under the normal PIN](${EXPLORER}/tx/${u.savings.usual}) and [$85 under the duress PIN](${EXPLORER}/tx/${u.savings.alarm}) both entered the 24-hour timelock queue with identical confirmation screens. An emergency contact in a separate browser decoded the location and [froze the vault](${EXPLORER}/tx/${u.savings.freeze}), preserving the full $100 balance.

Test duress keys are published in \`testnet-deployment.json\` so \`./demo.sh verify\` and [the live watch page](https://rob-this-vault.blackcat.co.ke/#watch/${u.savings.wallet}/${u.savings.alarmKey}) can verify every alert.` : missing("unchanged")),
  "wallets-kit": ({ walletsKit: k }) => (k ? ["| Unmodified wallet extension | 15 XLM (normal PIN) | 15 XLM (duress PIN) |", "|---|---|---|",
    ...k.wallets.map((w) => `| [${w.name}](${EXPLORER}/account/${w.wallet}) ${w.version} | [Standard transfer](${EXPLORER}/tx/${w.pin}) | [Distress alert + Uhuru Park coordinates](${EXPLORER}/tx/${w.alarm}) |`)].join("\n") : ""),
  "wallets-kit-one": ({ walletsKit: k }) => (k ? `**Drop-in wrapper for Stellar Wallets Kit.** Stellar web apps typically request signatures via [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit) ([137,899 npm downloads](https://api.npmjs.org/downloads/point/2026-12-01:2026-12-30/@creit.tech/stellar-wallets-kit) in December 2026). Wrapping wallet modules [with \`withAlarm\`](examples/wallets-kit) enabled unmodified ${k.wallets.map((w, i) => `${i === k.wallets.length - 1 ? "and " : ""}[${w.name}](${EXPLORER}/tx/${w.alarm})`).join(", ").replace(/, and /, " and ")} wallets to sign covert distress transactions on testnet.` : ""),
  paid: ({ paid: p }) => (p ? `Executed on 1 January 2027 on Stellar mainnet via \`https://rob-this-vault.blackcat.co.ke/#send\`:

| Unmodified Varial client | Normal PIN | Duress PIN |
|---|---|---|
| Google Play Android app (${p.phone.version}, Android 15) | [${p.phone.sum} XLM](${MAIN}/tx/${p.phone.pin}) | [${p.phone.sum} XLM + distress alert](${MAIN}/tx/${p.phone.alarm}) |
| Browser extension (${p.browser.version}, built from upstream source) | [${p.browser.sum} XLM](${MAIN}/tx/${p.browser.pin}) | [${p.browser.sum} XLM + distress alert (${p.browser.placeName})](${MAIN}/tx/${p.browser.alarm}) |${p.dollars ? `\n| Browser extension with Circle mainnet USDC | [${p.dollars.sum} USDC](${MAIN}/tx/${p.dollars.pin}) | [${p.dollars.sum} USDC + distress alert (${p.dollars.placeName})](${MAIN}/tx/${p.dollars.alarm}) |` : ""}

**Transaction provenance.** Both sender accounts ([mobile](${MAIN}/account/${p.phone.from}) and [extension](${MAIN}/account/${p.browser.from})) are self-owned and funded with real XLM${p.dollars ? " and Circle USDC" : ""}; an automated driver executed the inputs for repeatability, using example Nairobi coordinates.

The contact watch page alerted on all duress transactions and remained silent on normal PIN transactions. Public test duress keys are stored in \`mainnet-payments.json\` so \`./demo.sh verify\` can independently decode each mainnet alert.

**UI note in Varial on mainnet.** For muxed-source transactions, Varial's summary banner currently displays "No balance changes detected" under *both* PINs while showing the exact amount and recipient under "Transaction details" (because normal and duress PINs both use \`M...\` muxed addresses, the screen remains identical). In the local extension build without Varial's proprietary scan API key, the scan banner displays "Confirm anyway" under both PINs.` : missing("paid")),
  "paid-one": ({ paid: p }) => (p ? `**Verified on Stellar mainnet with real XLM and Circle USDC in unmodified Varial.** On 1 January 2027, we sent ${p.phone.sum} XLM twice from the Play Store Varial Android app, ${p.browser.sum} XLM twice from the Varial browser extension${p.dollars ? `, and ${p.dollars.sum} USDC twice` : ""} between two self-owned accounts. Normal PIN payments triggered no alert ([mobile](${MAIN}/tx/${p.phone.pin}), [extension](${MAIN}/tx/${p.browser.pin})${p.dollars ? `, [USDC](${MAIN}/tx/${p.dollars.pin})` : ""}); duress PIN payments **decoded live as distress alerts** ([mobile](${MAIN}/tx/${p.phone.alarm}), [extension](${MAIN}/tx/${p.browser.alarm})${p.dollars ? `, [USDC](${MAIN}/tx/${p.dollars.alarm})` : ""}) with identical wallet confirmation screens. [Full mainnet log](examples/varial#with-real-money).` : missing("paid-one")),
  market: ({ census: s, copies: c }) => (s && c ? `**A single key can immediately drain almost every smart wallet on Stellar.** Across ${count(s.oneKey)} of the ${count(s.wallets - s.notRead)} mainnet smart wallets whose rules we decoded, one key transfers the entire balance with no cap or timelock ([census methodology](WHO-NEEDS-THIS.md#and-on-stellar)). We cloned ${c.oneKeyCanEmpty} live mainnet smart wallets into Soroban's test host and [ran automated drain attacks](DEPLOYMENT.md#smart-wallets-on-mainnet): attaching the latch protected ${c.robbedWithoutAndHeldWithTheLatch} of them.` : missing("market")),
  wallets: ({ copies: c, robbery: r }) => (c ? `**An alert only protects funds that haven't already settled.** [The latch policy](docs/LATCH.md) retrofits an existing OpenZeppelin smart account with a daily instant cap, 24-hour timelock queue, and paper-code freeze via a single owner signature — without migrating funds. Tested against state-cloned copies of ${c.oneKeyCanEmpty} single-key mainnet smart wallets, it stopped full drains on ${c.robbedWithoutAndHeldWithTheLatch} (${c.oneKeyCanEmpty - c.robbedWithoutAndHeldWithTheLatch} use custom contracts lacking policy hooks).${r ? " Also [verified live on Stellar mainnet](docs/DEPLOYMENT.md#robbed-on-the-main-network) on an unmodified Stellar Smart Account Kit wallet." : ""}` : missing("wallets")),
  "mainnet-one": ({ mainnet: m, robbery: r }) => {
    if (!m) return missing("mainnet-one");
    if (!r) return `**Covert distress alerts verified on Stellar mainnet.** An unmodified Stellar Smart Account Kit wallet executed two transfers: [a normal payment](${MAIN}/tx/${m.payments.pin}) and [a duress payment](${MAIN}/tx/${m.payments.alarm}) carrying encrypted Nairobi coordinates, requiring zero custom contracts.`;
    const tx = robberyLink(r);
    return `**End-to-end robbery sequence verified on Stellar mainnet** ([reproducible script](scripts/mainnet-vault.ts)) using KALE (a low-value mainnet token so live tests risk no funds). [Our mainnet vault](${MAIN}/contract/${r.contracts.vault}) held 0.1 KALE. Using the compromised phone key, the attacker extracted ${tx("0.01 KALE", "The robber makes the owner pay 0.01: it goes at once")} within the daily instant cap. Two larger 0.04 KALE transfers — ${tx("one with the normal PIN", "0.04 with the everyday PIN: it waits for a day")} and ${tx("one with the duress PIN", "0.04 with the alarm PIN: it waits for a day")} — were forced into the 24-hour timelock queue, and ${tx("a single pre-signed freeze", "The freeze, signed beforehand, is sent")} cancelled both. [Full mainnet transaction log](docs/DEPLOYMENT.md#robbed-on-the-main-network).

**Live mainnet challenge vault.** [A second mainnet vault](${MAIN}/contract/${r.contracts.open}) is deployed and frozen with a publicly disclosed compromised-phone key (SHA-256 of \`${r.phoneWords}\`). Try draining it (simulated against the live ledger, at no cost) at [\`/#rob\`](https://rob-this-vault.blackcat.co.ke/#rob) or via \`npx rob-this-vault\`.`;
  },
  "mainnet-latch": ({ robbery: r }) => {
    if (!r) return "";
    const tx = robberyLink(r);
    return `On Stellar mainnet we attached the latch to [an unmodified Stellar Smart Account Kit wallet](${MAIN}/contract/${r.contracts.wallet}). Before attaching, ${tx("0.03 KALE transferred out immediately", "Without the latch, the wallet's key sends 0.03 at once")}. The owner attached the latch with ${tx("one signature", "The owner puts the latch on, with one signature")}. Afterward, ${tx("0.01 KALE cleared within the daily cap", "0.01 goes at once: it is under the day's limit")}, ${tx("a 0.05 KALE drain was forced into the timelock queue", "The robber announces 0.05: it waits")}, and ${tx("the offline paper panic code", "Somebody types the code from the paper on another phone")} froze the wallet and cancelled the queued drain.`;
  },
  "mainnet-contracts": ({ robbery: r }) => {
    if (!r) return "";
    const by = (step) => robberyLink(r)([...r.vault.steps, ...r.latch.steps].find((s) => s.step === step).tx.slice(0, 8), step);
    const program = (name, what, step) => `| ${what} | \`${r.programs[name]}\` | ${by(step)} |`;
    const contract = (name, what, step) => `| ${what} | [\`${r.contracts[name]}\`](${MAIN}/contract/${r.contracts[name]}) | ${by(step)} |`;
    return ["Stellar mainnet deployments:", "", "| Artifact | Contract ID or WASM hash | Deployment tx |", "|---|---|---|", program("vault", "smart-vault WASM", "The program of the vault"), program("latch", "latch policy WASM", "The program of the latch"),
      contract("vault", "robbed mainnet vault", "The vault"), contract("open", "public challenge vault", "A second vault, for everybody to rob"), contract("latch", "latch policy contract", "The latch"),
      contract("keys", "p256 verifier", "The contract that checks keys"), contract("passkeys", "webauthn passkey verifier", "The contract that checks passkeys")].join("\n");
  },
  costs: ({ robbery: r }) => {
    if (!r?.dollarsPerXlm) return "";
    const steps = [...r.vault.steps, ...r.latch.steps];
    const xlm = (stroops) => Number((stroops / 1e7).toPrecision(2));
    const fee = (step) => steps.find((s) => s.step === step).fee;
    const cents = (stroops) => (stroops / 1e7) * r.dollarsPerXlm * 100;
    const payments = steps.filter((s) => s.tx && /^(The robber makes the owner pay|0\.04 with|The new phone pays)/.test(s.step)).map((s) => s.fee);
    const most = cents(Math.max(...payments));
    return `The duress nonce adds zero on-chain fee overhead. Measured [on Stellar mainnet](#robbed-on-the-main-network) on ${day(r.date)}, standard Soroban resource fees were ${xlm(fee("The vault"))} XLM to deploy a vault (~${Math.round(cents(fee("The vault")))} US cents), ${xlm(Math.min(...payments))}–${xlm(Math.max(...payments))} XLM per transfer (${most < 1 ? "under 1 cent" : `up to ${Math.ceil(most)} cents`}), and ${xlm(fee("The owner puts the latch on, with one signature"))} XLM to attach the latch policy. Wallets can sponsor all fees via relayers such as [OpenZeppelin Channels](#a-hidden-alarm-on-the-main-network).`;
  },
  robbery: ({ robbery: r }) => {
    if (!r) return missing("robbery");
    const contract = (name, what, program = name) => `| ${what} | [\`${r.contracts[name]}\`](${MAIN}/contract/${r.contracts[name]}) | \`${r.programs[program]}\` |`;
    const said = (steps) => ["| Step | Ledger result | Fee (XLM) |", "|---|---|---|", ...steps.map((s) => `| ${cell(s.step)} | ${s.tx ? `[${s.tx.slice(0, 8)}](${MAIN}/tx/${s.tx})` : `refused, #${s.refused}`} | ${s.fee ? (s.fee / 1e7).toFixed(4) : ""} |`)].join("\n");
    return [`| ${day(r.date)} | Contract ID | WASM hash |`, "|---|---|---|", contract("vault", "Robbed vault"), contract("open", "Public challenge vault", "vault"), contract("keys", "P-256 verifier"), contract("passkeys", "WebAuthn passkey verifier"),
      contract("latch", "Latch policy"), contract("wallet", "Unmodified Smart Account Kit wallet"), "", "**Vault sequence**", "", said(r.vault.steps), "", "**Latched Smart Account Kit wallet**", "", said(r.latch.steps)].join("\n");
  },
  people: ({ people: p }) => (p ? peopleSaid(p, true) : missing("people")),
  // In the README it stands behind the evidence from others while it is only a few people, and in front of it later.
  "people-first": ({ people: p }) => (p && p.people >= FEW ? peopleSaid(p) : ""),
  "people-last": ({ people: p }) => (p && p.people < FEW ? peopleSaid(p) : ""),
  mainnet: ({ mainnet: m }) => (m ? [`Wallet: [\`${m.wallet}\`](${MAIN}/contract/${m.wallet}), ${day(m.date)} (WASM hash \`${m.program}\`).`, "",
    "| Step | Transaction |", "|---|---|", ...m.steps.map((s) => `| ${cell(s.step)} | [${s.tx.slice(0, 8)}](${MAIN}/tx/${s.tx}) |`)].join("\n") : missing("mainnet")),
  "latch-one": ({ latch }) => {
    if (!latch) return missing("latch-one");
    const tx = (text) => `${EXPLORER}/tx/${latch.wallets[0].steps.find((s) => s.step.endsWith(text)).tx}`;
    return `We pulled live mainnet smart-wallet WASM binaries by hash, deployed the exact bytes on testnet, and ran drain attempts against them. On the first build, [$30 transfers out immediately](${tx("sends $30 at once")}) before attaching, [one signature attaches the latch](${tx("with one signature")}), [the same key is blocked from draining the remaining $70](${tx("the other $70")}), and [unilateral latch removal is rejected](${tx("takes the latch off")}). [All ${latch.wallets.length + (latch.besideAPolicy ?? []).length} tested wallet builds](DEPLOYMENT.md#the-latch-on-programs-from-mainnet) · [state-cloned mainnet wallets](DEPLOYMENT.md#smart-wallets-on-mainnet).`;
  },
  copies: ({ copies: c }) => {
    if (!c) return missing("copies");
    const without = c.oneKeyCanEmpty - c.robbedWithoutAndHeldWithTheLatch;
    return `**Tested against state-cloned mainnet wallets.** Between ${day(c.since)} and ${day(c.date)}, ${c.wallets} smart wallets published signer configurations on Stellar mainnet; ${c.oneKeyCanEmpty} allow single-key full drains. `
      + "We cloned their exact contract address, WASM bytecode, storage state, and USDC environment into Soroban's test host, substituting only a $100 test balance and a test owner key. "
      + `Unprotected, that single key drained all $100 from ${c.robbedWithoutAndHeldWithTheLatch} clones. With the latch attached, the attacker was capped at $15 while the remainder queued, the paper panic code froze the account, and 2-of-2 recovery helpers rotated the owner key. `
      + (without ? `The remaining ${without} contracts omit OpenZeppelin policy hooks; \`attach\` detects this cleanly and refuses to mutate them. ` : "")
      + `Cloning real mainnet state also surfaced a composition bug before release: ${c.ofThoseBesideAnotherPolicy} wallets already carried an existing per-call signer policy that would deadlock unauthenticated guardian recovery, so \`attach\` now automatically registers a scoped recovery context rule when another policy is present.`;
  },
  latch: ({ latch }) => (latch ? ["| Mainnet WASM hash | Before latch: $30 drain | Attach latch | After latch: $70 drain | Unilateral detach |", "|---|---|---|---|---|",
    ...[...latch.wallets, ...(latch.besideAPolicy ?? [])].map((w) => {
      const proof = (text) => { const s = w.steps.find((x) => x.step.endsWith(text)); return s?.tx ? txLink(s.tx) : "refused in simulation"; };
      const signatures = w.policy ? "two signatures" : "one signature";
      return `| \`${w.program.slice(0, 8)}…\`${w.policy ? " (coexisting policy)" : ""} in [testnet wallet](${EXPLORER}/contract/${w.wallet}) | paid ${proof("sends $30 at once")} | ${signatures} ${proof(`with ${signatures}`)} | ${refusal(proof("the other $70"))} | ${refusal(proof("takes the latch off"))} |`;
    })].join("\n") : missing("latch")),
  "latch-steps": ({ latch }) => (latch ? [`Wallet: ${link(latch.wallets[0].wallet)}, running program ${link(latch.wallets[0].program)}. Everything else waits ${latch.delayLedgers} ledgers here, about a minute.`, "",
    ...table(latch.wallets[0].steps.map((s) => ({ ...s, step: s.step.replace(/^[0-9a-f]{8}: /, "") }))), "",
    `The same ${latch.wallets[0].steps.length} steps on the other ${latch.wallets.length - 1} programs${latch.besideAPolicy ? `, and on ${latch.besideAPolicy.length} wallets that carried another policy before,` : ""} are in \`testnet-deployment.json\`.`].join("\n") : missing("latch-steps")),
  forced: ({ forced }) => (forced ? [`Vault of the owner with the PIN: ${link(forced.vaults.pin)}. Vault of the owner with the alarm PIN: ${link(forced.vaults.alarm)}.`, "",
    ...table(forced.steps), "",
    `Seconds until the phone answered the $85 payment, round by round: ${forced.seconds.pin.join(", ")} with the PIN; ${forced.seconds.alarmPin.join(", ")} with the alarm PIN.`].join("\n") : missing("forced")),
};

const table = (steps) => ["| Step | Should | Transaction |", "|---|---|---|",
  ...steps.map((s) => `| ${cell(s.step)} | ${s.expected === "refused" ? `be refused${s.code ? ` (#${s.code})` : ""}` : "succeed"} | ${s.tx ? txLink(s.tx) : "simulation, no ledger entry"} |`)];
const scenario = (name, run) => (run ? [`Vault: ${link(run.vault)}.`, "", ...table(run.steps)].join("\n") : missing(name));

const day = (date) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const refusal = (proof) => (proof.startsWith("[") ? `failed ${proof}` : proof);

const missing = (section) => `<!-- FILL:evidence-${section} -->\nNo testnet run is recorded in this copy yet.`;

/** Replaces what is between `<!-- BEGIN:evidence-x -->` and `<!-- END:evidence-x -->`. */
export function render(text, data) {
  let out = text;
  for (const section of SECTIONS) {
    const pattern = new RegExp(`( *)(<!-- BEGIN:evidence-${section} -->\\n)[\\s\\S]*?(<!-- END:evidence-${section} -->)`, "g");
    const body = data ? renderers[section](data) : missing(section);
    // Inside a list the marker is indented, and what it holds has to be as well.
    out = out.replace(pattern, (_, indent, begin, end) => `${indent}${begin}${body.replace(/^(?=.)/gm, indent)}\n${indent}${end}`);
  }
  if (!data) return out;
  // The main run comes first: some steps have the same name in two.
  const steps = [data, data.separate, data.phoneAlarm, data.forced, data.allowance].flatMap((run) => run?.steps ?? []);
  if (data.pictures) steps.push({ step: "The sister freezes the vault in the pictures", tx: data.pictures.freeze });
  return out.replace(/(<!-- TX:([^|>]+?)(?:\|([^>]+?))? -->).*?(<!-- \/TX -->)/g, (_, begin, name, words, end) => {
    const step = steps.find((s) => s.step === name && s.ok !== false && s.tx);
    if (!step) throw new Error(`No recorded transaction for "${name}"`);
    return `${begin}${words ? `[${words}](${EXPLORER}/tx/${step.tx})` : txLink(step.tx)}${end}`;
  });
}

export function run(root, { check = false } = {}) {
  const source = join(root, "testnet-deployment.json");
  const read = (name) => (existsSync(join(root, name)) ? JSON.parse(readFileSync(join(root, name), "utf8")) : null);
  const data = existsSync(source) ? { ...read("testnet-deployment.json"), census: read("mainnet-census.json"), copies: read("mainnet-copies.json"), mainnet: read("mainnet-alarm.json"), robbery: read("mainnet-robbery.json"), paid: read("mainnet-payments.json"), people: read("people-answers.json") } : null;
  const stale = [];
  for (const target of TARGETS) {
    const file = join(root, target);
    if (!existsSync(file)) continue;
    const before = readFileSync(file, "utf8");
    const after = render(before, data);
    if (before === after) continue;
    stale.push(target);
    if (!check) writeFileSync(file, after);
  }
  return { found: data !== null, stale };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const check = process.argv.includes("--check");
  const { found, stale } = run(root, { check });
  if (!found) console.log("testnet-deployment.json is not there; tables say that no run is recorded.");
  if (check && stale.length) {
    console.error(`Evidence tables are out of date in: ${stale.join(", ")}. Run node scripts/render-evidence.mjs.`);
    process.exit(1);
  }
  console.log(stale.length ? `Updated ${stale.join(", ")}.` : "Evidence tables are up to date.");
}
