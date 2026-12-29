#!/usr/bin/env node
/**
 *   npx rob-this-vault                     rob a wallet on Stellar testnet, twice: before the latch and after
 *   npx rob-this-vault check <address>     how much could a thief take from this wallet? Mainnet or testnet, public data only
 */
import type { Outcome } from "./engine-types";
import { amount, checkWallet, explain, looksSecret } from "./exposure";
import { createLatchDemo, type LatchAction } from "./latch-demo";

const bold = (text: string) => (process.stdout.isTTY ? `\x1b[1m${text}\x1b[0m` : text);
const say = (text = "") => console.log(text);
const money = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;

const HELP = `How much could a thief with your unlocked phone take from your Stellar wallet?

  npx rob-this-vault check <address>   read a wallet's rules from the public ledger (G… or C…, mainnet or testnet)
  npx rob-this-vault                   rob a wallet on testnet, then put a latch on it and try again (about 90 seconds)

It never asks for a secret key. Unaudited; the latch runs on testnet only.
https://github.com/m0th3rch1p/rob-this-vault`;

async function check(address: string): Promise<number> {
  if (looksSecret(address)) {
    say("That looks like a secret key or a recovery phrase. It was sent nowhere, but your shell may keep it in its history: delete it there.");
    say("This command needs only your public address, which starts with G or C.");
    return 2;
  }
  const found = await checkWallet(address);
  if (!("verdict" in found)) {
    say("detail" in found ? found.detail : "The ledger could not be read. Try again.");
    return 2;
  }
  const { title, text } = explain(found);
  say(`A thief who can sign with this wallet's key could take:\n\n  ${bold(title)}\n\n${text}`);
  for (const h of found.holdings.slice(0, 5)) say(`  ${amount(h)}`);
  if (found.holdings.length > 5) say(`  and ${found.holdings.length - 5} more`);
  say(`\nRead from Stellar ${found.network}: ${found.explorerUrl}`);
  return 0;
}

const STORY: Array<[LatchAction, string, "accepted" | "refused"]> = [
  ["take-some", "The thief sends $30", "accepted"],
  ["attach", "The owner puts the latch on, with one signature", "accepted"],
  ["take-rest", "The thief sends the other $70", "refused"],
  ["take-off", "The thief takes the latch off", "refused"],
  ["add-key", "The thief adds a key", "refused"],
  ["lunch", "$10 for lunch", "accepted"],
  ["freeze", "The owner types the paper code on another phone", "accepted"],
  ["lunch", "The thief sends $10", "refused"],
];

const proofOf = (out: Outcome) => (out.status === "problem" ? out.detail : out.proof.kind === "ledger" ? out.proof.url : "refused in simulation, so there is no transaction to link");

async function rob(): Promise<number> {
  const memory = new Map<string, string>();
  const wallet = createLatchDemo({ storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) } });
  say("Making a wallet on Stellar testnet with $100 in test dollars. It has one key, and it runs the exact program of real wallets on mainnet.");
  const failure = await wallet.create();
  if (failure) {
    say(`It did not work: ${proofOf(failure)}`);
    return 1;
  }
  say(`https://stellar.expert/explorer/testnet/contract/${wallet.getState().view!.address}\n`);
  let odd = 0;
  for (const [action, what, expected] of STORY) {
    const out = await wallet.attempt(action);
    if (out.status !== expected) odd += 1;
    say(`${out.status === "accepted" ? "done   " : out.status === "refused" ? "REFUSED" : "problem"}  ${bold(what)}\n         ${proofOf(out)}`);
    const { view } = wallet.getState();
    if (action === "take-some" || action === "attach" || action === "freeze") say(`         ${money(view!.balanceCents)} in it. The key could send ${money(view!.atOnceCents)} at once.`);
  }
  say(odd ? `\n${odd} of ${STORY.length} steps did not end as expected.` : "\nThe same wallet, the same key. Check your own: npx rob-this-vault check <address>");
  return odd ? 1 : 0;
}

const [command, address, ...rest] = process.argv.slice(2);
process.exitCode = command === undefined ? await rob()
  : command === "check" && address ? await check([address, ...rest].join(" "))
    : (say(HELP), command === "help" || command === "--help" || command === "-h" ? 0 : 2);
// The network client keeps connections open.
process.exit();
