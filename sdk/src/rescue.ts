/**
 * Taking a vault back on a phone that has never seen it. Nothing here comes from the old phone: the
 * vault's address is in the link, the new key is made on the spot, and the right to move the vault
 * is on paper cards in other people's hands.
 */
import { softwareSigner, type VaultSigner } from "./auth";
import { backupSigner } from "./backup";
import { compareBytes, decodeStrKey, encodeStrKey, fromHex, toHex } from "./bytes";
import { ChainProblem, randomBytes, type ChainPort } from "./chain";
import { recoveryChallenge, tokenCalls, vaultCalls, type VaultConfig, type VaultKey, type Verifiers } from "./contract";
import type { Outcome, OwnerKind } from "./engine-types";
import { STROOPS_PER_CENT, TESTNET, type VaultNetwork } from "./network";
import { p256RandomScalar } from "./p256";
import { cardKeySeed, decodePanicCode, panicSigner } from "./panic";
import { centsOf } from "./queue-items";
import {
  REQUEST_LIFETIME_LEDGERS, checkNumber, decodeRequest, encodeApproval, encodeRequest, mailboxOf, readApproval, requestDigest, rescueCall,
  type Approval, type Pair, type RescueRequest,
} from "./rescue-request";
import { callWithRule, ruleOf } from "./rules";
import { memoryStorage, type KeyValue } from "./store";
import { problem, problemFrom, randomNonce, type Problem } from "./submit";
import { keylessChain } from "./watch";
import { browserPasskeys, fromBase64Url, toBase64Url, type PasskeyProvider } from "./webauthn";

/** Carries approvals between phones. It is not trusted: what it returns is checked before it counts. */
export interface Mailbox {
  leave(box: string, note: string): Promise<boolean>;
  read(box: string): Promise<string[]>;
}

export interface RescueDeps {
  net: VaultNetwork;
  chain: ChainPort;
  passkeys: PasskeyProvider;
  storage: KeyValue;
  mailbox: Mailbox;
  random(n: number): Uint8Array;
}

export interface RescueView {
  address: string; explorerUrl: string; balanceCents: number;
  freeze: VaultConfig["freezeKind"];
  /** `mine`: the new key made on this phone. */
  recovery: { mine: boolean; executableAtLedger: number } | null;
  /** This phone's key owns the vault. */
  owned: boolean;
  latestLedger: number; secondsPerLedger: number; recoveryDelayLedgers: number;
}

/** What this phone remembers, one record a vault. Test keys only. */
interface Saved {
  kind: OwnerKind;
  scalar: string | null;
  passkey: { credentialId: string; publicKey: string } | null;
  request: string | null;
  approvals: string[];
}

export interface RescueState {
  hasKey: boolean;
  kind: OwnerKind | null;
  request: { link: string; pair: Pair; check: string } | null;
  /** Which of the pair have approved. */
  approved: number[];
}

const NOT_A_VAULT = "There is no vault of this app at that address.";
const same = (a: Uint8Array, b: Uint8Array) => compareBytes(a, b) === 0;
const verifiers = (net: VaultNetwork): Verifiers => ({ p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier });
const failed = (e: unknown): Problem => (e instanceof ChainProblem ? e.problem : problemFrom(e));

async function configOf({ chain, net }: Pick<RescueDeps, "chain" | "net">, vault: string): Promise<VaultConfig> {
  let known = false;
  try {
    known = decodeStrKey(vault).kind === "contract";
  } catch { /* not an address */ }
  if (!known || await chain.codeHash(vault) !== net.contracts.vaultWasmHash) throw new ChainProblem(problem("not-ready", NOT_A_VAULT, false));
  return chain.readConfig(vault);
}

/** Reads a card and says which key of this vault it is. A card of another kind is named, so the person can find the right one. */
function cardFor(code: string, wanted: "guardian" | "recovery", config: VaultConfig): { signer: VaultSigner; guardian: number } | Problem {
  const noun = `${wanted} code`;
  if (!code.trim()) return problem("wrong-code", `Type the ${noun} from the card.`);
  let seed: Uint8Array;
  try {
    seed = decodePanicCode(code, noun);
  } catch (e) {
    return problem("wrong-code", (e as Error).message);
  }
  const guardian = backupSigner(cardKeySeed("guardian", seed));
  const index = config.guardians.findIndex((g) => same(g.publicKey, guardian.publicKey));
  const recovery = backupSigner(cardKeySeed("recovery", seed));
  const isRecovery = !!config.recoveryKey && same(config.recoveryKey.publicKey, recovery.publicKey);
  if (wanted === "guardian" && index >= 0) return { signer: guardian, guardian: index };
  if (wanted === "recovery" && isRecovery) return { signer: recovery, guardian: -1 };
  const panic = panicSigner(seed);
  const other = index >= 0 ? "a guardian code" : isRecovery ? "the recovery code" : config.freezeKeys.some((k) => same(k.publicKey, panic.publicKey)) ? "the panic code" : null;
  return problem("wrong-code", other ? `That is ${other} of this vault, not a ${noun}. Look for the other card.` : `That ${noun} does not belong to this vault. Check the card.`);
}

