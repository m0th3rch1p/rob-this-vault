/**
 * The vault inside your own wallet, without the game: every call a wallet needs, run on testnet in about a minute.
 * Swap `owner` for the key your app already has. In a browser that is a passkey: `browserPasskeys(randomBytes).signer(key)`.
 *
 *   npx tsx scripts/your-wallet.ts
 */
import {
  LEDGERS_PER_DAY, TESTNET, TestnetChain, backupKey, callWithRule, constructorArgs, contractIdFor, encodePanicCode, feeKeyFromSeed, freezeWithCode,
  p256RandomScalar, panicSigner, randomBytes, ruleOf, softwareSigner, tokenCalls, vaultCalls, watchVault, type Outcome, type VaultKey,
} from "../sdk/src/index";

const net = TESTNET;
const dollars = (n: number) => BigInt(n) * 10_000_000n;
const show = (what: string, out: Outcome) => console.log(what, "->", out.status, out.status === "problem" ? out.detail : out.proof.kind === "ledger" ? out.proof.url : "");

// Your network connection, and an account that pays the fees when no sponsor does. It has no power over the vault.
const payer = await feeKeyFromSeed(randomBytes(32));
let channelsKey: string | null = null;
const chain = new TestnetChain({
  net, fetch: (url, init) => fetch(url, init), feeKey: async () => payer,
  channelsKeys: { get: async () => channelsKey, set: async (key) => { channelsKey = key; } },
});
await chain.ensureAccount(payer);

// 1. The keys. Only the owner's stays on the phone. The others go on paper or to people, each made where it will be kept.
const owner = softwareSigner(p256RandomScalar(randomBytes));
const paper = randomBytes(16);
const code = encodePanicCode(paper);
const backup = (publicKey: Uint8Array): VaultKey => ({ kind: "p256", publicKey });

// 2. The vault: $15 a day at once, everything else waits a day, a recovery waits two.
const salt = randomBytes(32);
const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
await chain.deploy(payer, salt, constructorArgs({
  owner: { kind: owner.kind, publicKey: owner.publicKey }, verifiers,
  oracle: { oracle: net.oracle.contract, asset: net.oracle.asset, decimals: net.oracle.decimals },
  policy: { token: net.dollar.contract, instantDailyCap: dollars(15), transferDelayLedgers: LEDGERS_PER_DAY, recoveryDelayLedgers: 2 * LEDGERS_PER_DAY },
  protection: {
    recoveryKey: backup(backupKey(randomBytes(32))),
    guardians: [1, 2, 3].map(() => backup(backupKey(randomBytes(32)))),
    freezeKeys: [backup(panicSigner(paper).publicKey)],
  },
}));
const vault = contractIdFor(net.passphrase, payer.address, salt);
console.log("vault", `${net.explorer}/contract/${vault}`);
await chain.outfit(payer, [{ key: payer, dollars: dollars(50) }]);
await chain.sendDollars(payer, vault, dollars(50));

// 3. Pay. A small amount goes at once; a larger one is queued, for anyone to see.
const sign = (call: Parameters<typeof callWithRule>[1]["call"]) => callWithRule(chain, { vault, call, signers: [owner], verifiers }, (rules) => ruleOf(rules, "Owner"));
show("pay $10", await sign(tokenCalls(net.dollar.contract).transfer(vault, payer.address, dollars(10))));
show("pay $40 at once", await sign(tokenCalls(net.dollar.contract).transfer(vault, payer.address, dollars(40))));
show("queue $40", await sign(vaultCalls(vault).queueTransfer(net.dollar.contract, payer.address, dollars(40))));

// 4. On somebody else's phone: no key, only the address. Then the code from the paper.
const seen = () => new Promise<string>((done) => {
  const stop = watchVault(vault, (u) => {
    if (u.status !== "ok") return;
    stop();
    done(`${u.view.queue.length} waiting, frozen: ${u.view.freeze}, $${u.view.balanceCents / 100} inside`);
  });
});
console.log("the watcher sees:", await seen());
show("freeze with the paper code", await freezeWithCode(vault, code));
console.log("the watcher sees:", await seen());
process.exit(0);
