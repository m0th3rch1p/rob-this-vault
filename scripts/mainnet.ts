/**
 * A hidden alarm on Stellar's main network, in a wallet that runs the program of Stellar's own Smart Account Kit, as it is.
 * Nothing has to be put on the network for it: the alarm is only another number in an ordinary payment.
 *
 * It costs nothing. OpenZeppelin's free service pays the network fees, and the wallet earns the money it pays with: KALE, a
 * token that anybody can farm by looking for numbers (https://github.com/kalepail/KALE-sc). It is worth next to nothing.
 *
 *   npx tsx scripts/mainnet.ts            goes on where it stopped, about 15 minutes in all
 *   npx tsx scripts/mainnet.ts --publish  also writes mainnet-alarm.json, which ./demo.sh verify checks
 *   npx tsx scripts/mainnet.ts --dry      sends nothing, only asks what the two wallets would cost the service
 *
 * The keys and what is done already are in .cache/mainnet.json. Without that file it begins with new wallets.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes as random, sign as signWith } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { signaturePayload, type VaultSigner } from "../sdk/src/auth";
import { concat, decodeStrKey, fromBase64, fromHex, toBase64, toHex, utf8 } from "../sdk/src/bytes";
import { decodeAmount, tokenCalls } from "../sdk/src/contract";
import { ed25519PublicKey, ed25519Sign } from "../sdk/src/ed25519";
import type { Outcome } from "../sdk/src/engine-types";
import { alarmNumber, alarmSight, carriesAlarm, placeIn, signedBy } from "../sdk/src/hidden-alarm";
import { MAINNET_READ, TESTNET, type VaultNetwork } from "../sdk/src/network";
import { walletCall, type SmartWallet } from "../sdk/src/oz-account";
import { placeText, type Place } from "../sdk/src/place";
import { Rpc, type FetchLike } from "../sdk/src/rpc";
import { ChannelsSponsor } from "../sdk/src/sponsor";
import { randomNonce, simulateCall, submitCall, waitFor, type LedgerDeps, type SignedCall } from "../sdk/src/submit";
import { contractIdFor, feeKeyFromSeed, hostCreateContract, unsignedEnvelope } from "../sdk/src/tx";
import { webAuthnSigData } from "../sdk/src/webauthn";
import {
  XdrReader, XdrWriter, decodeScVal, encodeAuthEntry, readAddress, readScVal, sc, toNative, writeAddress, writeScVal, type InvokeContract, type Native, type ScVal,
} from "../sdk/src/xdr";

/** The account program of Smart Account Kit 0.11.1, and the contract on mainnet that checks passkeys for it. */
const PROGRAM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const PASSKEYS = "CB7HENHJ7NF34I5FFXQK7D5I3WWQRGB5O5XO77D3NXMT7LM7LOKRQ5YR";
/** The kit creates wallets in the name of one account whose key everybody has. It has no power over the wallets. */
const DEPLOYER = sha256(utf8("openzeppelin-smart-account-kit"));
/** The farm, and the token that it pays. */
const FARM = "CDL74RF5BLYR2YBLCCI7F5FB6TPSCLKEJUBSD2RSVWZ4YHF3VMFAIGWA";
const KALE = "CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV";
const UNIT = 10_000_000n;
/** An example, a public park. */
const PLACE: Place = { lat: -1.2892, lon: 36.8169, within: 20 };
const PLACE_NAME = "Uhuru Park, Nairobi";

const net = {
  ...TESTNET, passphrase: MAINNET_READ.passphrase, rpcUrl: MAINNET_READ.rpcUrls[0]!, spareRpcUrl: MAINNET_READ.rpcUrls[1]!,
  explorer: MAINNET_READ.explorer, channels: { url: "https://channels.openzeppelin.com", keyUrl: "https://channels.openzeppelin.com/gen" },
} as VaultNetwork;
const fetchFn: FetchLike = async (url, init) => {
  const answer = await fetch(url, init);
  // What the service says when it does not send something. The SDK only needs to know that it did not.
  if (url === net.channels!.url) {
    const text = await answer.clone().text();
    if (!text.includes('"success":true')) console.log(`The sponsor answers ${answer.status}: ${text.slice(0, 700)}`);
  }
  return answer;
};

