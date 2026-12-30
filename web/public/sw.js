// Shows the watch page's alerts, pushed or from an open page, and opens that page when one is tapped. It caches nothing.
const dollars = (cents) => (Number.isFinite(cents) ? `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}` : null);

/** "10 minutes", "24 hours"; null when it is due, or not known. */
function wait(ms) {
  if (ms === null || !(ms >= 30_000)) return null;
  const minutes = Math.round(ms / 60_000);
  return minutes < 90 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.round(minutes / 60)} hours`;
}

// Chrome on Android hides alerts that sound like a scam. Say what happened, how much and when, and ask for nothing: see sdk/src/notices.ts.
const NOTICES = {
  watching: ["Alerts are on", () => "This phone gets a message when money is leaving the vault or someone changes its rules."],
  "transfer-queued": ["Money is leaving the vault", (sum, left) => `${sum ?? "A payment"} is waiting.${left ? ` It leaves in ${left} unless someone freezes the vault.` : ""}`],
  "change-queued": ["Someone is changing the vault’s rules", () => "A change is waiting."],
  "recovery-started": ["The vault is moving to a new phone", (_, left) => `${left ? `It moves in ${left}. ` : ""}If the owner did not start this, freeze the vault.`],
  frozen: ["The vault is frozen", () => "The owner or someone with the code froze it."],
  forced: ["The alarm PIN froze the vault", () => "Someone may be forcing the owner to pay. Do not call their phone. The money is safe."],
  // Only for those who have the alarm key: whoever is with the owner must not find out.
  "hidden-alarm": ["The alarm PIN was used", (sum, left) => `Someone may be forcing the owner to pay${sum ? ` ${sum}` : ""}. Do not call or message their phone. Only you can see this. The vault’s page shows where, if their phone knew. ${left ? `The vault freezes by itself in ${left}, before money can leave.` : "The vault is about to freeze."}`],
  collected: ["Money has left the vault", (sum) => `${sum ?? "A payment"} left at the end of its delay.`],
  unfrozen: ["The vault is open again", () => "The freeze has ended."],
  recovered: ["The vault has moved to a new phone", () => "The old phone can no longer use it."],
};

const vaultOf = (value) => (typeof value === "string" && /^C[A-Z2-7]{55}$/.test(value) ? value : null);

// It caches nothing, so a new version can take over at once: an older one would not understand a push.
self.addEventListener("install", () => self.skipWaiting());

// A push must always end in a notification, and no page may be open to explain it.
self.addEventListener("push", (event) => {
  let news = null;
  try {
    news = event.data.json();
  } catch {
    /* still shown below */
  }
  const [title, body] = Object.hasOwn(NOTICES, news?.kind) ? NOTICES[news.kind] : ["Something changed in the vault", () => "The watch page shows what changed."];
  const vault = vaultOf(news?.vault);
  // No icon: the browser would download it before it shows anything, and some phones let it run for 5 seconds only.
  // One notice for each thing: a reminder takes the place of the first alert and sounds again.
  const same = vault && Object.hasOwn(NOTICES, news.kind) ? { tag: `${vault}:${news.kind}:${news.item ?? ""}`, renotify: true } : {};
  const show = self.registration.showNotification(title, {
    ...same,
    // `at`: when it can leave, by the service's clock. Worked out here, because a push can arrive late.
    body: body(dollars(news?.amount), wait(Number.isFinite(news?.at) ? news.at - Date.now() : null)),
    requireInteraction: true,
    data: { vault, kind: news?.kind },
  });
  // A freeze has thrown away whatever was waiting, so nothing says any more that it is leaving.
  event.waitUntil(news?.kind !== "frozen" && news?.kind !== "forced" ? show : show.then(() => self.registration.getNotifications()).then((all) => {
    for (const n of all) if (n.data?.vault === vault && (n.data?.kind === "transfer-queued" || n.data?.kind === "change-queued")) n.close();
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const vault = vaultOf(event.notification.data?.vault);
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((pages) => {
    const open = pages.find((page) => (vault ? page.url.endsWith(`#watch/${vault}`) : true) && "focus" in page);
    if (open) return open.focus();
    return self.clients.openWindow(vault ? `/#watch/${vault}` : "/");
  }));
});
