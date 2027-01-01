#!/usr/bin/env node
/**
 *   npx rob-this-vault                     two payments, one of them calls for help; then rob our vault on Stellar's main network, and a wallet on testnet, before the latch and after
 *   npx rob-this-vault check <address>     how much could a thief take from this wallet? Mainnet or testnet, public data only
 *   npx rob-this-vault watch               guard a vault from this computer, or hear when another wallet calls for help: it asks for the link
 */
import { createInterface } from "node:readline/promises";
import type { Outcome } from "./engine-types";
import { amount, checkWallet, explain, looksSecret, money } from "./exposure";
import { listenForCalls } from "./calls";
import { readKey } from "./hidden-alarm";
import { keepListening, keepWatch, readLink } from "./keep-watch";
import { createLatchDemo, type LatchAction } from "./latch-demo";
import { OPEN_VAULT, PHONE_WORDS, WHY_NOT, tryToRob, type RobId } from "./open-vault";
import { placeText } from "./place";
import { TWO_PAYMENTS, readPair } from "./two-payments";
import { freezeAsHelper, isOurs, watchVault } from "./watch";

const bold = (text: string) => (process.stdout.isTTY ? `\x1b[1m${text}\x1b[0m` : text);
const say = (text = "") => console.log(text);

const HELP = `How much could a thief with your unlocked phone take from your Stellar wallet?

  npx rob-this-vault check <address>   read a wallet's rules from the public ledger (G… or C…, mainnet or testnet)
  npx rob-this-vault                   see two payments on the main network, one of which calls for help; rob our vault there
                                       with its stolen phone; then rob a wallet on testnet, without and with a latch (100 seconds)
  npx rob-this-vault watch             guard somebody's vault from this computer, or hear when another wallet calls for help;
                                       it asks for what they gave you

It never asks for a secret key. Unaudited: do not trust the vault or the latch with real money.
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
  const { title, text, fix } = explain(found);
  say(`A thief who can sign with this wallet's key could take:\n\n  ${bold(title)}\n\n${text}`);
  for (const h of found.holdings.slice(0, 5)) say(`  ${amount(h)}`);
  if (found.holdings.length > 5) say(`  and ${found.holdings.length - 5} more`);
  say(`\nRead from Stellar ${found.network}: ${found.explorerUrl}`);
  if (fix) say(`${fix} See it on testnet: npx rob-this-vault`);
  return 0;
}

const line = (word: "done" | "REFUSED" | "problem", what: string, why: string) => say(`${word.padEnd(7)}  ${bold(what)}\n         ${why}`);
const short = (address: string) => `${address.slice(0, 6)}…`;

/** What a stranger sees in two payments, and what the helper sees. true: it is as we say, or the network did not answer. */
async function lookAtTwo(): Promise<boolean> {
  const { amount: sum, wallet, robber } = TWO_PAYMENTS;
  say(`Two payments on Stellar's main network. Each sends ${sum}, which is play money, from ${short(wallet)} to ${short(robber)}. One of them calls for help.\n`);
  try {
    const { same, payments } = await readPair((url, init) => fetch(url, init));
    for (const [i, { url, number }] of payments.entries()) say(`  ${i + 1}  number ${String(number).padStart(20)}   ${url}`);
    say("\nEvery payment of a smart wallet carries such a number, and wallets pick it at random. After the alarm PIN it is worked out instead,\nand nobody can see that. Only whoever has the wallet's alarm key can. For these two we publish it:\n");
    for (const [i, { alarm, place }] of payments.entries()) say(`  ${i + 1}  ${alarm ? bold(`Help!${place ? ` I am at ${placeText(place)}` : ""}`) : "an ordinary payment"}`);
    say();
    return same && !payments[0]!.alarm && payments[1]!.alarm;
  } catch {
    say("The main network did not answer.\n");
    return true;
  }
}

const TRIES: Record<RobId, string> = {
  send: "You send 0.01 to yourself", all: "You ask for all of it, for later", thaw: "You lift the freeze", helpers: "You put your friends in charge",
};

/** Nothing is sent: the network says what it would do. true: the money is still there. */
async function robOurs(): Promise<boolean> {
  say(`An alarm does not hold the money. A vault does. This one is on the main network too. Its phone is stolen, and it is frozen.
We left it like that, for everybody. You have the phone too: its key is the SHA-256 of "${PHONE_WORDS}".
https://stellar.expert/explorer/public/contract/${OPEN_VAULT.address}
You sign, and the network says what it would do. Nothing is sent.\n`);
  let ways = 0;
  try {
    const { left } = await tryToRob((url, init) => fetch(url, init), ({ id, refused }) => {
      if (!refused) ways += 1;
      line(refused ? "REFUSED" : "done", TRIES[id], refused ? `the main network says: ${WHY_NOT[refused.code] ?? refused.name} (#${refused.code})` : "the main network would let this happen");
    });
    say(`         ${Number(left) / 1e7} KALE are still in it. That is play money, a coin worth next to nothing. The lock is the real one.\n`);
  } catch {
    say("The main network did not answer.\n");
  }
  if (ways) say("You found a way in. Please tell us: https://github.com/m0th3rch1p/rob-this-vault/issues\n");
  return ways === 0;
}

