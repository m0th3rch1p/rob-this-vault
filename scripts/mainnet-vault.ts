/**
 * Robbed on Stellar's main network, twice, and nothing lost but the day's limit.
 *
 * First a vault of ours: the robber has the phone and its key, and makes the owner pay. One payment is made with the alarm
 * PIN. The sister's phone finds it on the public ledger, and a freeze that was signed beforehand stops everything. Two
 * guardians move the vault to a new phone. A second vault is frozen and stays like that, for everybody to rob: see
 * ../sdk/src/open-vault.ts. Then a wallet that runs the program of Stellar's Smart Account Kit, as it is: its owner puts
 * the latch on it with one signature, and it is robbed too.
 *
 * It costs nothing, and the money is worth next to nothing: see mainnet-tools.ts. The programs are the same bytes as on
 * testnet. The phone's two keys are no secret. Each is the hash of a sentence, so everybody has them.
 *
 *   npx tsx scripts/mainnet-vault.ts --rehearse   the same on testnet with new wallets, about six minutes
 *   npx tsx scripts/mainnet-vault.ts --dry        sends nothing, only asks what the next step would cost the service
 *   npx tsx scripts/mainnet-vault.ts              goes on where it stopped
 *   npx tsx scripts/mainnet-vault.ts --publish    also writes mainnet-robbery.json, which ./demo.sh verify checks. After a
 *                                                 rehearsal: .cache/rehearsal-robbery.json, for ROBBERY=… ./demo.sh verify
 *
 * The notes, with private keys, are in .cache/mainnet.json, together with those of mainnet.ts.
 */
import { writeFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { softwareSigner } from "../sdk/src/auth";
import { backupKey, backupSigner } from "../sdk/src/backup";
import { fromBase64, fromHex, toBase64, toHex, utf8 } from "../sdk/src/bytes";
import { constructorArgs, recoveryChallenge, tokenCalls, vaultCalls, type Rule, type VaultKey } from "../sdk/src/contract";
import type { Outcome } from "../sdk/src/engine-types";
import { codeLedgerKey } from "../sdk/src/footprint";
import { sendFreeze, signFreeze } from "../sdk/src/freeze";
import { alarmNumber, alarmSight, carriesAlarm, placeIn, type ToSign } from "../sdk/src/hidden-alarm";
import { latchCodeSigner, latchOn, type LatchSettings } from "../sdk/src/latch";
import { MAINNET_READ, TESTNET, TESTNET_NATIVE_CONTRACT } from "../sdk/src/network";
import { walletCall } from "../sdk/src/oz-account";
import { ALARM_WORDS, OPEN_VAULT, PHONE_WORDS, tryToRob } from "../sdk/src/open-vault";
import { encodePanicCode, panicSigner } from "../sdk/src/panic";
import { placeText } from "../sdk/src/place";
import { getJson, Rpc } from "../sdk/src/rpc";
import { callWithRule, ruleOf } from "../sdk/src/rules";
import { TestnetChain } from "../sdk/src/chain";
import { feeKeyFromSeed, hostUploadWasm } from "../sdk/src/tx";
import { decodeAuthEntry, encodeAuthEntry, type InvokeContract } from "../sdk/src/xdr";
import { DRY, KALE, MAINNET, PASSKEYS, PLACE, PLACE_NAME, PROGRAM, TEST_PASSKEYS, earn, kale, newKey, newSecret, passkey, patiently, workbench } from "./mainnet-tools";

/** Our programs, by the hash they have on testnet too: the vault, what checks its keys and its passkeys, and the latch. */
const VAULT = TESTNET.contracts.vaultWasmHash;
const SOFTWARE_VERIFIER = "76dc90cda7b24de8060115c168efdcc3a9eb8e1ce552e8661e9d1b81ac943bf1";
const PHONE_VERIFIER = "12b2f31cee89aa9f29c31a51e70837ba45159e8ffa6552ddff304c5a9f85aa70";
const LATCH = TESTNET.contracts.latchWasmHash;
/** What the stolen phone holds: the key that pays, and the key that calls for help. */
const PHONE = sha256(utf8(PHONE_WORDS));
const ALARM = sha256(utf8(ALARM_WORDS));

/** KALE; in a rehearsal, XLM of testnet. */
const coins = (n: number): bigint => BigInt(Math.round(n * 10_000_000));
/** A day, for payments. The two that somebody has to wait for here take a minute: a real vault would have two days. */
const DAY = 17_280;
const MINUTE = 12;
/** What is in the two vaults at the end: all but what the robber got and the new phone paid, and all. */
const LEFT = { vault: coins(0.085), open: coins(0.05) };

const rehearsal = process.argv.includes("--rehearse");
const token = rehearsal ? TESTNET_NATIVE_CONTRACT : KALE;
const bench = await workbench(rehearsal ? TESTNET : MAINNET, rehearsal ? "rehearsal" : "mainnet", rehearsal ? TEST_PASSKEYS : PASSKEYS, () => ({
  robbery: {
    salts: { keys: newSecret(), passkeys: newSecret(), vault: newSecret(), open: newSecret(), latch: newSecret(), sister: newSecret(), brother: newSecret() },
    newPhone: newKey(), recovery: newSecret(), guardians: [newSecret(), newSecret(), newSecret()], card: newSecret(16), freeze: null as string | null,
    paper: newSecret(16), otherPaper: newSecret(16), sister: newKey(), brother: newKey(), newKey: newKey(),
  },
}));
const { saved, keep, chain, question, deps, rpc, done, act, refused, put, create, owner, robber, signed, balance } = bench;
const { robbery } = saved;
const { salts } = robbery;
salts.open ??= newSecret();
keep();

/** The program with this hash, as testnet has it. */
async function program(hash: string): Promise<Uint8Array> {
  const { entries } = await patiently(() => new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init)).call<{ entries: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [toBase64(codeLedgerKey(fromHex(hash)))] }));
  const entry = Buffer.from(entries[0]!.xdr, "base64");
  // It is the last thing in the entry, after its length.
  const start = entry.indexOf(Buffer.from([0, 0x61, 0x73, 0x6d]));
  const wasm = new Uint8Array(entry.subarray(start, start + entry.readUInt32BE(start - 4)));
  if (toHex(sha256(wasm)) !== hash) throw new Error(`testnet sent something else for ${hash}`);
  return wasm;
}
async function upload(step: string, hash: string): Promise<void> {
  if (done(step)) return;
  if (await rpc.alive(codeLedgerKey(fromHex(hash)))) return console.log(`${step}: there already`);
  await put(step, hostUploadWasm(await program(hash)));
}
const until = async (ledger: number) => { while (await chain.latestLedger() <= ledger) await deps.sleep(3_000); };
const check = (what: string, ok: boolean): void => {
  if (!ok) throw new Error(`Not so: ${what}`);
  console.log(`  ${what}`);
};
const last4 = (tx: string) => tx.slice(0, 8);