interface Step { step: string; tx: string }
interface Saved {
  sponsor: string | null;
  /** Private keys of the owner's and the robber's wallets, and the salts that give their addresses. */
  owner: string; ownerSalt: string; robber: string; robberSalt: string;
  alarmKey: string;
  farmed: number | null;
  amount?: string;
  steps: Step[];
}
const file = new URL("../.cache/mainnet.json", import.meta.url);
const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
const saved: Saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Saved : {
  sponsor: null, owner: newKey(), ownerSalt: random(32).toString("hex"), robber: newKey(), robberSalt: random(32).toString("hex"), alarmKey: random(32).toString("hex"), farmed: null, steps: [],
};
const keep = () => {
  mkdirSync(new URL(".", file), { recursive: true });
  writeFileSync(file, JSON.stringify(saved, null, 1), { mode: 0o600 });
};
keep();

const rpc = new Rpc(net.rpcUrl, fetchFn);
const sponsor = new ChannelsSponsor(net.channels!, fetchFn, { get: async () => saved.sponsor, set: async (key) => { saved.sponsor = key; keep(); } }, 90_000);
const deps: LedgerDeps = {
  rpc, net, sponsors: [sponsor], now: Date.now,
  // Only an address to simulate with. Nothing is ever signed for it.
  feeKey: async () => ({ address: MAINNET_READ.dollar.issuer, seed: new Uint8Array(32) }),
  random: (n) => new Uint8Array(random(n)), sleep: (ms) => new Promise((done) => setTimeout(done, ms)), poll: { attempts: 60, delayMs: 2_000 },
};

