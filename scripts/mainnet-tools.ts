/**
 * What the two scripts for Stellar's main network share: the network itself, two wallets with their keys, a way to earn a
 * little money, and notes, so that a script goes on where it stopped.
 *
 * It costs nothing. OpenZeppelin's free service pays the network fees, also for putting a program on the network, and the
 * wallet earns the money it pays with: KALE, a token that anybody can farm by looking for numbers
 * (https://github.com/kalepail/KALE-sc). It is worth next to nothing.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign as signWith } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, authPayloadScVal, signaturePayload, type VaultSigner } from "../sdk/src/auth";
import { concat, decodeStrKey, fromBase64, fromHex, toBase64, toHex, utf8 } from "../sdk/src/bytes";
import { TestnetChain } from "../sdk/src/chain";
import { decodeAmount } from "../sdk/src/contract";
import { ed25519PublicKey, ed25519Sign } from "../sdk/src/ed25519";
import type { Outcome } from "../sdk/src/engine-types";
import { ERROR_NAMES } from "../sdk/src/errors";
import { MAINNET_READ, TESTNET, type VaultNetwork } from "../sdk/src/network";
import { walletCall, type SmartWallet } from "../sdk/src/oz-account";
import type { Place } from "../sdk/src/place";
import { RpcFault, Unreachable, type FetchLike } from "../sdk/src/rpc";
import { ChannelsSponsor, type FeeSponsor, type SubmitInput, type SubmitResult } from "../sdk/src/sponsor";
import { AUTH_LIFETIME_LEDGERS, randomNonce, waitFor, type SignedCall } from "../sdk/src/submit";
import { contractIdFor, feeKeyFromSeed, hostCreateContract, unsignedEnvelope } from "../sdk/src/tx";
import { webAuthnSigData } from "../sdk/src/webauthn";
import { XdrReader, XdrWriter, encodeAuthEntry, readAddress, readScVal, sc, toNative, writeAddress, writeScVal, type InvokeContract, type Native, type ScVal } from "../sdk/src/xdr";

/** The account program of Smart Account Kit 0.11.1, and the kit's contracts that check passkeys, on mainnet and on testnet. */
export const PROGRAM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
export const PASSKEYS = "CB7HENHJ7NF34I5FFXQK7D5I3WWQRGB5O5XO77D3NXMT7LM7LOKRQ5YR";
export const TEST_PASSKEYS = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
/** The farm, and the token that it pays. */
const FARM = "CDL74RF5BLYR2YBLCCI7F5FB6TPSCLKEJUBSD2RSVWZ4YHF3VMFAIGWA";
export const KALE = "CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV";
const UNIT = 10_000_000n;
export const kale = (amount: bigint): string => `${(Number(amount) / Number(UNIT)).toFixed(4)} KALE`;
/** An example, a public park. */
export const PLACE: Place = { lat: -1.2892, lon: 36.8169, within: 20 };
export const PLACE_NAME = "Uhuru Park, Nairobi";

export const MAINNET = {
  ...TESTNET, passphrase: MAINNET_READ.passphrase, rpcUrl: MAINNET_READ.rpcUrls[0]!, spareRpcUrl: MAINNET_READ.rpcUrls[1]!, horizonUrl: MAINNET_READ.horizonUrl,
  explorer: MAINNET_READ.explorer, channels: { url: "https://channels.openzeppelin.com", keyUrl: "https://channels.openzeppelin.com/gen" },
  oracle: { ...TESTNET.oracle, contract: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN" },
} as VaultNetwork;

/** Something that happened, or something that the network said no to when it was asked: that leaves no transaction. */
export interface Step { step: string; tx?: string; refused?: number }
export interface Notes {
  sponsor: string | null;
  /** Private keys of the owner's and the robber's wallets, and the salts that give their addresses. */
  owner: string; ownerSalt: string; robber: string; robberSalt: string;
  /** The round of the farm whose harvest is still outside. */
  farmed: number | null;
  /** What was sent for a step, until the step is written down. */
  sent?: Step | null;
  steps: Step[];
}

export const newKey = (): string => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
export const newSecret = (bytes = 32): string => randomBytes(bytes).toString("hex");
export const DRY = process.argv.includes("--dry");

/** A passkey for the terminal: what the phone's chip and its fingerprint reader do. */
export function passkey(pkcs8: string): VaultSigner {
  const key = createPrivateKey({ key: Buffer.from(pkcs8, "base64"), type: "pkcs8", format: "der" });
  const { x, y } = createPublicKey(key).export({ format: "jwk" });
  const point = concat(Uint8Array.of(4), new Uint8Array(Buffer.from(x!, "base64url")), new Uint8Array(Buffer.from(y!, "base64url")));
  // The site, then "somebody was there and showed a finger", then a counter that passkeys leave at 0.
  const authenticatorData = concat(sha256(utf8("localhost")), Uint8Array.of(0x1d, 0, 0, 0, 0));
  return {
    kind: "webauthn", publicKey: concat(point, sha256(point).slice(0, 16)),
    sign: async (digest) => {
      const clientDataJSON = utf8(JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(digest).toString("base64url"), origin: "http://localhost", crossOrigin: false }));
      return webAuthnSigData({ authenticatorData, clientDataJSON, signature: signWith("sha256", concat(authenticatorData, sha256(clientDataJSON)), key) });
    },
  };
}