// ---- what we put on the network ---------------------------------------------

await upload("The program of the vault", VAULT);
await upload("The program that checks its keys", SOFTWARE_VERIFIER);
await upload("The program that checks its passkeys", PHONE_VERIFIER);
// The owner's wallet creates them, with its passkey. So anybody can see on the ledger whose they are.
const verifiers = {
  p256: await create("The contract that checks keys", owner, salts.keys, SOFTWARE_VERIFIER, []),
  webauthn: await create("The contract that checks passkeys", owner, salts.passkeys, PHONE_VERIFIER, []),
};
const net = { ...bench.net, contracts: { ...bench.net.contracts, p256Verifier: verifiers.p256, webauthnVerifier: verifiers.webauthn } };

const phone = softwareSigner(PHONE);
/** A vault knows a passkey by its key alone. The kit adds the name that the phone gave it. */
const newPhone = { ...passkey(robbery.newPhone), publicKey: passkey(robbery.newPhone).publicKey.slice(0, 65) };
const recovery = backupSigner(fromHex(robbery.recovery));
const guardians = robbery.guardians.map((seed) => backupSigner(fromHex(seed)));
const keyOf = (publicKey: Uint8Array): VaultKey => ({ kind: "p256", publicKey });
const alarmKey = keyOf(backupKey(ALARM));
const policy = { token, instantDailyCap: coins(0.015), transferDelayLedgers: DAY, recoveryDelayLedgers: MINUTE };
const plan = constructorArgs({
  owner: keyOf(phone.publicKey), verifiers, policy,
  oracle: { oracle: net.oracle.contract, asset: net.oracle.asset, decimals: net.oracle.decimals },
  protection: { recoveryKey: keyOf(recovery.publicKey), guardians: guardians.map((g) => keyOf(g.publicKey)), freezeKeys: [keyOf(panicSigner(fromHex(robbery.card)).publicKey), alarmKey] },
});
const vault = await create("The vault", owner, salts.vault, VAULT, plan);
if (DRY) process.exit();
console.log(`Vault: ${vault}\nWallet: ${owner.wallet.address}\nRobber: ${robber.wallet.address}`);

