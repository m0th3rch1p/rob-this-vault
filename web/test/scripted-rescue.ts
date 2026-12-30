// The rescue and guardian pages' view of the scripted vault. Phones are told apart by who opens the page, not by
// storage: the real separation is tested against the SDK and on testnet (sdk/test/rescue.test.ts, scripts/rescue.ts).
import type { EngineState, GuardianView, Outcome, OwnerKind, RescueState, RescueView } from "@rob-this-vault/sdk";
import type { GuardianPort } from "../src/guardian";
import type { RescuePort } from "../src/rescue";
import { HELPER_CODES, KEY, normal } from "./scripted-engine";

const SLOT = "scripted.rescue";
const CHECK = "4189 2619 0830";
type Notes = RescueState & { sent: number[] };
type Trouble = Extract<Outcome, { status: "problem" }>;

const trouble = (reason: Trouble["reason"], detail: string, retryable = false): Trouble => ({ status: "problem", reason, detail, retryable });
const sleep = () => new Promise((r) => setTimeout(r, 60));

export function createScriptedRescue(storage: Storage, { ledgerMs = 5000 }: { ledgerMs?: number } = {}) {
  const control = { mailboxDown: false, stale: false, noPasskeys: false };
  const read = () => JSON.parse(storage.getItem(KEY) ?? "null") as { state: EngineState; offset: number } | null;
  const notes = (): Notes => JSON.parse(storage.getItem(SLOT) ?? "null") ?? { hasKey: false, kind: null, request: null, approved: [], sent: [] };
  const write = (patch: Partial<Notes>) => storage.setItem(SLOT, JSON.stringify({ ...notes(), ...patch }));
  const change = (work: (vault: NonNullable<EngineState["vault"]>, now: number) => void) => {
    const stored = read()!;
    work(stored.state.vault!, 6_400_000 + Math.floor(Date.now() / ledgerMs) + stored.offset);
    storage.setItem(KEY, JSON.stringify(stored));
  };
  const yes = (): Outcome => ({ status: "accepted", sponsoredBy: "scripted sponsor", proof: { kind: "ledger", hash: "0".repeat(64), url: "https://example.invalid/scripted/rescue", succeeded: true } });
  const begin = () => change((vault, now) => { vault.recovery = { executableAtLedger: now + vault.recoveryDelayLedgers }; });

  function openRescue(address: string): RescuePort {
    return {
      state: () => notes(),
      passkeysAvailable: async () => !control.noPasskeys,
      async look(): Promise<RescueView | Trouble> {
        await sleep();
        const stored = read();
        const vault = stored?.state.vault;
        if (!vault || vault.address !== address) return trouble("not-ready", "There is no vault of this app at that address.");
        return {
          address, explorerUrl: vault.explorerUrl, balanceCents: vault.balanceCents, freeze: vault.freeze,
          recovery: vault.recovery && { mine: notes().hasKey, executableAtLedger: vault.recovery.executableAtLedger },
          owned: vault.originalOwnerRevoked && notes().hasKey, latestLedger: 6_400_000 + Math.floor(Date.now() / ledgerMs) + stored.offset,
          secondsPerLedger: 5, recoveryDelayLedgers: vault.recoveryDelayLedgers,
        };
      },
      async makeKey(kind: OwnerKind) {
        await sleep();
        write({ hasKey: true, kind });
        return null;
      },
      async ask(pair) {
        await sleep();
        write({ request: { link: "scripted-request", pair, check: CHECK }, approved: [], sent: [] });
        return null;
      },
      forgetRequest: () => write({ request: null, approved: [], sent: [] }),
      async collect(pasted) {
        await sleep();
        if (control.stale) return trouble("not-ready", "This request is no longer valid. Ask your guardians again.");
        const byHand = /^note-(\d)$/.exec(pasted ?? "");
        const approved = [...new Set([...notes().approved, ...(control.mailboxDown ? [] : notes().sent), ...(byHand ? [Number(byHand[1])] : [])])].sort();
        write({ approved });
        return approved;
      },
      async send() {
        await sleep();
        begin();
        return yes();
      },
      async useRecoveryCode(code) {
        await sleep();
        if (normal(code) !== normal(HELPER_CODES.recovery)) return trouble("wrong-code", "That recovery code does not belong to this vault. Check the card.");
        begin();
        return yes();
      },
      async finish() {
        await sleep();
        change((vault) => Object.assign(vault, { recovery: null, freeze: "none", originalOwnerRevoked: true }));
        return yes();
      },
      async pay(cents) {
        await sleep();
        change((vault) => { vault.balanceCents -= cents; });
        return yes();
      },
    };
  }

  function openGuardian(request: string): GuardianPort {
    const seen = (): GuardianView | Trouble => {
      const { request: open } = notes();
      const vault = read()?.state.vault;
      if (request !== "scripted-request") return trouble("not-ready", "This recovery link is damaged. Ask for it again.");
      if (!open || !vault || control.stale) return trouble("not-ready", "This request is no longer valid. Ask for a new link.");
      return { vault: vault.address, explorerUrl: vault.explorerUrl, balanceCents: vault.balanceCents, freeze: vault.freeze, check: open.check, pair: open.pair, recoveryDelayLedgers: 12, secondsPerLedger: 5 };
    };
    return {
      async look() {
        await sleep();
        return seen();
      },
      async approve(code) {
        await sleep();
        const guardian = HELPER_CODES.guardians.findIndex((g) => normal(g) === normal(code));
        if (guardian < 0) return trouble("wrong-code", "That guardian code does not belong to this vault. Check the card.");
        if (!control.mailboxDown) write({ sent: [...notes().sent, guardian] });
        return { status: "approved", guardian, note: `note-${guardian}`, delivered: !control.mailboxDown };
      },
    };
  }
  return { control, openRescue, openGuardian };
}