/** A question to a server, asked again for five minutes when the connection drops. Never for anything that is sent. */
export async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await ask();
    } catch (e) {
      if (!(e instanceof Unreachable) || e instanceof RpcFault || tries === 30) throw e;
      await new Promise((done) => setTimeout(done, 10_000));
    }
  }
}

/** Who creates a contract, by a signature for this payload. */
interface Creator { address: string; sign(payload: Uint8Array): Promise<ScVal> }
/** Somebody with a phone: a passkey, and a wallet that runs the kit's program. */
export interface Person extends Creator { key: VaultSigner; wallet: SmartWallet }

/** The kit creates wallets in the name of one account whose key everybody has. It has no power over what it creates. */
async function kitAccount(): Promise<Creator> {
  const seed = sha256(utf8("openzeppelin-smart-account-kit"));
  const { address } = await feeKeyFromSeed(seed);
  return { address, sign: async (payload) => sc.vec([sc.struct({ public_key: sc.bytes(await ed25519PublicKey(seed)), signature: sc.bytes(await ed25519Sign(payload, seed)) })]) };
}

/**
 * Everything a script needs on one network. `name`: of the notes, in .cache, which is not part of the repository. They
 * hold private keys. `more`: what else the script writes down.
 */
export async function workbench<T extends object>(net: VaultNetwork, name: string, passkeys: string, more: () => T) {
  const file = new URL(`../.cache/${name}.json`, import.meta.url);
  const before = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Partial<Notes & T> : {};
  const saved = {
    sponsor: null, owner: newKey(), ownerSalt: newSecret(), robber: newKey(), robberSalt: newSecret(), farmed: null, steps: [], ...more(), ...before,
  } as unknown as Notes & T;
  const keep = () => {
    mkdirSync(new URL(".", file), { recursive: true });
    writeFileSync(file, JSON.stringify(saved, null, 1), { mode: 0o600 });
  };
  keep();

  const fetchFn: FetchLike = async (url, init) => {
    const answer = await fetch(url, init);
    // What the service says when it does not send something. The SDK only needs to know that it did not.
    if (url === net.channels!.url) {
      const text = await answer.clone().text();
      if (!text.includes('"success":true')) console.log(`The sponsor answers ${answer.status}: ${text.slice(0, 700)}`);
    }
    return answer;
  };
  /** The step that is being made now. */
  let doing: string | null = null;
  const channels = new ChannelsSponsor(net.channels!, fetchFn, { get: async () => saved.sponsor, set: async (key) => { saved.sponsor = key; keep(); } }, 45_000);
  /** The service's answer got lost. Looks on the ledger for what it was given, until the signature in it has run out. */
  const lookFor = async (input: SubmitInput, from: number): Promise<SubmitResult> => {
    console.log("  (the sponsor's answer got lost, so this looks for it on the ledger)");
    const wanted = Buffer.from(input.auth[0] ?? input.host);
    for (let cursor = ""; ;) {
      const { transactions, latestLedger, ...page } = await rpc.call<{ transactions: Array<{ txHash: string; envelopeXdr: string }>; latestLedger: number; cursor?: string }>(
        "getTransactions", cursor ? { pagination: { cursor, limit: 200 } } : { startLedger: from, pagination: { limit: 200 } });
      const found = transactions.find((tx) => Buffer.from(tx.envelopeXdr, "base64").includes(wanted));
      if (found) return { status: "sent", hash: found.txHash };
      if (transactions.length < 200) {
        if (latestLedger > from + AUTH_LIFETIME_LEDGERS + 10) return { status: "unavailable", reason: "it never arrived" };
        await deps.sleep(5_000);
      }
      cursor = page.cursor || cursor;
    }
  };
  const service: FeeSponsor = {
    name: channels.name,
    submit: async (input) => {
      const from = await rpc.latestLedger();
      const answer = await channels.submit(input);
      const out = answer.status === "unknown" ? await lookFor(input, from) : answer;
      if (out.status === "sent" && doing) {
        saved.sent = { step: doing, tx: out.hash };
        keep();
      }
      return out;
    },
  };
  /** Nobody but the free service pays here. */
  const open = (sponsors: FeeSponsor[]): TestnetChain => {
    const chain = new TestnetChain({
      net, sponsors, fetch: fetchFn, poll: { attempts: 60, delayMs: 2_000 },
      // Only a name to ask in. Nothing is ever signed for it.
      feeKey: async () => ({ address: net.passphrase === MAINNET.passphrase ? MAINNET_READ.dollar.issuer : TESTNET.dollar.issuer, seed: new Uint8Array(32) }),
    });
    // The server is only asked: whatever is sent goes to the service.
    const { rpc } = chain.deps;
    const ask = rpc.call.bind(rpc);
    rpc.call = (method, params) => patiently(() => ask(method, params));
    return chain;
  };
  const chain = open([service]);
  const { deps } = chain;
  const { rpc } = deps;

  const done = (step: string): string | undefined => saved.steps.find((s) => s.step === step)?.tx;
  const write = (step: Step): void => {
    saved.steps.push(step);
    keep();
    console.log(`${step.step}: ${step.tx ? `${net.explorer}/tx/${step.tx}` : `refused, #${step.refused} ${ERROR_NAMES[step.refused!]}`}`);
  };
  const record = (step: string, tx: string): void => {
    saved.sent = doing = null;
    write({ step, tx });
  };
  /** Whether a step is done. Perhaps it was sent last time, and the script ended before it could write that down. */
  const settled = async (step: string): Promise<boolean> => {
    if (done(step)) return true;
    if (saved.sent?.step === step && (await waitFor(deps, saved.sent.tx!)).status === "SUCCESS") {
      record(step, saved.sent.tx!);
      return true;
    }
    saved.sent = null;
    doing = step;
    return false;
  };
  /**
   * Sends it, unless the notes say that it happened. The service is busy at times: the SDK says "no one could pay" only
   * once the signature is certain to be unused, so then it is signed anew and sent again.
   */
  const act = async (step: string, send: () => Promise<Outcome>): Promise<void> => {
    if (await settled(step)) return;
    for (let tries = 1; ; tries++) {
      const out = await send();
      if (out.status === "accepted" && out.proof.kind === "ledger") return record(step, out.proof.hash);
      if (tries === 5 || out.status !== "problem" || !out.detail.startsWith("No one could pay")) throw new Error(`${step}: ${JSON.stringify(out)}`);
      await deps.sleep(20_000);
    }
  };

  /** For `question`, where nothing can be sent. The network has to say no, and for one of these reasons. */
  const refused = async (step: string, reasons: number[], send: () => Promise<Outcome>): Promise<void> => {
    if (saved.steps.some((s) => s.step === step)) return;
    const out = await send();
    if (out.status !== "refused" || !reasons.includes(out.code)) throw new Error(`${step}: ${JSON.stringify(out)}`);
    write({ step, refused: out.code });
  };

  /** Puts a program or a contract on the network. */
  const put = async (step: string, host: Uint8Array, sign: () => Promise<Uint8Array[]> = async () => []): Promise<void> => {
    if (await settled(step)) return;
    for (let tries = 1; ; tries++) {
      const auth = await sign();
      const sim = await rpc.simulate(unsignedEnvelope({ source: (await deps.feeKey()).address, sequence: 0n, fee: 100, validUntil: 0, operation: { type: "invoke", host, auth } }));
      if (sim.error) throw new Error(`${step}: ${sim.error.slice(0, 600)}`);
      console.log(`${step}: the network asks ${(Number(sim.minResourceFee) / 1e7).toFixed(3)} XLM of the sponsor`);
      if (DRY) return;
      const out = await service.submit({ host, auth });
      if (out.status === "sent") {
        const { status } = await waitFor(deps, out.hash);
        if (status !== "SUCCESS") throw new Error(`${step}: ${status} ${out.hash}`);
        return record(step, out.hash);
      }
      if (tries === 5) throw new Error(`${step}: ${JSON.stringify(out)}`);
      await deps.sleep(20_000);
    }
  };
  /** Creates a contract. Its address comes from the salt and from `by`, who signs: "create it", the same description of it, and nothing below that. */
  const create = async (step: string, by: Creator, salt: string, wasmHash: string, args: ScVal[]): Promise<string> => {
    const address = contractIdFor(net.passphrase, by.address, fromHex(salt));
    if (await settled(step)) return address;
    if (await rpc.contractExists(address)) throw new Error(`${address} is there already, but not in the notes`);
    const host = hostCreateContract({ deployer: by.address, salt: fromHex(salt), wasmHash: fromHex(wasmHash), args });
    const invocation = concat(new XdrWriter().u32(2).bytes(), host.slice(4), new XdrWriter().u32(0).bytes());
    await put(step, host, async () => {
      const credentials = { version: 1 as const, address: by.address, nonce: randomNonce(deps.random), signatureExpirationLedger: await rpc.latestLedger() + AUTH_LIFETIME_LEDGERS, signature: sc.void() };
      return [encodeAuthEntry({ credentials: { ...credentials, signature: await by.sign(signaturePayload(net.passphrase, credentials, invocation)) }, invocation })];
    });
    return address;
  };

  const verifiers = { p256: passkeys, webauthn: passkeys };
  const kit = await kitAccount();
  const person = (key: string, salt: string): Person => {
    const wallet: SmartWallet = { address: contractIdFor(net.passphrase, kit.address, fromHex(salt)), library: 8, verifiers };
    const signer = passkey(key);
    return { key: signer, wallet, address: wallet.address, sign: async (payload) => authPayloadScVal([{ verifier: passkeys, publicKey: signer.publicKey, signature: await signer.sign(authDigest(wallet.address, payload, [0])) }], [0]) };
  };
  /** A wallet that runs the kit's program, with one passkey. */
  const createWallet = (step: string, { key }: Person, salt: string): Promise<string> =>
    create(step, kit, salt, PROGRAM, [sc.vec([sc.vec([sc.symbol("External"), sc.address(passkeys), sc.bytes(key.publicKey)])]), { t: "map", v: [] }]);
  const owner = person(saved.owner, saved.ownerSalt);
  const robber = person(saved.robber, saved.robberSalt);
  await createWallet("The owner's wallet", owner, saved.ownerSalt);
  await createWallet("The robber's wallet", robber, saved.robberSalt);

  return {
    net, saved, keep, chain, deps, rpc, done, record, act, refused, put, create, person, createWallet, owner, robber,
    /** The same network, but nobody pays, so nothing can be sent. It only answers what would happen. */
    question: open([]),
    balance: async (token: string, address: string): Promise<bigint> => decodeAmount(await chain.view(token, "balance", [sc.address(address)])),
    /** What the owner's wallet signs. */
    signed: (call: InvokeContract): SignedCall => walletCall(net.passphrase, owner.wallet, call, [owner.key]),
  };
}
export type Workbench = Pick<Awaited<ReturnType<typeof workbench<object>>>, "saved" | "keep" | "chain" | "deps" | "rpc" | "done" | "record" | "owner" | "balance" | "signed">;

/** What a contract keeps under a key, and what it keeps with itself. */
async function kept({ rpc }: Workbench, contract: string, key: ScVal, durability: 0 | 1): Promise<XdrReader | null> {
  const wanted = writeScVal(writeAddress(new XdrWriter().u32(6), contract), key).u32(durability).bytes();
  const { entries } = await rpc.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [toBase64(wanted)] });
  if (!entries?.[0]) return null;
  const r = new XdrReader(fromBase64(entries[0].xdr));
  r.u32();
  r.u32();
  readAddress(r);
  readScVal(r);
  r.u32();
  return r;
}
/** The farm's round now, and when it began (Unix seconds). */
async function round(bench: Workbench): Promise<{ index: number; since: number }> {
  const r = (await kept(bench, FARM, { t: "instanceKey" }, 1))!;
  r.u32();
  r.u32();
  r.opaque(32);
  r.u32();
  const values = new Map<string, Native>();
  for (let n = r.u32(); n > 0; n--) values.set(String(toNative(readScVal(r))), toNative(readScVal(r)));
  return { index: values.get("FarmIndex") as number, since: Number((values.get("FarmBlock") as { timestamp: bigint }).timestamp) };
}
async function entropyOf(bench: Workbench, index: number): Promise<Uint8Array> {
  const block = await kept(bench, FARM, sc.vec([sc.symbol("Block"), sc.u32(index)]), 0);
  if (!block) throw new Error("the farm has forgotten this round");
  return (toNative(readScVal(block)) as { entropy: Uint8Array }).entropy;
}