const calls = vaultCalls(vault);
const pay = (amount: bigint, to = robber.wallet.address): InvokeContract => tokenCalls(token).transfer(vault, to, amount);
const byVault = (on: TestnetChain, call: InvokeContract, signers = [phone], pick: ((rules: Rule[]) => Rule) | null = (rules) => ruleOf(rules, "Owner"), nonce?: (it: ToSign) => bigint): Promise<Outcome> =>
  callWithRule(on, { vault, call, signers, verifiers, ...(nonce ? { nonce } : {}) }, pick);

// ---- the vault is robbed ----------------------------------------------------

if (!done("0.1 KALE goes into the vault")) {
  const [config, code] = await Promise.all([chain.readConfig(vault), chain.codeHash(vault)]);
  check("the vault runs the published program, belongs to the phone, and has the limit and the waits that were asked for",
    code === VAULT && toHex(config.owner.publicKey) === toHex(phone.publicKey) && config.freezeKeys.length === 2 && config.guardians.length === 3 && config.freezeKind === "none"
    && config.policy.token === token && config.policy.instantDailyCap === policy.instantDailyCap && config.policy.transferDelayLedgers === DAY && config.policy.recoveryDelayLedgers === MINUTE);
  if (rehearsal) {
    const bank = await feeKeyFromSeed(fromHex(newSecret()));
    await getJson((url, init) => fetch(url, init), `${TESTNET.friendbotUrl}?addr=${bank.address}`, 45_000);
    await new TestnetChain({ net: TESTNET, fetch: (url, init) => fetch(url, init), feeKey: async () => bank }).callAs(bank, tokenCalls(token).transfer(bank.address, owner.wallet.address, coins(0.3)));
  } else await earn(bench, coins(0.2));
}
await act("0.1 KALE goes into the vault", () => chain.call(signed(tokenCalls(token).transfer(owner.wallet.address, vault, coins(0.1)))));
if (!robbery.freeze) {
  // What the sister's phone or the alert service is given: one freeze, and no key.
  robbery.freeze = toBase64(encodeAuthEntry((await signFreeze(chain, net, vault, ALARM))!));
  keep();
}

await act("The robber makes the owner pay 0.01: it goes at once", () => byVault(chain, pay(coins(0.01))));
await refused("The other 0.09 at once", [134], () => byVault(question, pay(coins(0.09))));
await refused("Somebody else may take it later", [135], async () => byVault(question, tokenCalls(token).approve(vault, robber.wallet.address, coins(0.09), await chain.latestLedger() + DAY)));
const demand = calls.queueTransfer(token, robber.wallet.address, coins(0.04));
await act("0.04 with the everyday PIN: it waits for a day", () => byVault(chain, demand));
await act("0.04 with the alarm PIN: it waits for a day", () => byVault(chain, demand, undefined, undefined, (it) => alarmNumber(ALARM, net.passphrase, it, PLACE)));

if (!done("The freeze, signed beforehand, is sent")) {
  const { transfers } = await chain.readQueue(vault);
  check("two payments of 0.04 wait in the vault", transfers.length === 2);
  await refused("The robber takes the first 0.04 now", [114], () => byVault(question, calls.executeTransfer(transfers[0]!.id), [], null));
  // On the sister's phone: only the public ledger and the shared key.
  const { ledger } = await rpc.getTransaction(done("The robber makes the owner pay 0.01: it goes at once")!);
  const seen = await chain.signedSince(vault, ledger!, await chain.latestLedger());
  const help = seen.payments.filter(({ entry }) => carriesAlarm(alarmSight(ALARM), net.passphrase, entry));
  const place = help[0] && placeIn(ALARM, net.passphrase, help[0].entry);
  check(`of ${seen.payments.length} payments, ${help.map((p) => last4(p.txHash)).join(", ")} calls for help from ${place ? placeText(place) : "somewhere"}`,
    help.length === 1 && help[0]!.txHash === done("0.04 with the alarm PIN: it waits for a day"));
}
await act("The freeze, signed beforehand, is sent", () => sendFreeze(chain, vault, decodeAuthEntry(fromBase64(robbery.freeze!))));
if (!done("Two of the three guardians move the vault to a new phone")) {
  const [queue, config] = await Promise.all([chain.readQueue(vault), chain.readConfig(vault)]);
  check("nothing waits any more, and the vault is frozen", queue.transfers.length === 0 && config.freezeKind === "panic");
  await refused("0.001 while the vault is frozen", [107], () => byVault(question, pay(coins(0.001))));
}

const newOwner: VaultKey = { kind: "webauthn", publicKey: newPhone.publicKey };
const proof = await newPhone.sign(recoveryChallenge(vault, newOwner));
await act("Two of the three guardians move the vault to a new phone", () => byVault(chain,
  calls.initiateRecovery({ type: "Guardians", i: 0, j: 1 }, newOwner, proof), guardians.slice(0, 2), (rules) => ruleOf(rules, "Guardians", [0, 1])));
