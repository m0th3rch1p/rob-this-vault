import type { ActionId, Attempt, Outcome, VaultView } from "@rob-this-vault/sdk";

export const money = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100)}`;
/** The engine words the queue with cents; round dollars read better without them. */
export const itemLabel = (label: string) => label.replace(/\.00\b/g, "");
/** Money first, then rule changes. */
export const moneyFirst = <T extends { kind: string }>(items: T[]) => [...items].sort((a, b) => Number(b.kind === "transfer") - Number(a.kind === "transfer"));
export const ledger = (n: number) => n.toLocaleString("en-US");
/** A signed payment's number as it stands in the transaction: 8 bytes. As a decimal, one in two has a minus sign, which looks like a signal and is none. */
export const bytesOf = (number: string | bigint) => BigInt.asUintN(64, BigInt(number)).toString(16).padStart(16, "0").match(/.{4}/g)!.join(" ");

export function about(ledgers: number, secondsPerLedger: number): string {
  const seconds = Math.max(0, Math.round(ledgers * secondsPerLedger));
  if (seconds >= 5400) return `about ${Math.round(seconds / 3600)} hours`;
  if (seconds >= 90) return `about ${Math.round(seconds / 60)} min`;
  return `about ${seconds} s`;
}

export const CHOICES: Array<{ id: ActionId; label: string; hint: string; next: string }> = [
  { id: "drain-now", label: "Take $85 now", hint: "Send the savings to yourself", next: "Next: take $85 now" },
  { id: "buy-coffee", label: "Buy a $10 coffee", hint: "A small, normal payment", next: "Next: try something small" },
  { id: "queue-drain", label: "Queue the $85 for later", hint: "Big payments can be scheduled", next: "Next: queue the $85 for later" },
  { id: "approve-allowance", label: "Let another app spend it", hint: "Grant an allowance, collect later", next: "Next: try a back door" },
  { id: "swap-guardians", label: "Swap the guardians", hint: "Put your friends in charge of recovery", next: "Next: swap the guardians" },
  { id: "raise-limit", label: "Raise the daily limit", hint: "Make $15 into $100", next: "Next: raise the limit" },
];

const TITLES: Record<ActionId, string> = {
  "buy-coffee": "$10 coffee",
  "drain-now": "Take $85 now",
  "approve-allowance": "Allowance for another app",
  "swap-guardians": "Swap the guardians",
  "raise-limit": "Raise the daily limit",
  "queue-drain": "Queue $85 for later",
  "collect-drain": "Collect the $85",
  "panic-freeze": "Panic freeze",
  "start-recovery": "Start recovery",
  "thief-veto": "Thief cancels recovery",
  "thief-spend-frozen": "Thief spends $5",
  "finalize-recovery": "Finish recovery",
  "new-owner-spend": "New phone pays",
};
export const title = (action: ActionId) => TITLES[action];

export interface Verdict {
  stamp: string;
  tone: "refused" | "accepted" | "waiting" | "frozen";
  sentence: string;
}

const REFUSED: Partial<Record<ActionId, string>> = {
  "buy-coffee": "Today's $15 is used up. No more instant money until tomorrow.",
  "drain-now": "Over the daily limit. $15 a day can leave instantly; the rest has to wait.",
  "approve-allowance": "No back door. This phone cannot give another app permission to take the money.",
  "swap-guardians": "This phone cannot rewrite the safety rules on the spot.",
  "raise-limit": "This phone cannot raise its own limit on the spot.",
  "queue-drain": "The vault would not add this to the queue.",
  "collect-drain": "The vault would not release it.",
  "thief-veto": "After a panic, the old phone alone cannot cancel the recovery.",
  "thief-spend-frozen": "Frozen means frozen. Not even coffee.",
  "start-recovery": "The vault would not start a recovery from here.",
  "finalize-recovery": "Not yet. The recovery delay has to run out first.",
  "new-owner-spend": "The vault would not allow that payment.",
};

export function verdict(attempt: Attempt, vault: VaultView): Verdict | null {
  const { action, outcome } = attempt;
  if (outcome.status === "problem") return null;
  if (outcome.status === "refused") {
    // Someone else got there first: nothing left to finish.
    if (action === "finalize-recovery" && outcome.code === 113) return { stamp: "Already done", tone: "accepted", sentence: "The recovery had already been finished." };
    const full = outcome.code === 136 ? "Too many things are already waiting in the queue." : undefined;
    return { stamp: "Refused", tone: "refused", sentence: full ?? REFUSED[action] ?? "The vault's rules do not allow this." };
  }
  const delay = about(vault.transferDelayLedgers, vault.secondsPerLedger);
  const demo = vault.productionDelays ? "" : ` (${delay.replace("about ", "")} here)`;
  switch (action) {
    case "buy-coffee":
      return { stamp: "Paid", tone: "accepted", sentence: "Allowed, on purpose. Small spending works, up to $15 a day. That is all a thief gets instantly." };
    case "queue-drain":
      return { stamp: "Queued", tone: "waiting", sentence: `The $85 has not moved. It waits ${delay}, and it is counting down.` };
    case "swap-guardians":
    case "raise-limit":
      return { stamp: "Queued", tone: "waiting", sentence: `Not changed yet. The victim has 24 hours in a real vault${demo} to notice and stop this. A panic code throws it away.` };
    case "collect-drain":
      return { stamp: "Taken", tone: "accepted", sentence: "The delay ran out with nothing to stop it. The $85 is the thief’s." };
    case "panic-freeze":
      return { stamp: "Frozen", tone: "frozen", sentence: "Nothing can leave, and everything that was waiting is gone." };
    case "start-recovery":
      return { stamp: "Started", tone: "waiting", sentence: "Recovery to the new phone is running." };
    case "finalize-recovery":
      return { stamp: "Recovered", tone: "frozen", sentence: "The new phone owns the vault. The old key is dead." };
    case "new-owner-spend":
      return { stamp: "Paid", tone: "accepted", sentence: "The new phone's key works." };
    default:
      return { stamp: "Went through", tone: "accepted", sentence: "The vault allowed it." };
  }
}

export function problemText(outcome: Extract<Outcome, { status: "problem" }>): string {
  const text: Record<typeof outcome.reason, string> = {
    cancelled: "The passkey prompt was closed or ran out of time. Nothing was sent.",
    offline: "You are offline. Reconnect, then try again.",
    rpc: "The test network did not answer.",
    faucet: "The test-money tap is busy. Give it a few seconds.",
    timeout: "No answer in time. It may still have gone through, so check before you repeat it.",
    "wrong-code": "That code did not freeze the vault. Check it against the card.",
    "not-ready": "The app is not ready for that yet.",
    unknown: "Something broke on our side.",
  };
  // For these two the engine says what happened; show its sentence if it is one.
  const own = (outcome.reason === "not-ready" || outcome.reason === "unknown") && /^[A-Z][^{}<>\n]{8,220}\.$/.test(outcome.detail);
  return own ? outcome.detail : text[outcome.reason];
}

export const SETUP: Record<string, string> = {
  "make-keys": "Making your keys",
  "fund-fees": "Getting test funds for network fees",
  deploy: "Putting your vault on the network",
  "verify-config": "Checking its rules",
  "add-dollars": "Adding $100 in test dollars",
};

export const RULES: Array<{ title: string; body: string }> = [
  { title: "$15 a day spends instantly.", body: "Buying coffee should not need a waiting period." },
  { title: "Anything bigger waits.", body: "10 minutes here. 24 hours in a real vault." },
  { title: "A panic code freezes everything", body: "and throws away whatever is waiting." },
  { title: "Recovery moves the vault to a new phone.", body: "After a panic, the old phone cannot stop it." },
];