const STORY: Array<[LatchAction, string, "accepted" | "refused"]> = [
  ["take-some", "The thief sends $30", "accepted"],
  ["attach", "The owner puts the latch on, with one signature", "accepted"],
  ["take-rest", "The thief sends the other $70", "refused"],
  ["take-off", "The thief takes the latch off", "refused"],
  ["add-key", "The thief adds a key", "refused"],
  ["lunch", "$10 for lunch", "accepted"],
  ["freeze", "The owner types the paper code on another phone, and that freezes the wallet", "accepted"],
  ["lunch", "The thief sends $10", "refused"],
];

const proofOf = (out: Outcome) => (out.status === "problem" ? out.detail : out.proof.kind === "ledger" ? out.proof.url : "refused in simulation, so there is no transaction to link");

async function rob(): Promise<number> {
  say("Three robberies, in about a minute and a half. All of it is play money or test money.\n");
  const told = await lookAtTwo();
  const held = await robOurs();
  const memory = new Map<string, string>();
  const wallet = createLatchDemo({ storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) } });
  say("Now a wallet as most people have it. Making one on Stellar testnet, with $100 in test dollars and one key.\nIt runs the exact program of real wallets on the main network.");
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
    line(out.status === "accepted" ? "done" : out.status === "refused" ? "REFUSED" : "problem", what, proofOf(out));
    const { view } = wallet.getState();
    if (action === "take-some" || action === "attach" || action === "freeze") say(`         ${money(view!.balanceCents)} in it. The key could send ${money(view!.atOnceCents)} at once.`);
  }
  const { view } = wallet.getState();
  say(odd ? `\n${odd} of ${STORY.length} steps did not end as expected.` : `\nThe thief had the same key all the time. Without the latch it could send everything. With it, ${money(view!.balanceCents)} is still there, and the key can send nothing.\nHow much could a thief take from your wallet? npx rob-this-vault check <address>`);
  return odd || !told || !held ? 1 : 0;
}

/** With the time, and what is urgent with a sound. */
const withTime = (line: string, loud?: boolean) => say(`${loud && process.stdout.isTTY ? "\x07" : ""}${new Date().toTimeString().slice(0, 5)}  ${loud ? bold(line) : line}`);

async function ask(question: string): Promise<string> {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question(question);
  input.close();
  return answer;
}

/** A helper's link holds a key. On the command line it would stay in the shell's history, so it is asked for. */
async function guard(given?: string): Promise<number> {
  const link = readLink(given || await ask("The watch link, or the address of a vault or a wallet: "));
  if (!link) {
    say("That is not a watch link. One ends with #watch/ and an address that starts with C or G, and a helper's link has a key after it.\nThe address and the alarm key beside it will do as well.");
    return 2;
  }
  const { address } = link;
  let { key } = link;
  if (given && key) say("Your shell may keep that key in its history: delete it there. Without a link, this command asks for it.");
  const ours = address.startsWith("C") && await isOurs(address).catch(() => null);
  if (ours === null) {
    say("The network did not answer. Try again in a moment.");
    return 1;
  }
  if (!ours) {
    if (!key) say("That is no vault of ours. If it is a wallet that can call for help, it has an alarm key.");
    key ??= readKey(await ask("The alarm key that their wallet showed: "));
    if (!key) {
      say("That is not an alarm key. It has 64 characters, or 43. Without it nobody can see a call for help.");
      return 2;
    }
    const alarmKey = key;
    say(`Watching ${address}. It is no vault of ours, so this computer can hear a call for help, but not stop a payment. Leave it running. Ctrl+C stops it.\n`);
    await keepListening((onUpdate) => listenForCalls(address, alarmKey, onUpdate), withTime, () => Date.now());
    return 2;
  }
  say(`Watching ${address} on Stellar testnet. ${key ? "A hidden alarm shows here, and this computer freezes the vault in time." : "Only a helper's link shows hidden alarms, and can freeze the vault."} Leave it running. Ctrl+C stops it.\n`);
  await keepWatch({
    watch: (onUpdate) => watchVault(address, onUpdate, { alarmSeed: key }),
    freeze: () => freezeAsHelper(address, key!),
    say: withTime,
  }, !!key);
  return 2;
}

// An older Node has no `crypto` of its own, and would end in a stack trace.
if (Number(process.versions.node.split(".")[0]) < 20) {
  say(`This needs Node 20.19 or newer. Here is ${process.version}.`);
  process.exit(2);
}
/** 0: that is what was asked for. 2: nobody knows this command. */
function help(asked: string): number {
  say(HELP);
  return ["help", "--help", "-h"].includes(asked) ? 0 : 2;
}
const [command, address, ...rest] = process.argv.slice(2);
process.exitCode = command === undefined ? await rob()
  : command === "check" && address ? await check([address, ...rest].join(" "))
    : command === "watch" ? await guard(address)
      : help(command);
// The network client keeps connections open.
process.exit();
