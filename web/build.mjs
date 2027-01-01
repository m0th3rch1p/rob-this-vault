// Static build. `--scripted` swaps in the test engine and writes to dist-scripted, never to dist.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { reach } from "../scripts/render-evidence.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require_ = (await import("node:module")).createRequire(import.meta.url);

const EXPLORER = "https://stellar.expert/explorer/testnet";
const MAIN_EXPLORER = "https://stellar.expert/explorer/public";

/** Step names written by scripts/testnet.ts, and how the opening page shows each one. */
const HIGHLIGHTS = [
  ["Thief takes $85", "Refused", "refused", "A thief’s $85 drain"],
  ["Victim enters the panic code", "Frozen", "frozen", "A panic code wiping the queue"],
  ["Recovery finishes", "Recovered", "waiting", "A new phone taking over"],
];
/** The same, once a vault has been robbed on the main network. */
const MAIN_HIGHLIGHTS = [
  ["0.04 with the alarm PIN: it waits for a day", "Calls for help", "refused", "A payment with the alarm PIN. It has to wait"],
  ["The freeze, signed beforehand, is sent", "Frozen", "frozen", "One freeze throws out both payments"],
  ["Two of the three guardians move the vault to a new phone", "Recovered", "waiting", "A new phone taking over"],
];
const pick = (names, steps, explorer) => names.flatMap(([name, stamp, tone, label]) => {
  const step = steps.find((s) => s.step === name && s.ok !== false && /^[0-9a-f]{64}$/.test(s.tx ?? ""));
  return step ? [{ stamp, tone, label, url: `${explorer}/tx/${step.tx}` }] : [];
});

/** Public evidence, read at build time from what `scripts/testnet.ts --publish` wrote. Nothing is invented. */
export async function readEvidence(root = resolve(here, "..")) {
  const links = [];
  let highlights = [];
  let code = process.env.ORBIT_REPO_URL ?? null;
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  if (!code && repo) code = repo.replace(/^git\+/, "").replace(/\.git$/, "");
  const file = join(root, "testnet-deployment.json");
  let production = null;
  let latchId = null;
  let tried = null;
  let ordinary = null;
  if (existsSync(file)) {
    const { contracts = {}, vaults = {}, steps = [], anyWallet = null, ordinary: account = null } = JSON.parse(await readFile(file, "utf8"));
    tried = anyWallet;
    ordinary = account && `${EXPLORER}/tx/${account.alarm}`;
    const contract = (label, id) => /^C[A-Z2-7]{55}$/.test(id ?? "") && links.push({ label, url: `${EXPLORER}/contract/${id}` });
    contract("A vault like yours, with demo delays", vaults.demo);
    if (/^C[A-Z2-7]{55}$/.test(vaults.production ?? "")) production = `${EXPLORER}/contract/${vaults.production}`;
    contract("A vault with real delays: 24 and 48 hours", vaults.production);
    contract("Passkey verifier contract", contracts["passkey verifier"]?.id);
    if (/^C[A-Z2-7]{55}$/.test(contracts["the latch"]?.id ?? "")) latchId = contracts["the latch"].id;
    highlights = pick(HIGHLIGHTS, steps, EXPLORER);
  }
  const read = async (name) => (existsSync(join(root, name)) ? JSON.parse(await readFile(join(root, name), "utf8")) : null);
  // Written by scripts/census.ts, copies.ts, demands.ts, robberies.ts, mainnet.ts and mainnet-vault.ts.
  const [census, copies, demands, robbed, main, robbery] = await Promise.all(["mainnet-census.json", "mainnet-copies.json", "testnet-demands.json", "testnet-robberies.json", "mainnet-alarm.json", "mainnet-robbery.json"].map(read));
  return {
    code, production, links, highlights: robbery ? pick(MAIN_HIGHLIGHTS, robbery.vault.steps, MAIN_EXPLORER) : highlights, spot: demands && readDemands(demands), robberies: robbed?.robberies.length ?? null,
    alarm: main && { number: main.numbers.alarm, url: `${MAIN_EXPLORER}/tx/${main.payments.alarm}`, place: `${main.place.lat}, ${main.place.lon}`, name: main.placeName },
    open: robbery && { url: `${MAIN_EXPLORER}/contract/${robbery.contracts.open}`, coins: Number(robbery.left.open) / 1e7 },
    census: census && { date: census.closed, wallets: census.wallets, asleep: census.asleep, readable: census.wallets - census.notRead, oneKey: census.oneKey, alarm: tried && reach(census, tried) },
    ordinary,
    latch: latchId && copies && { url: `${EXPLORER}/contract/${latchId}`, date: copies.date, wallets: copies.wallets, oneKey: copies.oneKeyCanEmpty, held: copies.robbedWithoutAndHeldWithTheLatch },
  };
}

/** What scripts/checks.ts can check, in one file for the page "Check it yourself". */
async function readRecords(root = resolve(here, "..")) {
  const files = { deployment: "testnet-deployment.json", robberies: "testnet-robberies.json", demands: "testnet-demands.json", alarm: "mainnet-alarm.json", robbery: "mainnet-robbery.json", paid: "mainnet-payments.json" };
  const records = await Promise.all(Object.entries(files).map(async ([name, file]) => (existsSync(join(root, file)) ? [[name, JSON.parse(await readFile(join(root, file), "utf8"))]] : [])));
  return Object.fromEntries(records.flat());
}

/**
 * For the page's game: one vault from each place, with one payment by each PIN in the order in which they were made. Which is
 * which stays here. The first payment of a vault is left out. It costs more than the later ones, with either PIN, and whoever
 * looks up the fees would take that for the answer.
 */
