/**
 * The hidden alarm in the wallets that people have. The programs of four makers run in nine of ten smart wallets on
 * Stellar's main network (census.ts). Here a new wallet runs each of the most common ones, the same bytes, on testnet, and
 * pays the same robber twice: once with each PIN. Then only the helper's key can tell the two payments apart.
 *
 * No program was changed, and no maker was asked. A program gets the hash of what was signed, not the number in it, so
 * there is nothing that it could refuse.
 *
 *   npx tsx scripts/any-wallet.ts            under a minute
 *   npx tsx scripts/any-wallet.ts --publish  also writes it to testnet-deployment.json, which ./demo.sh verify checks
 */
import { readFileSync, writeFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { signaturePayload } from "../sdk/src/auth";
import { ed25519PublicKey, ed25519Sign } from "../sdk/src/ed25519";
import { alarmNumber, alarmSight, carriesAlarm, placeIn } from "../sdk/src/hidden-alarm";
import { signedBy } from "../sdk/src/signed";
import {
  TESTNET, TESTNET_NATIVE_CONTRACT, TestnetChain, concat, encodeInvocation, feeKeyFromSeed, fromBase64, p256RandomScalar, randomBytes, sc, signForWallet, softwareSigner, toBase64Url, toHex, tokenCalls, utf8,
  type AccountLibrary, type AddressCredentials, type AuthEntry, type InvokeContract, type ScVal,
} from "../sdk/src/index";
import { placeText } from "../sdk/src/place";
import { PLACE, PLACE_NAME } from "./mainnet-tools";
import { fromMainnet } from "./testnet";

const net = TESTNET;
const XLM = 10_000_000n;
const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };

/** One wallet: what its program is told when it is created, and how its key signs. */
interface Wallet {
  args: ScVal[];
  /** The first call to it, for a program that is not told of its key when it is created. */
  first?: { fn: string; args: ScVal[] };
  sign(address: string, call: InvokeContract, nonce: bigint, expiry: number): Promise<AuthEntry>;
}
const none = sc.vec([sc.void()]);
const named = (kind: string, ...what: ScVal[]) => sc.vec([sc.symbol(kind), ...what]);

/** These sign the network's own hash. What they put around the signature is their own. */
const simple = (args: ScVal[], seal: (payload: Uint8Array) => Promise<ScVal>): Wallet => ({
  args,
  async sign(address, call, nonce, expiry) {
    const credentials: AddressCredentials = { version: 1, address, nonce, signatureExpirationLedger: expiry, signature: sc.void() };
    const invocation = encodeInvocation(call);
    return { credentials: { ...credentials, signature: await seal(signaturePayload(net.passphrase, credentials, invocation)) }, invocation };
  },
});

/** A passkey made of software. It answers what a phone answers after a fingerprint. */
function passkey() {
  const key = softwareSigner(p256RandomScalar(randomBytes));
  const answer = async (payload: Uint8Array): Promise<ScVal> => {
    const clientData = utf8(JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(payload), origin: "https://example.com", crossOrigin: false }));
    // 5: somebody is there, and it is the owner.
    const authenticator = concat(sha256(utf8("example.com")), Uint8Array.of(5, 0, 0, 0, 1));
    return sc.struct({ authenticator_data: sc.bytes(authenticator), client_data_json: sc.bytes(clientData), signature: sc.bytes(await key.sign(concat(authenticator, sha256(clientData)))) });
  };
  return { id: sc.bytes(randomBytes(16)), publicKey: sc.bytes(key.publicKey), answer };
}

const openZeppelin = (library: AccountLibrary, ...more: ScVal[]) => async (): Promise<Wallet> => {
  const key = softwareSigner(p256RandomScalar(randomBytes));
  return {
    args: [sc.vec([named("External", sc.address(verifiers.p256), sc.bytes(key.publicKey))]), { t: "map", v: [] }, ...more],
    sign: (address, call, nonce, expiry) => signForWallet(net.passphrase, { address, library, verifiers }, [key], 0, call, nonce, expiry),
  };
};
const passkeyKit = async (): Promise<Wallet> => {
  const { id, publicKey, answer } = passkey();
  return simple([named("Secp256r1", id, publicKey, none, none, named("Persistent"))], async (payload) => sc.vec([{ t: "map", v: [[named("Secp256r1", id), named("Secp256r1", await answer(payload))]] }]));
};
/** Its first release is told of the key later, by whoever comes first. An empty list of limits means none. */
const firstPasskeyKit = async (): Promise<Wallet> => {
  const { id, publicKey, answer } = passkey();
  return {
    ...simple([], async (payload) => sc.vec([{ t: "map", v: [[named("Secp256r1", id), named("Secp256r1", await answer(payload))]] }])),
    first: { fn: "add_signer", args: [named("Secp256r1", id, publicKey, sc.void(), sc.vec([{ t: "map", v: [] }]), named("Persistent"))] },
  };
};
const crossmint = async (): Promise<Wallet> => {
  const seed = randomBytes(32);
  const publicKey = sc.bytes(await ed25519PublicKey(seed));
  return simple([sc.vec([named("Ed25519", sc.struct({ public_key: publicKey }), named("Admin"))]), sc.vec([])],
    async (payload) => sc.vec([{ t: "map", v: [[named("Ed25519", publicKey), named("Ed25519", sc.bytes(await ed25519Sign(payload, seed)))]] }]));
};
const meridianPay = (helper: string) => async (): Promise<Wallet> => {
  const { publicKey, answer } = passkey();
  return simple([publicKey, sc.address(helper)], answer);
};

