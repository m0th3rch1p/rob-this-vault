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
const SECTIONS = ["contracts", "pictures", "steps", "phone", "phone-alarm", "separate", "allowance", "forced", "latch-steps", "latch-one", "latch", "census", "census-one", "any-wallet", "any-wallet-one", "varial", "unchanged", "unchanged-one", "wallets-kit", "wallets-kit-one", "paid", "paid-one", "copies", "market", "wallets", "mainnet", "mainnet-one", "mainnet-latch", "mainnet-contracts", "robbery", "costs", "people", "people-first", "people-last"];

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
    return `**One person outside this project has tried it so far.** ${p.would.yes ? "They would want" : p.would.maybe ? "They would maybe want" : "They would not want"} an alarm PIN in their own money app${words ? `, and wrote: ${words}` : "."}`;
  }
  const others = [[p.would.maybe, "maybe"], [p.would.no, "would not"]].filter(([n]) => n).map(([n, what]) => `${inWords(n)} ${what}`).join(", and ");
  return `**${capital(inWords(p.people))} people outside this project have tried it so far.** ${picks ? `Asked which of two payments calls for help, ${inWords(p.right)} of them picked the right one. Guessing gets half${p.people < 20 ? ", and so few answers say nothing about it" : ""}. ` : ""}`
    + `${capital(inWords(p.would.yes))} would want an alarm PIN in their own money app${others && `, ${others}`}.${one?.name ? ` One of them, ${cell(one.name)}, wrote: "${cell(one.words)}".` : words ? ` One wrote: ${words}` : ""}${!picks && p.doubt ? ` ${p.doubt}` : ""}`;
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
    return `All four are from one run on Stellar testnet: [the $85 with the PIN](${tx(p.withPin)}), [the $85 with the alarm PIN](${tx(p.withAlarm)}), and [the freeze by the sister](${tx(p.freeze)}) before either could leave. In this demo a payment waits 10 minutes, and not a day. The first two pictures are the same file, byte for byte.`;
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
    const NAMES = { OpenZeppelin: "Made with OpenZeppelin's library", others: "Others, whose source we do not have" };
    const row = (m) => `| ${NAMES[m.name] ?? m.name} | ${count(m.wallets)} | ${count(m.wallets - m.asleep)} | ${count(m.usdc)} | ${count(m.wallets - m.notRead)} | ${count(m.oneKey)} | ${count(m.several)} |`;
    return [`**One key is enough to empty almost every smart wallet on Stellar.** On ${day(c.closed)} the main network had ${count(c.contracts)} contracts, and ${count(c.wallets)} of them were smart wallets: contracts that decide themselves whose signature they accept. We could read the rules of ${count(read)}. **In ${count(c.oneKey)} of those, one key can send everything at once, with no limit and no wait. ${c.several} ask for a second one.**`, "",
      "| The program | Smart wallets | Awake | USDC in them | We could read | One key is enough | More are needed |", "|---|---|---|---|---|---|---|", ...c.makers.map(row), "",
      "What these numbers do not say:", "",
      "- That is how wallets work today, and no fault of these programs. The first three can ask for more, with a second signer, a limit or a policy. Hardly anybody uses it.",
      `- ${count(c.asleep)} of the wallets are asleep: nobody has paid for their storage lately, so the network has moved them into its archive, with what they hold. Of the ${count(c.awake.wallets)} that are awake we could read ${count(c.awake.wallets - c.awake.notRead)}, and ${c.awake.several} of those ask for more than one key.`,
      `- They hold little so far: together ${count(c.usdc)} USDC and ${count(c.xlm)} XLM. ${count(c.holding)} hold some token.`,
      `- We counted contracts, not people. Some belong to the same owner or service: one key opens ${count(c.keys.mostWalletsWithOne)} of them. In all there are ${count(c.keys.different)} different keys. A few of the others may be no wallets at all.`, "",
      `\`npx tsx scripts/census.ts\` counts again${c.run ? `, and [GitHub's computer counted these](${c.run})` : ""}. It reads the complete state of the network, 5 GB, from the archive that new nodes start from (this was ledger ${c.ledger}). The name of each file is its hash, and all of them together give the hash in the ledger's header, so nobody on the way can add a wallet or leave one out. It prints totals and no addresses, because a list of weakly protected wallets helps nobody but a thief.`].join("\n");
  },
  "census-one": ({ census: c }) => (c ? `**On Stellar, one key is enough.** On ${day(c.closed)} we went through all ${count(c.wallets)} smart wallets on the main network, and could read the rules of ${count(c.wallets - c.notRead)}. ${c.several} of those ask for a second key. In the other ${count(c.oneKey)}, one key sends everything, at once.${c.asleep * 2 > c.wallets ? " It is early: most of them lie unused so far." : ""} [How we counted, and how much they hold](docs/WHO-NEEDS-THIS.md#and-on-stellar).` : missing("census-one")),
  "any-wallet": ({ census: c, anyWallet: a, passkeyKit: k, ordinary: o }) => (c && a ? ["| Whose program | Its hash on the main network | Smart wallets there that run it | With the PIN | With the alarm PIN |", "|---|---|---|---|---|",
    ...a.wallets.map((w) => `| ${w.maker} | \`${w.program.slice(0, 8)}…\` in [this wallet](${EXPLORER}/contract/${w.wallet}) | ${count(running(c)[w.program])} | ${txLink(w.pin)} | ${txLink(w.alarm)} |`), "",
    `Together they run in ${count(reach(c, a))} of the ${count(c.wallets)} smart wallets on the main network. The alarm key of these twelve is in \`testnet-deployment.json\` on purpose, and \`./demo.sh verify\` reads the alarms with it.`,
    ...(k ? ["", `[The example for Passkey Kit](../examples/passkey-kit) pays with the kit itself, as it is: [this wallet](${EXPLORER}/contract/${k.wallet}) paid [with the PIN](${EXPLORER}/tx/${k.pin}) and [with the alarm PIN](${EXPLORER}/tx/${k.alarm}).`] : []),
    ...(o ? ["", `**An ordinary account needs no contract for it.** [This one](${EXPLORER}/account/${o.wallet}) paid 15 XLM [with the PIN](${EXPLORER}/tx/${o.pin}) and [with the alarm PIN](${EXPLORER}/tx/${o.alarm}). The number stands in [the address that they come from](HIDDEN-ALARM.md#in-an-ordinary-account). [The example](../examples/ordinary-account) does it again.`] : [])].join("\n") : missing("any-wallet")),
  "any-wallet-one": ({ census: c, anyWallet: a, varial: v }) => (c && a ? `**The contracts of the wallets that people have can carry it.** ${Math.floor((100 * reach(c, a)) / c.wallets)} of 100 smart wallets on Stellar's main network run one of ${inWords(a.wallets.length)} programs. [The alarm worked in all ${inWords(a.wallets.length)} programs](docs/DEPLOYMENT.md#the-alarm-in-other-wallets), on testnet and as they are: a wallet's contract never sees the number. Its app has to make one call more, or the page that prepares the payment.${v ? `\n\n**It goes into ordinary accounts too, without any contract,** and most accounts on Stellar are of that kind: [how](docs/HIDDEN-ALARM.md#in-an-ordinary-account), and [an example](examples/ordinary-account) of 20 seconds. [Our patch](examples/varial#with-the-patch) gives Varial an alarm password of its own, for the payments that you make in it: [this one](${EXPLORER}/tx/${v.alarm}) calls for help. The wallet's own ${count(v.tests)} tests pass with it.` : ""}` : missing("any-wallet-one")),
  varial: ({ varial: v }) => (v ? `Both payments are from one run on testnet, by [this wallet](${EXPLORER}/account/${v.wallet}): [85 XLM after the usual password](${EXPLORER}/tx/${v.pin}), and [85 XLM after the alarm password](${EXPLORER}/tx/${v.alarm}), which calls for help. The two pictures of "Sent!" are the same file, byte for byte. \`./demo.sh verify\` finds the call for help on the ledger, and so does [the helper's page](https://rob-this-vault.blackcat.co.ke/#watch/${v.wallet}/${v.alarmKey}). Its alarm key is public on purpose.

The wallet's own ${count(v.tests)} tests pass with the patch as they do without it, and so do nine of ours. One of the wallet's tests lists everything that a reset has to delete. There we added our entry.` : missing("varial")),
  unchanged: ({ unchanged: u }) => (u ? `**Our page [Pay from the wallet you have](https://rob-this-vault.blackcat.co.ke/#send).** From [this ordinary account](${EXPLORER}/account/${u.ordinary.wallet}) the wallet signed [15 XLM](${EXPLORER}/tx/${u.ordinary.pin}), and [15 XLM with a call for help](${EXPLORER}/tx/${u.ordinary.alarm}) from ${u.placeName}. Its window was the same picture both times, byte for byte, and the page said the same. The money left at once. The page works on the main network too: [with real money](#with-real-money).${u.app ? `

**Varial's app on a phone.** Version ${u.app.version} from the Play Store, on a phone with Android 15 and with a new account. With our page open in Chrome on the same phone it signed [1 XLM](${EXPLORER}/tx/${u.app.onPhone.pin}) and [1 XLM with a call for help](${EXPLORER}/tx/${u.app.onPhone.alarm}). With the page open on a computer it signed [1 XLM](${EXPLORER}/tx/${u.app.besideComputer.pin}) and [1 XLM with a call for help](${EXPLORER}/tx/${u.app.besideComputer.alarm}) from ${u.placeName}. A script tapped the phone and compared the app's screens: the same words after both PINs, because the app allows no pictures. After "Cancel" in the app nothing was sent. The page and the app talk over WalletConnect ([our side of it](../../sdk/src/wallet-connect.ts)). All of this was on testnet.` : ""}

**Our page [Keep your wallet](https://rob-this-vault.blackcat.co.ke/#own).** The same account is the only key of [these savings](${EXPLORER}/contract/${u.savings.wallet}). [$85 after the usual PIN](${EXPLORER}/tx/${u.savings.usual}) and [$85 after the alarm PIN](${EXPLORER}/tx/${u.savings.alarm}) both had to wait a day. The wallet's window and the page showed the same pictures both times. A sister in another browser, who has only her link, read the place and [froze the savings](${EXPLORER}/tx/${u.savings.freeze}). All $100 are still there.

${u.app ? "The alarm keys" : "Both alarm keys"} are in \`testnet-deployment.json\` on purpose, so that \`./demo.sh verify\` and [the helper's page](https://rob-this-vault.blackcat.co.ke/#watch/${u.savings.wallet}/${u.savings.alarmKey}) can read the calls.` : missing("unchanged")),
  "wallets-kit": ({ walletsKit: k }) => (k ? ["| The wallet, as its makers wrote it | 15 XLM after the PIN | 15 XLM after the alarm PIN |", "|---|---|---|",
    ...k.wallets.map((w) => `| [${w.name}](${EXPLORER}/account/${w.wallet}) ${w.version} | [Nothing](${EXPLORER}/tx/${w.pin}) | [Calls for help](${EXPLORER}/tx/${w.alarm}), from our example, Uhuru Park in Nairobi |`)].join("\n") : ""),
  "wallets-kit-one": ({ walletsKit: k }) => (k ? `**An app can put it in front of other people's wallets,** with one line around its list of wallets and a PIN window of its own. Apps on Stellar ask wallets to sign through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit), which was downloaded [137,899 times](https://api.npmjs.org/downloads/point/2026-12-01:2026-12-30/@creit.tech/stellar-wallets-kit) in December. [With our \`withAlarm\`](examples/wallets-kit), ${k.wallets.map((w, i) => `${i === k.wallets.length - 1 ? "and " : ""}[${w.name}](${EXPLORER}/tx/${w.alarm})`).join(", ").replace(/, and /, " and ")} signed a call for help on testnet, each as its makers wrote it. We have not tried the kit's other wallets. Nobody uses this yet: we wrote it on 1 January, and its makers do not know about it.` : ""),
  "unchanged-one": ({ unchanged: u }) => (u ? `**The same wallet, unchanged, also opens savings that wait,** with test money. From [these](${EXPLORER}/contract/${u.savings.wallet}) the [$85 after the alarm PIN](${EXPLORER}/tx/${u.savings.alarm}) did not leave, and a sister in another browser [froze them](${EXPLORER}/tx/${u.savings.freeze}). [How to repeat it, and what it does not protect](examples/varial).` : missing("unchanged-one")),
  paid: ({ paid: p }) => (p ? `On 1 January 2027, on Stellar's main network, through our page at its own address:

| Stellar's own wallet, unchanged | After the PIN | After the alarm PIN |
|---|---|---|
| The app from the Play Store, ${p.phone.version}, on a phone with Android 15 | [${p.phone.sum} XLM](${MAIN}/tx/${p.phone.pin}) | [${p.phone.sum} XLM, calls for help](${MAIN}/tx/${p.phone.alarm}) |
| The browser wallet, ${p.browser.version}, built by us from its source | [${p.browser.sum} XLM](${MAIN}/tx/${p.browser.pin}) | [${p.browser.sum} XLM, calls for help from ${p.browser.placeName}](${MAIN}/tx/${p.browser.alarm}) |

**Who paid whom.** Both accounts are ours, [this one](${MAIN}/account/${p.phone.from}) and [this one](${MAIN}/account/${p.browser.from}), and a script did the typing and tapping. We bought the XLM for it. As far as we know nobody else has paid there yet. The place is an example, not where we were.

The helper's page showed both calls for help, and stayed silent after the two payments with the PIN. Their alarm keys are in \`mainnet-payments.json\` on purpose, so that \`./demo.sh verify\` can read the calls.

**Look at "Transaction details" before you confirm.** Above them, the app says "No balance changes detected" on the main network, although the payment moves money. It says so after either PIN. Under "Transaction details" the sum and the address are right. For the run in the browser we answered in the place of Varial's own server, so that version said that it could not scan anything, and its button read "Confirm anyway".` : missing("paid")),
  "paid-one": ({ paid: p }) => (p ? `**It has run with real money, in Stellar's own wallet as its makers wrote it.** On 1 January 2027, on the main network, we paid ${p.phone.sum} XLM twice from Varial's app on a phone, and ${p.browser.sum} XLM twice from Varial in a browser. After the PIN her page stayed silent ([phone](${MAIN}/tx/${p.phone.pin}), [browser](${MAIN}/tx/${p.browser.pin})). After the alarm PIN **it called for help** ([phone](${MAIN}/tx/${p.phone.alarm}), [browser](${MAIN}/tx/${p.browser.alarm})). The wallet showed the same with either PIN. Both accounts are ours, and as far as we know nobody else has paid there yet. [All of it](examples/varial#with-real-money).` : missing("paid-one")),
  market: ({ census: s, copies: c }) => (s && c ? `**One key is enough to empty almost every smart wallet on Stellar.** In ${count(s.oneKey)} of the ${count(s.wallets - s.notRead)} that we could read on the main network, it can send everything at once, with no limit and no wait ([how we counted](WHO-NEEDS-THIS.md#and-on-stellar)). We copied ${c.oneKeyCanEmpty} of them and [robbed the copies](DEPLOYMENT.md#smart-wallets-on-mainnet). With the latch on them, ${c.robbedWithoutAndHeldWithTheLatch} held.` : missing("market")),
  wallets: ({ copies: c, robbery: r }) => (c ? `**An alarm only saves money that waits.** [The latch](docs/LATCH.md) adds a limit, a wait and a freeze to a smart wallet, with one signature of its owner, and the money stays where it is. We tried it on copies of ${c.oneKeyCanEmpty} real wallets from Stellar mainnet that one key can empty: ${c.robbedWithoutAndHeldWithTheLatch} held, and the other ${c.oneKeyCanEmpty - c.robbedWithoutAndHeldWithTheLatch} cannot carry it.${r ? " It has [run on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) too, on a wallet with the unchanged program of Stellar's Smart Account Kit." : ""}` : missing("wallets")),
  "mainnet-one": ({ mainnet: m, robbery: r }) => {
    if (!m) return missing("mainnet-one");
    if (!r) return `**The hidden alarm has run on Stellar's main network too.** A wallet with the unchanged program of Stellar's Smart Account Kit paid somebody twice: [this payment](${MAIN}/tx/${m.payments.pin}) is an ordinary one, and [this one](${MAIN}/tx/${m.payments.alarm}) calls for help from a park in Nairobi. It needs no contract of ours.`;
    const tx = robberyLink(r);
    return `**Robbed on Stellar's main network too,** with play money and [a script of ours](scripts/mainnet-vault.ts) in every role. [Our vault](${MAIN}/contract/${r.contracts.vault}) held 0.1 KALE, a coin worth next to nothing. The robber had the phone and got ${tx("0.01", "The robber makes the owner pay 0.01: it goes at once")}. Two payments of 0.04, ${tx("one with the PIN", "0.04 with the everyday PIN: it waits for a day")} and ${tx("one with the alarm PIN", "0.04 with the alarm PIN: it waits for a day")}, had to wait for a day, and ${tx("one freeze", "The freeze, signed beforehand, is sent")} threw out both. Which of them calls for help? Only the alarm key shows it, and [we published that key](docs/DEPLOYMENT.md#robbed-on-the-main-network).

**Now it is your turn.** [A second vault](${MAIN}/contract/${r.contracts.open}) there is frozen, and everybody has the key of its stolen phone: the SHA-256 of \`${r.phoneWords}\`. [Take the money](https://rob-this-vault.blackcat.co.ke/#rob), or run \`npx rob-this-vault\`.`;
  },
  "mainnet-latch": ({ robbery: r }) => {
    if (!r) return "";
    const tx = robberyLink(r);
    return `On the main network it went on [a wallet with the unchanged program of Stellar's Smart Account Kit](${MAIN}/contract/${r.contracts.wallet}). Before that, ${tx("0.03 KALE left at once", "Without the latch, the wallet's key sends 0.03 at once")}. The owner signed ${tx("once", "The owner puts the latch on, with one signature")}. Then the robber got ${tx("0.01", "0.01 goes at once: it is under the day's limit")}, ${tx("the next 0.05", "The robber announces 0.05: it waits")} had to wait, and ${tx("a code from a piece of paper", "Somebody types the code from the paper on another phone")} threw them out.`;
  },
  "mainnet-contracts": ({ robbery: r }) => {
    if (!r) return "";
    const by = (step) => robberyLink(r)([...r.vault.steps, ...r.latch.steps].find((s) => s.step === step).tx.slice(0, 8), step);
    const program = (name, what, step) => `| ${what} | \`${r.programs[name]}\` | ${by(step)} |`;
    const contract = (name, what, step) => `| ${what} | [\`${r.contracts[name]}\`](${MAIN}/contract/${r.contracts[name]}) | ${by(step)} |`;
    return ["On the main network:", "", "| Contract | Id or wasm hash | Put there in |", "|---|---|---|", program("vault", "smart vault code", "The program of the vault"), program("latch", "latch code", "The program of the latch"),
      contract("vault", "the vault that was robbed", "The vault"), contract("open", "the vault that you may rob", "A second vault, for everybody to rob"), contract("latch", "the latch", "The latch"),
      contract("keys", "software key verifier", "The contract that checks keys"), contract("passkeys", "passkey verifier", "The contract that checks passkeys")].join("\n");
  },
  costs: ({ robbery: r }) => {
    if (!r?.dollarsPerXlm) return "";
    const steps = [...r.vault.steps, ...r.latch.steps];
    const xlm = (stroops) => Number((stroops / 1e7).toPrecision(2));
    const fee = (step) => steps.find((s) => s.step === step).fee;
    const cents = (stroops) => (stroops / 1e7) * r.dollarsPerXlm * 100;
    const payments = steps.filter((s) => s.tx && /^(The robber makes the owner pay|0\.04 with|The new phone pays)/.test(s.step)).map((s) => s.fee);
    const most = cents(Math.max(...payments));
    return `**What it costs.** The alarm adds no fee. The rest are the network's fees, as we saw them [on the main network](docs/DEPLOYMENT.md#robbed-on-the-main-network) on ${day(r.date)}: ${xlm(fee("The vault"))} XLM to make a vault, once (about ${Math.round(cents(fee("The vault")))} cents that day), ${xlm(Math.min(...payments))} to ${xlm(Math.max(...payments))} XLM for a payment (${most < 1 ? "less than a cent" : `up to ${Math.ceil(most)} cents`}), and ${xlm(fee("The owner puts the latch on, with one signature"))} XLM to put the latch on a wallet. The wallet's maker can pay them for its users, as [a free service](docs/DEPLOYMENT.md#a-hidden-alarm-on-the-main-network) did for us.`;
  },
  robbery: ({ robbery: r }) => {
    if (!r) return missing("robbery");
    const contract = (name, what, program = name) => `| ${what} | [\`${r.contracts[name]}\`](${MAIN}/contract/${r.contracts[name]}) | \`${r.programs[program]}\` |`;
    const said = (steps) => ["| Step | What the network said | Its fee in XLM |", "|---|---|---|", ...steps.map((s) => `| ${cell(s.step)} | ${s.tx ? `[${s.tx.slice(0, 8)}](${MAIN}/tx/${s.tx})` : `refused, #${s.refused}`} | ${s.fee ? (s.fee / 1e7).toFixed(4) : ""} |`)].join("\n");
    return [`| ${day(r.date)} | Address | Program |`, "|---|---|---|", contract("vault", "The vault"), contract("open", "The second vault, for everybody", "vault"), contract("keys", "What checks their keys"), contract("passkeys", "What checks their passkeys"),
      contract("latch", "The latch"), contract("wallet", "The wallet of another make"), "", "**The vaults**", "", said(r.vault.steps), "", "**The wallet with the latch**", "", said(r.latch.steps)].join("\n");
  },
  people: ({ people: p }) => (p ? peopleSaid(p, true) : missing("people")),
  // In the README it stands behind the evidence from others while it is only a few people, and in front of it later.
  "people-first": ({ people: p }) => (p && p.people >= FEW ? peopleSaid(p) : ""),
  "people-last": ({ people: p }) => (p && p.people < FEW ? peopleSaid(p) : ""),
  mainnet: ({ mainnet: m }) => (m ? [`Wallet: [\`${m.wallet}\`](${MAIN}/contract/${m.wallet}), ${day(m.date)}. It runs program \`${m.program}\`.`, "",
    "| Step | Transaction |", "|---|---|", ...m.steps.map((s) => `| ${cell(s.step)} | [${s.tx.slice(0, 8)}](${MAIN}/tx/${s.tx}) |`)].join("\n") : missing("mainnet")),
  "latch-one": ({ latch }) => {
    if (!latch) return missing("latch-one");
    const tx = (text) => `${EXPLORER}/tx/${latch.wallets[0].steps.find((s) => s.step.endsWith(text)).tx}`;
    return `We fetched the programs of real wallets on mainnet by their hash, put the same bytes on testnet, and robbed wallets with them there. On the first of them [$30 leaves at once](${tx("sends $30 at once")}), [the latch goes on with one signature](${tx("with one signature")}), [the same key is refused the other $70](${tx("the other $70")}), and [so is taking the latch off](${tx("takes the latch off")}). [All ${latch.wallets.length + (latch.besideAPolicy ?? []).length} wallets](DEPLOYMENT.md#the-latch-on-programs-from-mainnet), and [copies of the real ones](DEPLOYMENT.md#smart-wallets-on-mainnet).`;
  },
  copies: ({ copies: c }) => {
    if (!c) return missing("copies");
    const without = c.oneKeyCanEmpty - c.robbedWithoutAndHeldWithTheLatch;
    return `**Tried on copies of real ones.** ${c.wallets} smart wallets announced their rules on the main network between ${day(c.since)} and ${day(c.date)}, and one key can empty ${c.oneKeyCanEmpty} of them. `
      + "We copied those into Soroban's test host: the same address, program, rules and history, next to the real USDC contract. Two things in a copy are ours: $100, and our key in the place of the owner's. "
      + `Without the latch, that key took all $100 from ${c.robbedWithoutAndHeldWithTheLatch} copies. With it, the same key got its $15 and the rest had to wait, the paper code stopped it, and two helpers gave the wallet a new key. `
      + (without ? `The other ${without} cannot carry the latch, because their programs lack a function it needs. Our code notices that and leaves them alone. ` : "")
      + `The copies also showed us a mistake: ${c.ofThoseBesideAnotherPolicy} of these wallets carry a policy that asks for a signature every time, and nobody signs a rescue. There, attaching the latch now also adds a rule that is only good for a rescue.`;
  },
  latch: ({ latch }) => (latch ? ["| Program, by the hash it has on mainnet | Before: $30 leaves at once | The latch goes on | The same key: the other $70 | Taking the latch off |", "|---|---|---|---|---|",
    ...[...latch.wallets, ...(latch.besideAPolicy ?? [])].map((w) => {
      const proof = (text) => { const s = w.steps.find((x) => x.step.endsWith(text)); return s?.tx ? txLink(s.tx) : "refused in simulation"; };
      const signatures = w.policy ? "two signatures" : "one signature";
      return `| \`${w.program.slice(0, 8)}…\`${w.policy ? " beside another policy," : ""} in [this wallet](${EXPLORER}/contract/${w.wallet}) | paid ${proof("sends $30 at once")} | ${signatures} ${proof(`with ${signatures}`)} | ${refusal(proof("the other $70"))} | ${refusal(proof("takes the latch off"))} |`;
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