function readDemands({ phones, rounds, result }) {
  const one = new Map();
  for (const [vault, { key, name }] of Object.entries(phones)) {
    const later = rounds.filter((r) => r.vault === vault).slice(1);
    const two = ["pin", "alarm"].map((pin) => later.find((r) => r.pin === pin));
    if (one.has(name) || two.includes(undefined)) continue;
    one.set(name, { vault, key, name, to: two[0].to, payments: later.filter((r) => two.includes(r)).map(({ tx, at, until, number }) => ({ tx, at, until, number })) });
  }
  const games = [...one.values()];
  return { rounds: rounds.length, details: result.details, right: result.right, high: result.high, games };
}

/**
 * Where closed-page alerts come from, or null: then the watch page only warns while it is open.
 * web/push.json names the deployed service and its public key; the environment can replace them.
 * A half or wrong setting stops the build, so that it cannot ship looking as if it worked.
 */
export async function readPush(env = process.env) {
  const url = env.ORBIT_PUSH_URL?.replace(/\/+$/, "");
  const key = env.ORBIT_PUSH_KEY;
  if (!url && !key) return null;
  if (!url || !key) throw new Error("ORBIT_PUSH_URL and ORBIT_PUSH_KEY go together");
  if (!/^B[A-Za-z0-9_-]{86}$/.test(key)) throw new Error("ORBIT_PUSH_KEY is not the public key that push/scripts/vapid.mjs prints");
  const headers = await readFile(join(here, "public/_headers"), "utf8");
  if (!headers.match(/connect-src ([^;]+)/)[1].split(" ").includes(url)) throw new Error("ORBIT_PUSH_URL is not allowed by connect-src in web/public/_headers");
  // The bot that rings. Optional: without it the page does not mention Telegram.
  const bot = env.ORBIT_TELEGRAM_BOT;
  if (bot && !/^[A-Za-z]\w{3,30}bot$/i.test(bot)) throw new Error("ORBIT_TELEGRAM_BOT is not the username of a bot");
  return { url, key, ...(bot ? { bot } : {}) };
}

/**
 * Our name at WalletConnect's relay, or null: then the page offers no wallet app on a phone. It is no secret, every page that
 * uses it shows it. A copy of this project takes its own, free, from dashboard.reown.com: web/walletconnect.json or the environment.
 */
export async function readWalletConnect(env = process.env) {
  const { ORBIT_WALLETCONNECT_ID: id } = { ...JSON.parse(await readFile(join(here, "walletconnect.json"), "utf8")), ...env };
  if (!id) return null;
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("ORBIT_WALLETCONNECT_ID is not a project ID of dashboard.reown.com");
  return id;
}

export async function buildWeb({ scripted = false, outdir = join(here, scripted ? "dist-scripted" : "dist"), evidenceRoot = undefined, push = undefined } = {}) {
  // Tests pass `push` themselves; the scripted page never picks one up from the environment.
  const alerts = push !== undefined ? push : scripted ? null : await readPush({ ...JSON.parse(await readFile(join(here, "push.json"), "utf8")), ...process.env });
  await rm(outdir, { recursive: true, force: true });
  await mkdir(join(outdir, "fonts"), { recursive: true });
  const evidence = await readEvidence(evidenceRoot);
  const result = await build({
    absWorkingDir: here,
    // The page "Check it yourself" and the way to a wallet app on a phone are files of their own, loaded when somebody opens them.
    entryPoints: { app: "src/main.tsx", proof: "src/proof-main.tsx", phone: "src/phone-main.ts" },
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    platform: "browser",
    jsx: "automatic",
    jsxImportSource: "preact",
    define: { "process.env.NODE_ENV": '"production"', global: "globalThis", __EVIDENCE__: JSON.stringify(evidence), __PUSH__: JSON.stringify(alerts), __WALLETCONNECT__: JSON.stringify(await readWalletConnect()) },
    outdir,
    metafile: true,
    legalComments: "none",
    logLevel: "warning",
    external: ["/fonts/*"],
    plugins: scripted
      ? [{ name: "scripted-engine", setup: (b) => b.onResolve({ filter: /^\.\/(engine|records)$/ }, ({ path, importer }) => (importer.startsWith(join(here, "src")) ? { path: join(here, "test", path === "./engine" ? "scripted-entry.ts" : "scripted-records.ts") } : undefined)) }]
      : [],
  });
  await cp(join(here, "public"), outdir, { recursive: true });
  const fonts = [
    ["@fontsource-variable/archivo", "archivo-latin-wdth-normal.woff2", "archivo.woff2"],
    ["@fontsource/courier-prime", "courier-prime-latin-400-normal.woff2", "courier.woff2"],
    ["@fontsource/courier-prime", "courier-prime-latin-700-normal.woff2", "courier-bold.woff2"],
  ];
  for (const [name, file, as] of fonts) {
    await cp(join(dirname(require_.resolve(`${name}/package.json`)), "files", file), join(outdir, "fonts", as));
  }
  await writeFile(join(outdir, "records.json"), JSON.stringify(await readRecords(evidenceRoot)));
  const packed = async (name) => gzipSync(await readFile(join(outdir, name))).length;
  const gzip = await packed("app.js");
  await writeFile(join(here, scripted ? ".meta-scripted.json" : ".meta.json"), JSON.stringify(result.metafile));
  return { outdir, gzip, proof: await packed("proof.js"), phone: await packed("phone.js"), metafile: result.metafile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { gzip, outdir } = await buildWeb({ scripted: process.argv.includes("--scripted") });
  console.log(`built ${outdir}: ${(gzip / 1024).toFixed(1)} KB JS gzipped`);
}