/** A passkey for the terminal: what the phone's chip and its fingerprint reader do. */
function passkey(pkcs8: string): VaultSigner {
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

const verifiers = { p256: PASSKEYS, webauthn: PASSKEYS };
const deployer = await feeKeyFromSeed(DEPLOYER);
const walletOf = (salt: string): SmartWallet => ({ address: contractIdFor(net.passphrase, deployer.address, fromHex(salt)), library: 8, verifiers });
const owner = { key: passkey(saved.owner), wallet: walletOf(saved.ownerSalt) };
const robber = { key: passkey(saved.robber), wallet: walletOf(saved.robberSalt) };

const done = (step: string) => saved.steps.find((s) => s.step === step)?.tx;
function record(step: string, tx: string): void {
  saved.steps = [...saved.steps.filter((s) => s.step !== step), { step, tx }];
  keep();
  console.log(`${step}: ${net.explorer}/tx/${tx}`);
}
function sent(step: string, outcome: Outcome): void {
  if (outcome.status !== "accepted" || outcome.proof.kind !== "ledger") throw new Error(`${step}: ${JSON.stringify(outcome)}`);
  record(step, outcome.proof.hash);
}
const view = async (contract: string, fn: string, args: InvokeContract["args"]) => {
  const sim = await simulateCall(deps, { contract, fn, args }, []);
  if (sim.error || !sim.results?.[0]) throw new Error(sim.error ?? "no answer");
  return decodeScVal(fromBase64(sim.results[0].xdr));
};
const balance = async (address: string) => decodeAmount(await view(KALE, "balance", [sc.address(address)]));
const kale = (amount: bigint) => `${(Number(amount) / Number(UNIT)).toFixed(4)} KALE`;

/** Creates a wallet as the kit does: its shared account signs, and the sponsor sends. */
async function create(step: string, { key, wallet }: typeof owner, salt: string): Promise<void> {
  if (done(step)) return;
  if (await rpc.contractExists(wallet.address)) throw new Error(`${wallet.address} is there already, but not in the notes`);
  const signer = sc.vec([sc.symbol("External"), sc.address(PASSKEYS), sc.bytes(key.publicKey)]);
  const host = hostCreateContract({ deployer: deployer.address, salt: fromHex(salt), wasmHash: fromHex(PROGRAM), args: [sc.vec([signer]), { t: "map", v: [] }] });
  // What is signed: "create a contract", the same description of it, and nothing below it.
  const invocation = concat(new XdrWriter().u32(2).bytes(), host.slice(4), new XdrWriter().u32(0).bytes());
  const credentials = { version: 1 as const, address: deployer.address, nonce: randomNonce(deps.random), signatureExpirationLedger: await rpc.latestLedger() + 100, signature: sc.void() };
  const signature = sc.vec([sc.struct({ public_key: sc.bytes(await ed25519PublicKey(DEPLOYER)), signature: sc.bytes(await ed25519Sign(signaturePayload(net.passphrase, credentials, invocation), DEPLOYER)) })]);
  const auth = [encodeAuthEntry({ credentials: { ...credentials, signature }, invocation })];
  const sim = await rpc.simulate(unsignedEnvelope({ source: MAINNET_READ.dollar.issuer, sequence: 0n, fee: 100, validUntil: 0, operation: { type: "invoke", host, auth } }));
  if (sim.error) throw new Error(`${step}: ${sim.error.slice(0, 600)}`);
  console.log(`${step}: the network asks ${(Number(sim.minResourceFee) / 1e7).toFixed(3)} XLM of the sponsor`);
  if (process.argv.includes("--dry")) return;
  const out = await sponsor.submit({ host, auth });
  if (out.status !== "sent") throw new Error(`${step}: ${JSON.stringify(out)}`);
  const result = await waitFor(deps, out.hash);
  if (result.status !== "SUCCESS") throw new Error(`${step}: ${result.status} ${out.hash}`);
  record(step, out.hash);
}

const anyone = (call: InvokeContract): SignedCall => ({ vault: owner.wallet.address, call, signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers });
const signed = (call: InvokeContract): SignedCall => walletCall(net.passphrase, owner.wallet, call, [owner.key]);

/** What a contract keeps under a key, and what it keeps with itself. */
async function kept(contract: string, key: ScVal, durability: 0 | 1): Promise<XdrReader | null> {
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
async function round(): Promise<{ index: number; since: number }> {
  const r = (await kept(FARM, { t: "instanceKey" }, 1))!;
  r.u32();
  r.u32();
  r.opaque(32);
  r.u32();
  const values = new Map<string, Native>();
  for (let n = r.u32(); n > 0; n--) values.set(String(toNative(readScVal(r))), toNative(readScVal(r)));
  return { index: values.get("FarmIndex") as number, since: Number((values.get("FarmBlock") as { timestamp: bigint }).timestamp) };
}
async function entropyOf(index: number): Promise<Uint8Array> {
  const block = await kept(FARM, sc.vec([sc.symbol("Block"), sc.u32(index)]), 0);
  if (!block) throw new Error("the farm has forgotten this round");
  return (toNative(readScVal(block)) as { entropy: Uint8Array }).entropy;
}

const secondsIntoRound = async () => Date.now() / 1000 - (await round()).since;

/** Plants, looks for a number that begins with zeros, and harvests in the next round. A round lasts five minutes. */
async function earn(): Promise<void> {
  if (done("The wallet harvests")) return;
  const me = sc.address(owner.wallet.address);
  // The service that pays the fees is busy at times. Planting and working have to happen in one round, so a step that is late starts over.
  for (let tries = 0; saved.farmed === null; tries++) {
    if (tries === 6) throw new Error("the farm and the sponsor did not manage it in six rounds");
    while (await secondsIntoRound() > 120) await deps.sleep(10_000);
    const planted = await submitCall(deps, signed({ contract: FARM, fn: "plant", args: [me, sc.i128(0n)] }));
    const { index, since } = await round();
    if (!await kept(FARM, sc.vec([sc.symbol("Pail"), me, sc.u32(index)]), 0)) {
      console.log(`Round ${index}: not planted. ${JSON.stringify(planted)}`);
      continue;
    }
    sent("The wallet plants", planted);
    const entropy = await entropyOf(index);
    // A longer wait and more zeros earn more, but it has to be done before the round ends.
    const until = Math.max(Date.now() + 15_000, (since + 190) * 1000);
    const input = concat(new Uint8Array(12), entropy, decodeStrKey(owner.wallet.address).payload);
    const numbers = new DataView(input.buffer);
    numbers.setUint32(0, index);
    let best = { zeros: -1, nonce: 0n, hash: new Uint8Array(32) };
    for (let nonce = 0n; Date.now() < until; nonce++) {
      numbers.setBigUint64(4, nonce);
      const hash = keccak_256(input);
      const zeros = (toHex(hash).match(/^0*/) ?? [""])[0]!.length;
      if (zeros > best.zeros) best = { zeros, nonce, hash };
    }
    const worked = await submitCall(deps, anyone({ contract: FARM, fn: "work", args: [me, sc.bytes(best.hash), { t: "u64", v: best.nonce }] }));
    console.log(`Round ${index}: a number with ${best.zeros} zeros`);
    if (worked.status !== "accepted") {
      console.log(`Round ${index}: too late. ${JSON.stringify(worked)}`);
      continue;
    }
    sent("The wallet works", worked);
    saved.farmed = index;
    keep();
  }
  while ((await round()).index <= saved.farmed) await deps.sleep(10_000);
  for (let tries = 0; ; tries++) {
    const harvested = await submitCall(deps, anyone({ contract: FARM, fn: "harvest", args: [me, sc.u32(saved.farmed)] }));
    if (harvested.status !== "problem" || tries === 5) return sent("The wallet harvests", harvested);
    await deps.sleep(30_000);
  }
}

await create("The owner's wallet", owner, saved.ownerSalt);
await create("The robber's wallet", robber, saved.robberSalt);
console.log(`Owner: ${owner.wallet.address}\nRobber: ${robber.wallet.address}`);
if (process.argv.includes("--dry")) process.exit();
await earn();
const have = await balance(owner.wallet.address);
console.log(`The wallet has earned ${kale(have)}`);

// The robber wants money, twice. The same amount to the same address: only the number in the second payment is another one.
const amount = saved.amount ? BigInt(saved.amount) : have / 4n;
saved.amount = String(amount);
keep();
const demand = signed(tokenCalls(KALE).transfer(owner.wallet.address, robber.wallet.address, amount));
const alarmKey = fromHex(saved.alarmKey);
if (!done("Paid with the everyday PIN")) sent("Paid with the everyday PIN", await submitCall(deps, demand));
if (!done("Paid with the alarm PIN")) sent("Paid with the alarm PIN", await submitCall(deps, { ...demand, nonce: (it) => alarmNumber(alarmKey, net.passphrase, it, PLACE) }));

// On the helper's phone: only the public ledger and the shared key.
const numbers: string[] = [];
for (const step of ["Paid with the everyday PIN", "Paid with the alarm PIN"]) {
  const { envelopeXdr } = await rpc.getTransaction(done(step)!);
  const [entry] = signedBy(fromBase64(envelopeXdr!), owner.wallet.address);
  const place = placeIn(alarmKey, net.passphrase, entry!);
  numbers.push(String(entry!.credentials!.nonce));
  console.log(`${step}: ${carriesAlarm(alarmSight(alarmKey), net.passphrase, entry!) ? `calls for help from ${place ? placeText(place) : "somewhere"}` : "an ordinary payment"}`);
}
console.log(`The robber has ${kale(await balance(robber.wallet.address))}, the owner ${kale(await balance(owner.wallet.address))}`);

if (process.argv.includes("--publish")) {
  writeFileSync(new URL("../mainnet-alarm.json", import.meta.url), `${JSON.stringify({
    note: "Two real payments on Stellar's main network. The alarm key is published on purpose, so that everybody can check which one calls for help. It belongs to a test wallet, and it cannot move anything.",
    network: "mainnet", date: new Date().toISOString().slice(0, 10), program: PROGRAM, wallet: owner.wallet.address, robber: robber.wallet.address, token: KALE,
    amount: String(amount), alarmKey: saved.alarmKey, place: PLACE, placeName: PLACE_NAME, numbers: { pin: numbers[0], alarm: numbers[1] }, payments: { pin: done("Paid with the everyday PIN"), alarm: done("Paid with the alarm PIN") }, steps: saved.steps,
  }, null, 2)}\n`);
  console.log("Written: mainnet-alarm.json");
}