const isProblem = (v: object): v is Problem => "status" in v;

// ---- the new phone ---------------------------------------------------------------

export function createRescue(deps: RescueDeps, vault: string) {
  const { net, chain, storage } = deps;
  const slot = `orbit.rescue.v1:${vault}`;
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(storage.getItem(slot) ?? "null") as Saved | null;
  } catch { /* unreadable: start again */ }
  let check: { request: string; number: string } | null = null;

  function save(next: Saved): Saved {
    saved = next;
    try {
      storage.setItem(slot, JSON.stringify(next));
    } catch { /* it still works until the page is closed */ }
    return next;
  }

  const signer = (s: Saved): VaultSigner => (s.passkey
    ? deps.passkeys.signer({ credentialId: fromBase64Url(s.passkey.credentialId), publicKey: fromHex(s.passkey.publicKey) })
    : softwareSigner(fromHex(s.scalar!)));
  const keyOf = (s: Saved): VaultKey => {
    const { kind, publicKey } = signer(s);
    return { kind, publicKey };
  };
  const guarded = async (work: () => Promise<Outcome>): Promise<Outcome> => {
    try {
      return await work();
    } catch (e) {
      return failed(e);
    }
  };
  const need = (): Saved => {
    if (!saved) throw new ChainProblem(problem("not-ready", "Make a key on this phone first."));
    return saved;
  };
  const requestOf = (s: Saved): RescueRequest => {
    if (!s.request) throw new ChainProblem(problem("not-ready", "Ask your guardians first."));
    return decodeRequest(s.request);
  };

  /** A request is worth nothing once it ran out or the vault left a freeze: say so before anybody types a code. */
  async function current(r: RescueRequest): Promise<{ config: VaultConfig; ruleId: number }> {
    const [config, rules, epoch, latest] = await Promise.all([configOf(deps, vault), chain.readRules(vault), chain.readEpoch(vault), chain.latestLedger()]);
    if (r.expirationLedger <= latest || !same(epoch, r.epoch)) {
      throw new ChainProblem(problem("not-ready", "This request is no longer valid. Ask your guardians again.", false));
    }
    return { config, ruleId: ruleOf(rules, "Guardians", [...r.pair]).id };
  }

  async function count(notes: string[]): Promise<Approval[]> {
    const s = need();
    const r = requestOf(s);
    const { config, ruleId } = await current(r);
    const digest = requestDigest(net, r, ruleId);
    const good = new Map<number, { text: string; approval: Approval }>();
    for (const text of [...s.approvals, ...notes]) {
      const approval = readApproval(text, r, digest, config.guardians);
      if (approval && !good.has(approval.guardian)) good.set(approval.guardian, { text, approval });
    }
    if (saved?.request === s.request) save({ ...s, approvals: [...good.values()].map((g) => g.text) });
    return [...good.values()].map((g) => g.approval);
  }

  return {
    state(): RescueState {
      const request = saved?.request ?? null;
      if (request && check?.request !== request) check = { request, number: checkNumber(decodeRequest(request)) };
      return {
        hasKey: !!saved, kind: saved?.kind ?? null,
        request: request ? { link: request, pair: decodeRequest(request).pair, check: check!.number } : null,
        approved: saved?.approvals.map((a) => fromBase64Url(a)[1]!) ?? [],
      };
    },

    passkeysAvailable: () => deps.passkeys.available().catch(() => false),

    async look(): Promise<RescueView | Problem> {
      try {
        const config = await configOf(deps, vault);
        const [pending, balance, latest] = await Promise.all([chain.readPending(vault), chain.dollars(vault), chain.latestLedger()]);
        const mine = saved ? keyOf(saved).publicKey : null;
        return {
          address: vault, explorerUrl: `${net.explorer}/contract/${vault}`, balanceCents: centsOf(balance), freeze: config.freezeKind,
          recovery: pending ? { mine: !!mine && same(pending.newOwner.publicKey, mine), executableAtLedger: pending.executableAtLedger } : null,
          owned: !!mine && same(config.owner.publicKey, mine),
          latestLedger: latest, secondsPerLedger: net.ledgerSeconds, recoveryDelayLedgers: config.policy.recoveryDelayLedgers,
        };
      } catch (e) {
        return failed(e);
      }
    },

    /** The key that will own the vault. Made here, and it never leaves this phone. */
    async makeKey(kind: OwnerKind): Promise<Problem | null> {
      try {
        await configOf(deps, vault);
        const passkey = kind === "passkey" ? await deps.passkeys.create("Rob This Vault new phone") : null;
        save({
          kind, request: null, approvals: [],
          scalar: passkey ? null : toHex(p256RandomScalar(deps.random)),
          passkey: passkey && { credentialId: toBase64Url(passkey.credentialId), publicKey: toHex(passkey.publicKey) },
        });
        return null;
      } catch (e) {
        return failed(e);
      }
    },

    async ask(pair: Pair): Promise<Problem | null> {
      try {
        const s = need();
        const [epoch, latest] = await Promise.all([chain.readEpoch(vault), chain.latestLedger()]);
        const newOwner = keyOf(s);
        const proof = await signer(s).sign(recoveryChallenge(vault, newOwner));
        save({
          ...s, approvals: [],
          request: encodeRequest({ vault, newOwner, proof, pair, nonce: randomNonce(deps.random), expirationLedger: latest + REQUEST_LIFETIME_LEDGERS, epoch }),
        });
        return null;
      } catch (e) {
        return failed(e);
      }
    },

    /** Back to choosing who to ask. Approvals already given stop counting. */
    forgetRequest(): void {
      if (saved) save({ ...saved, request: null, approvals: [] });
    },

    /** Looks in the mailbox, and at anything pasted by hand. Resolves to the guardians who have approved. */
    async collect(pasted?: string): Promise<number[] | Problem> {
      try {
        const box = mailboxOf(requestOf(need()));
        const notes = await deps.mailbox.read(box).catch(() => []);
        return (await count(pasted ? [...notes, pasted] : notes)).map((a) => a.guardian);
      } catch (e) {
        return failed(e);
      }
    },

    send: () => guarded(async () => {
      const r = requestOf(need());
      const approvals = await count([]);
      if (approvals.length < 2) return problem("not-ready", "Both guardians have to approve first.");
      const { config, ruleId } = await current(r);
      return chain.call({
        vault, call: rescueCall(r), ruleId, epoch: r.epoch, verifiers: verifiers(net),
        signers: approvals.map(({ guardian, signature }) => ({ kind: "p256" as const, publicKey: config.guardians[guardian]!.publicKey, sign: async () => signature })),
        authorization: { nonce: r.nonce, expirationLedger: r.expirationLedger },
      });
    }),

    /** The other way in: one recovery card, no guardians. */
    useRecoveryCode: (code: string) => guarded(async () => {
      const s = need();
      const card = cardFor(code, "recovery", await configOf(deps, vault));
      if (isProblem(card)) return card;
      const newOwner = keyOf(s);
      const proof = await signer(s).sign(recoveryChallenge(vault, newOwner));
      return callWithRule(chain, { vault, call: vaultCalls(vault).initiateRecovery({ type: "RecoveryKey" }, newOwner, proof), signers: [card.signer], verifiers: verifiers(net) },
        (rules) => ruleOf(rules, "Recovery"));
    }),

    finish: () => guarded(() => callWithRule(chain, { vault, call: vaultCalls(vault).finalizeRecovery(), signers: [], verifiers: verifiers(net) }, null)),

    /** Pays a made-up address with the new key, to show whose vault it is now. These are test dollars. */
    pay: (cents: number) => guarded(() => callWithRule(chain, {
      vault, call: tokenCalls(net.dollar.contract).transfer(vault, encodeStrKey("contract", deps.random(32)), BigInt(cents) * STROOPS_PER_CENT), signers: [signer(need())], verifiers: verifiers(net),
    }, (rules) => ruleOf(rules, "Owner"))),
  };
}
export type Rescue = ReturnType<typeof createRescue>;

