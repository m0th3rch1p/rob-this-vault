/** A make-believe ledger for wallets with the latch: what contracts/latch decides about a payment, an announcement and a freeze. Every call is really signed, so whoever holds the key is asked as on the network. */
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, toHex, utf8 } from "../src/bytes";
import type { TestnetChain } from "../src/chain";
import type { Outcome } from "../src/engine-types";
import { TESTNET } from "../src/network";
import { p256Verify } from "../src/p256";
import { problemFrom, randomNonce, type SignedCall } from "../src/submit";
import type { FeeKey } from "../src/tx";
import { contractIdFor } from "../src/tx";
import { encodeInvocation, sc, toNative, type AuthEntry, type InvokeContract, type ScVal } from "../src/xdr";

type Made = { settings: ScVal; signers: ScVal; stamp: Uint8Array; freeze: ScVal; spent: bigint; waiting: ScVal[] };
const LATCH = TESTNET.contracts.latch;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export class FakeLatch {
  ledger = 6_500_000;
  readonly held = new Map<string, bigint>();
  readonly accounts = new Set<string>();
  readonly made = new Map<string, Made>();
  /** Everything that a wallet signed and that went through. */
  readonly signed: Array<{ hash: string; ledger: number; from: string; entries: AuthEntry[]; call: InvokeContract }> = [];
  /** Asked for, in order. */
  readonly steps: string[] = [];
  /** So many times a step of the setup gets no answer. */
  silent = 0;

  private step(name: string): void {
    this.steps.push(name);
    this.ledger += 1;
    if (this.silent > 0) {
      this.silent -= 1;
      throw new Error("The network did not answer.");
    }
  }
  private hash(): string {
    return toHex(sha256(utf8(`${this.ledger} ${this.signed.length}`)));
  }
  private settings(wallet: Made) {
    return toNative(wallet.settings) as { token: string; daily: bigint; delay: number; codes: Uint8Array[]; helpers: string[] };
  }
  private challenge = (wallet: Made): Uint8Array => sha256(concat(utf8("freeze"), wallet.stamp));

  readonly chain = {
    deps: { net: TESTNET },
    latestLedger: async () => this.ledger,
    ensureAccount: async ({ address }: { address: string }) => {
      this.step("account");
      this.accounts.add(address);
    },
    outfit: async (payer: FeeKey, wanted: Array<{ dollars: bigint }>) => {
      this.step("dollars");
      this.held.set(payer.address, wanted[0]!.dollars);
    },
    contractExists: async (contract: string) => this.made.has(contract),
    dollars: async (address: string) => this.held.get(address) ?? 0n,
    sendDollars: async (key: FeeKey, to: string, amount: bigint) => {
      this.step("send");
      this.move(key.address, to, amount);
      return this.hash();
    },
    create: async (key: FeeKey, salt: Uint8Array, _code: string, args: ScVal[]) => {
      this.step("create");
      const address = contractIdFor(TESTNET.passphrase, key.address, salt);
      const policies = (args[1] as { v: Array<[ScVal, ScVal]> }).v;
      this.made.set(address, { signers: args[0]!, settings: policies[0]![1], stamp: random(32), freeze: sc.vec([sc.symbol("No")]), spent: 0n, waiting: [] });
      return { address, hash: this.hash() };
    },
    view: async (_latch: string, fn: string, args: ScVal[]): Promise<ScVal> => {
      const wallet = this.made.get(toNative(args[0]!) as string);
      if (fn === "get") {
        return wallet ? sc.struct({
          settings: wallet.settings, rules: sc.vec([sc.u32(0)]), freeze: wallet.freeze, stamp: sc.bytes(wallet.stamp), spends: sc.vec([]), next_id: sc.u32(0), votes: { t: "map", v: [] },
          waiting: sc.vec(wallet.waiting), rescue: sc.vec([]), rescue_at: sc.u32(0),
        }) : sc.void();
      }
      if (fn === "left") return sc.i128(this.frozen(wallet!) ? 0n : this.settings(wallet!).daily - wallet!.spent);
      return sc.bytes(this.challenge(wallet!));
    },
    call: async (input: SignedCall): Promise<Outcome> => {
      try {
        const until = this.ledger + 100;
        const nonce = input.nonce?.({ address: input.vault, expirationLedger: until, invocation: encodeInvocation(input.call) }) ?? randomNonce(random);
        const entries = await input.authorize?.(input.call, nonce, until) ?? [];
        for (const { credentials } of entries) if (credentials!.address.startsWith("G") && !this.accounts.has(credentials!.address)) throw new Error("HostError: Error(Auth, InvalidAction)");
        this.ledger += 1;
        const code = this.apply(input.call);
        if (code) return { status: "refused", code, name: code === 7704 ? "Frozen" : "MustWait", proof: { kind: "simulation", ledger: this.ledger } };
        const hash = this.hash();
        this.signed.push({ hash, ledger: this.ledger, from: input.vault, entries, call: input.call });
        return { status: "accepted", proof: { kind: "ledger", hash, url: `${TESTNET.explorer}/tx/${hash}`, succeeded: true }, sponsoredBy: "nobody", ledger: this.ledger };
      } catch (e) {
        return problemFrom(e);
      }
    },
  } as unknown as TestnetChain;

  private frozen = (wallet: Made): boolean => (toNative(wallet.freeze) as string[])[0] !== "No";
  private move(from: string, to: string, amount: bigint): void {
    this.held.set(from, (this.held.get(from) ?? 0n) - amount);
    this.held.set(to, (this.held.get(to) ?? 0n) + amount);
  }

  /** null: it went through. Otherwise the latch's own error. */
  private apply(call: InvokeContract): number | null {
    if (call.contract === LATCH && call.fn === "freeze") {
      const [address, code, signature] = call.args.map(toNative) as [string, Uint8Array, Uint8Array];
      const wallet = this.made.get(address)!;
      const at = this.settings(wallet).codes.findIndex((one) => toHex(one) === toHex(code));
      if (at < 0 || !p256Verify(code, this.challenge(wallet), signature)) throw new Error("a freeze that the contract would not take");
      Object.assign(wallet, { freeze: sc.vec([sc.symbol("ByCode"), sc.u32(at)]), waiting: [], stamp: random(32) });
      return null;
    }
    if (call.fn === "transfer") {
      const [from, to, amount] = call.args.map(toNative) as [string, string, bigint];
      const wallet = this.made.get(from)!;
      if (this.frozen(wallet)) return 7704;
      if (BigInt(amount) > this.settings(wallet).daily - wallet.spent) return 7705;
      wallet.spent += BigInt(amount);
      this.move(from, to, BigInt(amount));
      return null;
    }
    const [target, fn, rest] = call.args;
    if (toNative(target!) !== LATCH || toNative(fn!) !== "announce") throw new Error(`not played here: ${call.fn}`);
    const wallet = this.made.get(call.contract)!;
    if (this.frozen(wallet)) return 7704;
    const [, stamp, what] = (rest as { v: ScVal[] }).v;
    if (toHex(toNative(stamp!) as Uint8Array) !== toHex(wallet.stamp)) throw new Error("an old stamp");
    const ready = this.ledger + this.settings(wallet).delay;
    wallet.waiting.push(sc.struct({ id: sc.u32(wallet.waiting.length), call: what!, ready_at: sc.u32(ready), expires_at: sc.u32(ready + 17_280) }));
    return null;
  }
}