if (!done("After the wait, anybody finishes that")) {
  await refused("The robber cancels that", [137], () => byVault(question, calls.vetoRecovery()));
  const pending = await chain.readPending(vault);
  if (await chain.latestLedger() < pending!.executableAtLedger - 1) await refused("It is finished before the wait is over", [114], () => byVault(question, calls.finalizeRecovery(), [], null));
  await until(pending!.executableAtLedger);
}
await act("After the wait, anybody finishes that", () => byVault(chain, calls.finalizeRecovery(), [], null));
await refused("The stolen phone asks for 0.001", [106, 3000, 3002, 3003, 3016], () => byVault(question, pay(coins(0.001))));
await act("The new phone pays 0.005", () => byVault(chain, pay(coins(0.005), owner.wallet.address), [newPhone]));
await act("The new phone and the recovery card throw out the alarm key of the stolen one", () => byVault(chain, calls.removeFreezeKey(alarmKey), [newPhone, recovery],
  (rules) => rules.find((r) => r.role === "Unfreeze" && toHex(r.args[0] as Uint8Array) === toHex(recovery.publicKey))!));
const inVault = await balance(token, vault);
check(`what the robber did not get is still there: ${kale(inVault)}`, inVault === LEFT.vault);

// ---- a vault that everybody may rob -----------------------------------------

// With the same keys. Its phone is still in the robber's hands, so it stays frozen.
const open = await create("A second vault, for everybody to rob", owner, salts.open!, VAULT, plan);
if (!done("0.05 KALE goes in there") && !rehearsal) await earn(bench, coins(0.12));
await act("0.05 KALE goes in there", () => chain.call(signed(tokenCalls(token).transfer(owner.wallet.address, open, LEFT.open))));
if (!done("Its freeze is sent, and it stays frozen")) {
  const freeze = (await signFreeze(chain, net, open, ALARM))!;
  await act("Its freeze is sent, and it stays frozen", () => sendFreeze(chain, open, freeze));
}
const { left } = await tryToRob((url, init) => fetch(url, init), ({ id, refused }) => check(`${id}: refused, #${refused?.code} ${refused?.name}`, refused !== null), { address: open, robber: robber.wallet.address, some: coins(0.01) }, net);
check(`the money is still there: ${kale(left)}`, left === LEFT.open);
if (!rehearsal && open !== OPEN_VAULT.address) throw new Error(`Put this address into sdk/src/open-vault.ts: ${open}`);

// ---- a wallet of another make is robbed -------------------------------------

await upload("The program of the latch", LATCH);
const latch = await create("The latch", owner, salts.latch, LATCH, []);
const sister = bench.person(robbery.sister, salts.sister);
const brother = bench.person(robbery.brother, salts.brother);
await bench.createWallet("The sister's wallet", sister, salts.sister);
await bench.createWallet("The brother's wallet", brother, salts.brother);
check(`the wallet runs the program of the Smart Account Kit, and the latch is ${latch}`, await chain.codeHash(owner.wallet.address) === PROGRAM && await chain.codeHash(latch) === LATCH);

