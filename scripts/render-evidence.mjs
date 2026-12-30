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
 *     "latch": { "delayLedgers", "wallets": [{ "program", "wallet", "steps": [{ "step", "expected", "code"?, "tx"? }] }],   // scripts/latch.ts --publish
 *                "besideAPolicy": [{ "program", "policy", "policyCode", "wallet", "steps" }] }   // scripts/latch.ts --beside --publish
 *   }
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const MAIN = "https://stellar.expert/explorer/public";
const TARGETS = ["README.md", "docs/DEPLOYMENT.md", "docs/LATCH.md", "docs/STOLEN-PHONE.md", "docs/WHO-NEEDS-THIS.md"];
const SECTIONS = ["contracts", "pictures", "steps", "phone", "phone-alarm", "separate", "allowance", "forced", "latch-steps", "latch-one", "latch", "survey", "copies", "market", "wallets", "mainnet", "mainnet-one", "people", "people-first", "people-last"];

const cell = (value) => String(value ?? "").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

function link(value) {
  if (/^C[A-Z2-7]{55}$/.test(value)) return `[\`${value}\`](${EXPLORER}/contract/${value})`;
  return `\`${cell(value)}\``;
}

const FEW = 5;
/** Everybody who answered is counted. */
function peopleSaid(p) {
  const words = p.quotes.flatMap((i) => p.words[i] ?? []).map(({ words: said, name }) => `"${cell(said)}"${name ? ` (${cell(name)})` : ""}`).join(" Another: ");
  if (p.people === 1) {
    return `**One person outside this project has tried it so far.** Asked which of two payments calls for help, they picked the ${p.right ? "right one, as half of all guesses do" : "wrong one, which is what we hoped for"}. `
      + `${p.would.yes ? "They would want" : p.would.maybe ? "They would maybe want" : "They would not want"} an alarm PIN in their own money app${words ? `, and wrote: ${words}` : "."}`;
  }
  return `**${p.people} people outside this project have tried it so far.** Asked which of two payments calls for help, ${p.right} of them picked the right one; guessing gets half. `
    + `${p.would.yes} would want an alarm PIN in their own money app, ${p.would.maybe} maybe, ${p.would.no} not.${words ? ` One wrote: ${words}` : ""}`;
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
    return `All four are from one run on Stellar testnet: [the $85 with the PIN](${tx(p.withPin)}), [the $85 with the alarm PIN](${tx(p.withAlarm)}), and [the freeze by the sister](${tx(p.freeze)}) before either could leave. The first two pictures are the same file, byte for byte.`;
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
  survey: ({ survey: s }) => (s ? [`Between ledgers ${s.ledgers.first} and ${s.ledgers.last}, about a week up to ${cell(s.date)}, ${s.accounts} smart accounts on Stellar mainnet announced their rules. `
    + `We could read ${s.readable} of them. **In ${s.oneKey}, one key can send everything at once, with no limit and no wait.** `
    + `They run ${s.programs} different programs, and in ${s.programsWithOneKey} of those at least one account is set up like that. One program alone has ${s.largestProgram} of the accounts, and only ${s.holdingNow} of all of them hold USDC or XLM now, so many may be tests. `
    + (s.latch ? `Counted again on ${cell(s.latch.date)}, when fewer were left in the servers' week of history: ${s.latch.oneKey} of ${s.latch.readable}, and ${s.latch.onTestedPrograms} of those ${s.latch.oneKey} run a program [the latch](LATCH.md) is tested on. ` : "")
    + "`npx tsx scripts/survey.ts` counts again. It prints no addresses."].join("") : missing("survey")),
  market: ({ copies: c }) => (c ? `**One key is enough to empty most smart wallets we found.** ${c.wallets} of them announced their rules on Stellar mainnet between ${day(c.since)} and ${day(c.date)}. In ${c.oneKeyCanEmpty}, one key can send everything at once, with no limit and no wait. We copied those ${c.oneKeyCanEmpty} and [robbed the copies](DEPLOYMENT.md#smart-wallets-on-mainnet). With the latch on them, ${c.robbedWithoutAndHeldWithTheLatch} held. Many of these wallets may be tests.` : missing("market")),
  wallets: ({ copies: c }) => (c ? `An alarm only saves money that waits. If a smart wallet sends everything at once, its owner adds a limit, a wait and a freeze with one signature, and the money stays where it is. We call that [the latch](docs/LATCH.md). We tried it on copies of ${c.oneKeyCanEmpty} real wallets from Stellar mainnet that one key can empty: ${c.robbedWithoutAndHeldWithTheLatch} held, and the other ${c.oneKeyCanEmpty - c.robbedWithoutAndHeldWithTheLatch} cannot carry it.` : missing("wallets")),
  "mainnet-one": ({ mainnet: m }) => (m ? `**The hidden alarm has run on Stellar's main network too.** A wallet with the unchanged program of Stellar's Smart Account Kit paid somebody twice: [this payment](${MAIN}/tx/${m.payments.pin}) is an ordinary one, and [this one](${MAIN}/tx/${m.payments.alarm}) calls for help from a park in Nairobi. It needs no contract of ours.` : missing("mainnet-one")),
  people: ({ people: p }) => (p ? peopleSaid(p) : missing("people")),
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
    return `**Tried on every such wallet we could find on mainnet.** ${c.wallets} smart accounts announced their rules there between ${day(c.since)} and ${day(c.date)}, and one key can empty ${c.oneKeyCanEmpty} of them. `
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
  const data = existsSync(source) ? { ...read("testnet-deployment.json"), survey: read("smart-accounts-survey.json"), copies: read("mainnet-copies.json"), mainnet: read("mainnet-alarm.json"), people: read("people-answers.json") } : null;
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