// ---- a guardian's phone ------------------------------------------------------------

export interface GuardianView {
  vault: string; explorerUrl: string; balanceCents: number; freeze: VaultConfig["freezeKind"];
  check: string; pair: Pair; recoveryDelayLedgers: number; secondsPerLedger: number;
}

export type Approved = { status: "approved"; guardian: number; note: string; /** False: the note has to be sent by hand. */ delivered: boolean };

export function createGuardian(deps: Pick<RescueDeps, "net" | "chain" | "mailbox">, text: string) {
  const { net, chain } = deps;

  async function open(): Promise<{ r: RescueRequest; config: VaultConfig; ruleId: number }> {
    let r: RescueRequest;
    try {
      r = decodeRequest(text);
    } catch (e) {
      throw new ChainProblem(problem("not-ready", (e as Error).message, false));
    }
    const config = await configOf(deps, r.vault);
    const [rules, epoch, latest, pending] = await Promise.all([chain.readRules(r.vault), chain.readEpoch(r.vault), chain.latestLedger(), chain.readPending(r.vault)]);
    if (same(config.owner.publicKey, r.newOwner.publicKey)) throw new ChainProblem(problem("not-ready", "This recovery is already finished.", false));
    if (pending && same(pending.newOwner.publicKey, r.newOwner.publicKey)) throw new ChainProblem(problem("not-ready", "This recovery has already started. There is nothing left to approve.", false));
    if (r.expirationLedger <= latest || !same(epoch, r.epoch)) throw new ChainProblem(problem("not-ready", "This request is no longer valid. Ask for a new link.", false));
    return { r, config, ruleId: ruleOf(rules, "Guardians", [...r.pair]).id };
  }

  return {
    async look(): Promise<GuardianView | Problem> {
      try {
        const { r, config } = await open();
        return {
          vault: r.vault, explorerUrl: `${net.explorer}/contract/${r.vault}`, balanceCents: centsOf(await chain.dollars(r.vault)), freeze: config.freezeKind,
          check: checkNumber(r), pair: r.pair, recoveryDelayLedgers: config.policy.recoveryDelayLedgers, secondsPerLedger: net.ledgerSeconds,
        };
      } catch (e) {
        return failed(e);
      }
    },

    async approve(code: string): Promise<Approved | Problem> {
      try {
        const { r, config, ruleId } = await open();
        const card = cardFor(code, "guardian", config);
        if (isProblem(card)) return card;
        if (!(r.pair as readonly number[]).includes(card.guardian)) {
          return problem("wrong-code", `This request is for guardians ${r.pair[0] + 1} and ${r.pair[1] + 1}. Your card is number ${card.guardian + 1}.`);
        }
        const note = encodeApproval({ guardian: card.guardian, signature: await card.signer.sign(requestDigest(net, r, ruleId)) });
        return { status: "approved", guardian: card.guardian, note, delivered: await deps.mailbox.leave(mailboxOf(r), note).catch(() => false) };
      } catch (e) {
        return failed(e);
      }
    },
  };
}
export type Guardian = ReturnType<typeof createGuardian>;

