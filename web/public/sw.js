// Shows the watch page's alerts, pushed or from an open page, and opens that page when one is tapped. It caches nothing.
const dollars = (cents) => (Number.isFinite(cents) ? `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}` : null);

const NOTICES = {
  watching: ["Alerts are on", () => "You will hear about this vault even with the page closed."],
  "transfer-queued": ["Money is leaving the vault", (sum) => `${sum ?? "A payment"} is waiting to leave. Open to stop it.`],
  "change-queued": ["Someone is changing the vault’s rules", () => "A change is waiting. Open to see it."],
  "recovery-started": ["The vault is moving to a new phone", () => "If the owner did not start this, open and freeze it."],
  frozen: ["The vault is frozen", () => "Nothing can leave."],
  forced: ["The alarm PIN was used", () => "Someone may be forcing the owner to pay. Do not call or message their phone. Nothing can leave the vault."],
  collected: ["Money has left the vault", (sum) => `${sum ?? "A payment"} left when its delay ran out.`],
  unfrozen: ["The vault is open again", () => "It is no longer frozen."],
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
  const [title, body] = Object.hasOwn(NOTICES, news?.kind) ? NOTICES[news.kind] : ["Something changed in a watched vault", () => "Open the watch page to see it."];
  const vault = vaultOf(news?.vault);
  event.waitUntil(self.registration.showNotification(title, {
    body: body(dollars(news?.amount)) + (vault ? ` Vault ${vault.slice(0, 4)}…${vault.slice(-4)}.` : ""),
    icon: "/favicon.svg",
    requireInteraction: true,
    data: { vault },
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