const robber = await feeKeyFromSeed(randomBytes(32));
/** Every program that runs in 200 smart wallets or more, of the makers whose source is public. */
const PROGRAMS: Array<[maker: string, program: string, make: () => Promise<Wallet>]> = [
  ["Passkey Kit", "ecd990f0b45ca6817149b6175f79b32efb442f35731985a084131e8265c4cd90", passkeyKit],
  ["Passkey Kit", "0c0a264d4cc0b3e79b8533e2a2e1f0ed21501a5a3f9f2455d2f18c232940b865", firstPasskeyKit],
  ["Passkey Kit", "b62f62217ff256d557513793e9e44317b25b14401a8a6b6149a04d38d72d6c7c", passkeyKit],
  ["OpenZeppelin", "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a", openZeppelin(7)],
  ["OpenZeppelin", "5adc5d52c9697e2244f81dc8693aec6d34da4f40a0bc9ec68c91143af97c4772", openZeppelin(8, sc.void())],
  ["OpenZeppelin", "f340242d143b42e273f628f44ccb907f55f5beb256f3de17de2c005fcdbc9783", openZeppelin(5)],
  ["OpenZeppelin", "a12e8fa9621efd20315753bd4007d974390e31fbcb4a7ddc4dd0a0dec728bf2e", openZeppelin(5)],
  ["OpenZeppelin", "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1", openZeppelin(8)],
  ["Crossmint", "bfab576fb405952fdeb0c502e3f662668601f3b63111bcf034c240cea4b6240d", crossmint],
  ["Crossmint", "76d2ba826c1b5a7b6cc0aaebe058cc3ffc373c2171f90d63ebb7481a28f577bd", crossmint],
  ["Crossmint", "f71b356c480087d2d8cc82eb6750da135844445bcc4df17c9bcdcdba4b1fa1b4", crossmint],
  ["Meridian Pay", "7ac3713a1df2919fc76d50539bbbadf7fc9758cedb5fe7d322c93dd5d5fb42f2", meridianPay(robber.address)],
];

/** Works for no wallet but these, and moves nothing. */
const alarmKey = randomBytes(32);

async function story(maker: string, program: string, make: () => Promise<Wallet>) {
  const payer = await feeKeyFromSeed(randomBytes(32));
  const chain = new TestnetChain({ net, fetch: (url, init) => fetch(url, init), feeKey: async () => payer });
  await chain.ensureAccount(payer);
  await fromMainnet(chain, payer, program);
  const { args, first, sign } = await make();
  const { address } = await chain.create(payer, randomBytes(32), program, args, `Creating a wallet of ${maker}`);
  const right = async (what: string, call: Promise<Awaited<ReturnType<typeof chain.call>>>): Promise<string> => {
    const out = await call;
    if (out.status !== "accepted" || out.proof.kind !== "ledger") throw new Error(`${maker} ${program.slice(0, 8)}, ${what}: ${JSON.stringify(out).slice(0, 300)}`);
    return out.proof.hash;
  };
  if (first) await right("its key", chain.callAs(payer, { contract: address, ...first }));
  const xlm = tokenCalls(TESTNET_NATIVE_CONTRACT);
  await right("its money", chain.callAs(payer, xlm.transfer(payer.address, address, 30n * XLM)));

  // The robber wants 15 XLM, twice. Both times one key is enough, and it is the same payment.
  const demand = {
    vault: address, call: xlm.transfer(address, robber.address, 15n * XLM), signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers,
    authorize: async (call: InvokeContract, nonce: bigint, expiry: number) => [await sign(address, call, nonce, expiry)],
  };
  const pin = await right("paid with the everyday PIN", chain.call(demand));
  const alarm = await right("paid with the alarm PIN", chain.call({ ...demand, nonce: (it) => alarmNumber(alarmKey, net.passphrase, it, PLACE) }));

  // On the helper's phone: only the public ledger and the shared key.
  const [everyday, forced] = await Promise.all([pin, alarm].map(async (hash) => signedBy(fromBase64((await chain.deps.rpc.getTransaction(hash)).envelopeXdr!), address)[0]!));
  const place = placeIn(alarmKey, net.passphrase, forced!);
  if (carriesAlarm(alarmSight(alarmKey), net.passphrase, everyday!) || !place || placeText(place) !== placeText(PLACE)) throw new Error(`${maker} ${program.slice(0, 8)}: the helper's key does not tell them apart`);
  console.log(`PASS ${maker} ${program.slice(0, 8)}: one of two equal payments calls for help from ${placeText(place)} [${net.explorer}/tx/${alarm}]`);
  return { maker, program, wallet: address, pin, alarm };
}

const bank = new TestnetChain({ net, fetch: (url, init) => fetch(url, init), feeKey: async () => robber });
await bank.ensureAccount(robber);
const done = await Promise.allSettled(PROGRAMS.map((p) => story(...p)));
const wallets = done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
for (const d of done) if (d.status === "rejected") console.log(`FAIL ${(d.reason as Error).message}`);
console.log(`${wallets.length} of ${PROGRAMS.length} programs`);
if (process.argv.includes("--publish") && wallets.length === PROGRAMS.length) {
  const file = new URL("../testnet-deployment.json", import.meta.url);
  const recorded = JSON.parse(readFileSync(file, "utf8")) as object;
  writeFileSync(file, `${JSON.stringify({ ...recorded, anyWallet: { alarmKey: toHex(alarmKey), place: PLACE, placeName: PLACE_NAME, wallets } }, null, 2)}\n`);
  console.log("wrote testnet-deployment.json");
}
process.exit(wallets.length === PROGRAMS.length ? 0 : 1);