// ---- the browser -----------------------------------------------------------------

/** The alert service also keeps approvals for a day. Without an address, notes are passed by hand. */
export function httpMailbox(url: string | null, fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init)): Mailbox {
  const ask = (path: string, init?: RequestInit) => fetchFn(`${url}${path}`, { ...init, signal: AbortSignal.timeout(12_000) });
  return {
    async leave(box, note) {
      if (!url) return false;
      return (await ask(`/mailbox/${box}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) })).ok;
    },
    async read(box) {
      if (!url) return [];
      const response = await ask(`/mailbox/${box}`);
      const notes = response.ok ? ((await response.json()) as { notes?: unknown }).notes : null;
      return Array.isArray(notes) ? notes.filter((n): n is string => typeof n === "string") : [];
    },
  };
}

interface BrowserOptions { mailbox: string | null; storage?: Storage; fetch?: typeof fetch }

function browserStorage(): KeyValue {
  try {
    return globalThis.localStorage ?? memoryStorage();
  } catch {
    return memoryStorage();
  }
}

export const openRescue = (vault: string, o: BrowserOptions): Rescue => createRescue({
  net: TESTNET, chain: keylessChain(o.fetch ?? ((input, init) => globalThis.fetch(input, init))), passkeys: browserPasskeys(randomBytes),
  storage: o.storage ?? browserStorage(), mailbox: httpMailbox(o.mailbox, o.fetch), random: randomBytes,
}, vault);

export const openGuardian = (request: string, o: Omit<BrowserOptions, "storage">): Guardian => createGuardian({
  net: TESTNET, chain: keylessChain(o.fetch ?? ((input, init) => globalThis.fetch(input, init))), mailbox: httpMailbox(o.mailbox, o.fetch),
}, request);