const wallet = latchOn(chain, latch, owner.wallet);
const asked = latchOn(question, latch, owner.wallet);
const settings: LatchSettings = {
  token, daily: coins(0.015), delayLedgers: MINUTE, helpers: [sister.wallet.address, brother.wallet.address],
  codes: [latchCodeSigner(fromHex(robbery.paper)).publicKey, latchCodeSigner(fromHex(robbery.otherPaper)).publicKey],
};
await act("Without the latch, the wallet's key sends 0.03 at once", () => wallet.pay(owner.key, token, robber.wallet.address, coins(0.03)));
await act("The owner puts the latch on, with one signature", () => wallet.attach(owner.key, settings));
const MUST_WAIT = [7705];
await refused("The same key asks for 0.06", MUST_WAIT, () => asked.pay(owner.key, token, robber.wallet.address, coins(0.06)));
await refused("The robber takes the latch off", MUST_WAIT, () => asked.sign(owner.key, asked.calls.removePolicy(0, latch)));
await refused("The robber adds a key", MUST_WAIT, () => asked.sign(owner.key, asked.calls.addSigner(0, robber.key)));
await refused("The robber replaces the wallet's program", MUST_WAIT, () => asked.sign(owner.key, asked.calls.upgrade(fromHex(PROGRAM), owner.wallet.address)));
await act("0.01 goes at once: it is under the day's limit", () => wallet.pay(owner.key, token, robber.wallet.address, coins(0.01)));
await act("The robber announces 0.05: it waits", () => wallet.announce(owner.key, tokenCalls(token).transfer(owner.wallet.address, robber.wallet.address, coins(0.05))));
await act("Somebody types the code from the paper on another phone", () => wallet.freeze(encodePanicCode(fromHex(robbery.paper))));
const fresh = passkey(robbery.newKey);
const rescue = [wallet.calls.addSigner(0, fresh), wallet.calls.removeSigner(0, owner.key)] as const;
if (!done("The sister votes for a new key")) {
  const state = await wallet.state();
  check("nothing waits any more, and the wallet is frozen by the code", state?.frozenBy === 0 && state.waiting.length === 0);
  await refused("0.001 while the wallet is frozen", [7704], () => asked.pay(owner.key, token, robber.wallet.address, coins(0.001)));
}
const vote = (by: typeof sister) => () => chain.call(walletCall(net.passphrase, by.wallet, wallet.ballot(by.wallet.address, { rescue: [...rescue] }), [by.key]));
await act("The sister votes for a new key", vote(sister));
await act("The brother votes for the same", vote(brother));
if (!done("After the wait, anybody puts the new key in")) await until((await wallet.state())!.rescue!.readyAtLedger);
await act("After the wait, anybody puts the new key in", () => wallet.finish(rescue[0]));
await act("And takes the stolen one out", () => wallet.finish(rescue[1]));
await act("The new key pays 0.005", () => wallet.pay(fresh, token, sister.wallet.address, coins(0.005)));
await refused("The stolen key asks for 0.001", [3000, 3002, 3003, 3016, 7705], () => asked.pay(owner.key, token, robber.wallet.address, coins(0.001)));
console.log(`The wallet has ${kale(await balance(token, owner.wallet.address))}, the vault ${kale(await balance(token, vault))}, the robber ${kale(await balance(token, robber.wallet.address))}`);

if (process.argv.includes("--publish")) {
  // On testnet the programs were there already, so a rehearsal has no steps for them.
  const start = (...names: string[]) => saved.steps.findIndex((s) => names.includes(s.step));
  const [first, second] = [start("The program of the vault", "The contract that checks keys"), start("The program of the latch", "The latch")];
  const file = rehearsal ? ".cache/rehearsal-robbery.json" : "mainnet-robbery.json";
  /** With what the network charged for each. The free service paid it. */
  const withFees = (steps: typeof saved.steps) => Promise.all(steps.map(async (s) => {
    if (!s.tx) return s;
    const { status, body } = await patiently(() => getJson((url, init) => fetch(url, init), `${bench.net.horizonUrl}/transactions/${s.tx}`));
    if (status !== 200) throw new Error(`${s.step}: Horizon answers ${status}`);
    return { ...s, fee: Number((body as { fee_charged: string }).fee_charged) };
  }));
  /** What somebody on Stellar's own exchange pays for an XLM right now, in real dollars. */
  const { body: book } = await patiently(() => getJson((url, init) => fetch(url, init), `${MAINNET_READ.horizonUrl}/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=${MAINNET_READ.dollar.issuer}&limit=1`));
  const dollarsPerXlm = Number((book as { bids: Array<{ price: string }> }).bids[0]!.price);
  writeFileSync(new URL(`../${file}`, import.meta.url), `${JSON.stringify({
    note: "A robbery of our vault on Stellar's main network, and one of a wallet of another make with our latch on it. The money is KALE, a coin worth next to nothing. The stolen phone's two keys are no secret: each is the SHA-256 of the words here. The second vault still belongs to that phone, so everybody can try to rob it.",
    network: rehearsal ? "testnet" : "mainnet", date: new Date().toISOString().slice(0, 10), token, robber: robber.wallet.address,
    programs: { vault: VAULT, keys: SOFTWARE_VERIFIER, passkeys: PHONE_VERIFIER, latch: LATCH, wallet: PROGRAM }, contracts: { vault, open, keys: verifiers.p256, passkeys: verifiers.webauthn, latch, wallet: owner.wallet.address },
    phoneWords: PHONE_WORDS, alarmWords: ALARM_WORDS, left: { vault: String(LEFT.vault), open: String(LEFT.open) }, dollarsPerXlm, place: PLACE, placeName: PLACE_NAME,
    vault: { waits: DAY, steps: await withFees(saved.steps.slice(first, second)) }, latch: { waits: MINUTE, steps: await withFees(saved.steps.slice(second)) },
  }, null, 2)}\n`);
  console.log(`Written: ${file}`);
}
