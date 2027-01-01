/** Alerts that arrive with the page closed: the browser's push subscription and our service. */
export type Push = { url: string; key: string; /** The Telegram bot that rings. */ bot?: string };

/**
 * Why alerts are only page-deep. `browser`: it has the feature but nobody to deliver, such as Brave on a phone without
 * Google's services. `null`: this build or browser has no push.
 */
export type Shortfall = "unreachable" | "full" | "browser" | null;

const PREFIX = "orbit-push:";
const TIMEOUT_MS = 8_000;
/** A push service can refuse a browser that has only just signed up. Google's did so for up to 10 seconds (push/README.md). */
const AGAIN_MS = [1_000, 2_000, 3_000, 4_000, 6_000, 8_000];

export const canPush = (): boolean => "PushManager" in window;

/** On an iPhone or iPad, a web page can only be pushed to once it is on the Home Screen. */
export function needsHomeScreen(): boolean {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return apple && !(navigator as { standalone?: boolean }).standalone && !matchMedia("(display-mode: standalone)").matches;
}

/** Whether this browser asked for alerts about a vault and has not stopped them. */
export function wantsPush(address: string): boolean {
  try {
    return localStorage.getItem(PREFIX + address) !== null;
  } catch {
    return false;
  }
}
function remember(address: string, wanted: boolean): void {
  try {
    if (wanted) localStorage.setItem(PREFIX + address, "1");
    else localStorage.removeItem(PREFIX + address);
  } catch {
    /* private mode: a reload asks for the button again */
  }
}
const othersWanted = (address: string): boolean => {
  try {
    return Object.keys(localStorage).some((k) => k.startsWith(PREFIX) && k !== PREFIX + address);
  } catch {
    return false;
  }
};

async function post(push: Push, path: string, body: object): Promise<number> {
  const response = await fetch(`${push.url}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
  });
  return response.status;
}

const keyBytes = (key: string): Uint8Array =>
  Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

async function browserSubscription(push: Push, worker: ServiceWorkerRegistration): Promise<PushSubscription> {
  const wanted = keyBytes(push.key);
  const old = await worker.pushManager.getSubscription();
  if (old) {
    const used = old.options.applicationServerKey;
    // Made for a key the service no longer has: it would never be delivered to.
    if (!used || new Uint8Array(used).join() === wanted.join()) return old;
    await old.unsubscribe();
  }
  return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted as BufferSource });
}

/** Asks for, or renews, alerts for one vault. `hello` sends a test alert too; `sight` asks for hidden alarms as well, and `every` for what an ordinary account signs without a PIN. Notification permission must already be granted. */
export async function startPush(push: Push, worker: ServiceWorkerRegistration, address: string, hello = false, sight: string | null = null, every = false): Promise<"on" | Shortfall> {
  if (!canPush()) return null;
  remember(address, true);
  let subscription: PushSubscription;
  try {
    subscription = await browserSubscription(push, worker);
  } catch {
    return navigator.onLine === false ? "unreachable" : "browser";
  }
  try {
    for (const pause of [...AGAIN_MS, null]) {
      const status = await post(push, "/subscribe", { vault: address, subscription: subscription.toJSON(), ...(hello ? { hello } : {}), ...(sight ? { sight } : {}), ...(every ? { every } : {}) });
      if (status === 200) return "on";
      if (status === 409) return "full";
      // 502: our service answered, and the push service did not take the first message.
      if (status !== 502 || pause === null) break;
      await new Promise((done) => setTimeout(done, pause));
    }
  } catch {
    // No answer at all.
  }
  return "unreachable";
}

/** False where the service could not be told and the browser has to keep its subscription for another vault. */
export async function stopPush(push: Push, worker: ServiceWorkerRegistration, address: string): Promise<boolean> {
  const subscription = await worker.pushManager?.getSubscription().catch(() => null);
  if (subscription) {
    const told = await post(push, "/unsubscribe", { vault: address, endpoint: subscription.endpoint }).then((s) => s === 200, () => false);
    // With no other vault using it, dropping it here ends delivery whatever the service knows.
    if (!othersWanted(address)) await subscription.unsubscribe().catch(() => false);
    else if (!told) return false;
  }
  remember(address, false);
  return true;
}
