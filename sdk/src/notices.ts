/**
 * The words of an alert, for one that the open page shows itself and for Telegram. web/public/sw.js, which the browser runs
 * on its own, has the same ones; web/test/sw.test.ts compares them.
 *
 * Chrome on Android scores the title and body of every web notification and hides those that look like a scam, and after
 * nine of them it takes the permission away. "Open to stop it" was enough to hide "Money is leaving the vault". So an
 * alert says what happened, how much and when, and asks for nothing.
 */
export type NoticeKind = "watching" | "transfer-queued" | "change-queued" | "recovery-started" | "frozen" | "forced" | "hidden-alarm" | "collected" | "unfrozen" | "recovered"
  /** For a wallet that is no vault of ours. */
  | "listening" | "call" | "no-pin";

/** "10 minutes", "24 hours"; null when it is due, or not known. */
export function wait(ms: number | null): string | null {
  if (ms === null || !(ms >= 30_000)) return null;
  const minutes = Math.round(ms / 60_000);
  return minutes < 90 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.round(minutes / 60)} hours`;
}

export function notice(kind: NoticeKind, sum: string | null, ms: number | null): [title: string, body: string] {
  const left = wait(ms);
  switch (kind) {
    case "watching": return ["Alerts are on", "This phone gets a message when money is leaving the vault or someone changes its rules."];
    case "transfer-queued": return ["Money is leaving the vault", `${sum ?? "A payment"} is waiting.${left ? ` It leaves in ${left} unless someone freezes the vault.` : ""}`];
    case "change-queued": return ["Someone is changing the vault’s rules", "A change is waiting."];
    case "recovery-started": return ["The vault is moving to a new phone", `${left ? `It moves in ${left}. ` : ""}If the owner did not start this, freeze the vault.`];
    case "frozen": return ["The vault is frozen", "The owner or someone with the code froze it."];
    case "forced": return ["The alarm PIN froze the vault", "Someone may be forcing the owner to pay. Do not call their phone. The money is safe."];
    // Only for those who have the alarm key: whoever is with the owner must not find out.
    case "hidden-alarm": return ["The alarm PIN was used", `Someone may be forcing the owner to pay${sum ? ` ${sum}` : ""}. Do not call or message their phone. Only you can see this. The vault’s page shows where, if their phone knew. ${left ? `The vault freezes by itself in ${left}, before money can leave.` : "The vault is about to freeze."}`];
    case "collected": return ["Money has left the vault", `${sum ?? "A payment"} left at the end of its delay.`];
    case "unfrozen": return ["The vault is open again", "The freeze has ended."];
    case "listening": return ["Alerts are on", "This phone gets a message when a payment of that wallet calls for help."];
    case "call": return ["A payment calls for help", "The alarm PIN or password was used. Someone may be forcing the owner to pay. Do not call or message their phone. Only you can see this. The wallet’s page shows where, if their phone knew."];
    // An app that is made to sound urgent about a wallet's words is what Chrome takes for a scam.
    case "no-pin": return ["Used without a PIN", "This wallet signed something, and no PIN was typed for it. It may be the owner. The wallet’s page shows when it was."];
    case "recovered": return ["The vault has moved to a new phone", "The old phone can no longer use it."];
  }
}