/** The number, looked for until then, whose hash begins with the most zeros. */
function findNumber(index: number, entropy: Uint8Array, farmer: string, until: number): { zeros: number; nonce: bigint; hash: Uint8Array } {
  const input = concat(new Uint8Array(12), entropy, decodeStrKey(farmer).payload);
  const numbers = new DataView(input.buffer);
  numbers.setUint32(0, index);
  let best = { zeros: -1, nonce: 0n, hash: new Uint8Array(32) };
  for (let nonce = 0n; Date.now() < until; nonce++) {
    numbers.setBigUint64(4, nonce);
    const hash = keccak_256(input);
    const zeros = (toHex(hash).match(/^0*/) ?? [""])[0]!.length;
    if (zeros > best.zeros) best = { zeros, nonce, hash };
  }
  return best;
}

/**
 * Farms until the owner's wallet has this much. A round lasts five minutes: plant, look for a number that begins with
 * zeros, and harvest in the next round. The service that pays the fees is busy at times, and planting and working have
 * to happen in one round, so a step that is late starts over.
 */
export async function earn(bench: Workbench, need: bigint): Promise<void> {
  const { chain, deps, saved, keep, owner, signed, done, record } = bench;
  const me = sc.address(owner.wallet.address);
  /** Of the first round only. The later ones are the same again. */
  const first = (step: string, tx: string) => { if (!done(step)) record(step, tx); };
  const pail = (index: number): ScVal => sc.vec([sc.symbol("Pail"), me, sc.u32(index)]);
  const anyone = (fn: string, ...args: ScVal[]): SignedCall =>
    ({ vault: owner.wallet.address, call: { contract: FARM, fn, args: [me, ...args] }, signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: owner.wallet.verifiers });
  for (let rounds = 0; saved.farmed !== null || await bench.balance(KALE, owner.wallet.address) < need;) {
    if (saved.farmed === null) {
      if (rounds++ === 12) throw new Error("the farm and the sponsor did not manage it in twelve rounds");
      while (Date.now() / 1000 - (await round(bench)).since > 120) await deps.sleep(10_000);
      const planted = await chain.call(signed({ contract: FARM, fn: "plant", args: [me, sc.i128(0n)] }));
      const { index, since } = await round(bench);
      if (!await kept(bench, FARM, pail(index), 0)) {
        console.log(`Round ${index}: not planted. ${JSON.stringify(planted)}`);
        continue;
      }
      if (planted.status === "accepted" && planted.proof.kind === "ledger") first("The wallet plants", planted.proof.hash);
      // A longer wait and more zeros earn more, but it has to be done before the round ends.
      const best = findNumber(index, await entropyOf(bench, index), owner.wallet.address, Math.max(Date.now() + 15_000, (since + 190) * 1000));
      const worked = await chain.call(anyone("work", sc.bytes(best.hash), { t: "u64", v: best.nonce }));
      console.log(`Round ${index}: a number with ${best.zeros} zeros`);
      if (worked.status !== "accepted" || worked.proof.kind !== "ledger") {
        console.log(`Round ${index}: too late. ${JSON.stringify(worked)}`);
        continue;
      }
      first("The wallet works", worked.proof.hash);
      saved.farmed = index;
      keep();
    }
    const { farmed } = saved;
    while ((await round(bench)).index <= farmed) await deps.sleep(10_000);
    // Anybody may harvest for somebody else, and there are people whose programs do. Then the pail is empty, and the money is here.
    for (let tries = 1; await kept(bench, FARM, pail(farmed), 0); tries++) {
      const harvested = await chain.call(anyone("harvest", sc.u32(farmed)));
      if (harvested.status === "accepted" && harvested.proof.kind === "ledger") {
        first("The wallet harvests", harvested.proof.hash);
        break;
      }
      if (tries === 6) throw new Error(`The wallet harvests: ${JSON.stringify(harvested)}`);
      await deps.sleep(30_000);
    }
    saved.farmed = null;
    keep();
  }
}
