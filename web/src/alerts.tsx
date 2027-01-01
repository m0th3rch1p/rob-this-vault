// Alerts for whoever watches a vault or listens to a wallet: asked for with one tap, renewed, tried out and stopped.
import { useEffect, useRef, useState } from "preact/hooks";
import { notice, type NoticeKind } from "../../sdk/src/notices";
import { iconFor } from "./icons";
import { canPush, needsHomeScreen, startPush, stopPush, wantsPush, type Push, type Shortfall } from "./push";

/** Renews closed-page alerts while the page is open, and notices when the service stops answering. */
export const RENEW_MS = 5 * 60_000;

/**
 * `push` arrives with the page closed; `page` only while it is open. `lost`: they were on, and the browser has taken
 * the permission back, as Chrome does with sites that seem abusive or are not visited for months.
 */
type Alerts = { is: "off" | "lost" | "working" | "push" | "unanswered" | "blocked" | "unsupported" | "home-screen" } | { is: "page"; why: Shortfall };

const OPEN_ONLY = "Keep this page open. It can only warn you while it is open. It is not a push service.";

/** A phone can block every website at once, whatever was answered here, so say where that switch is. */
function WhereToAllow() {
  const android = /Android/.test(navigator.userAgent);
  return (
    <p class="small">
      {android
        ? "On this phone, open Settings, Apps, then your browser, then Notifications, and turn them on. Then come back here."
        : "Allow notifications for this site next to the address bar, and for your browser in the computer’s own settings. Then come back here."}
    </p>
  );
}

type Test = "ready" | "sending" | "sent" | "failed";

export function Notifications({ state, pushes, stuck, test, ask, stop, sendTest, button }: Omit<ReturnType<typeof useAlerts>, "show"> & { button: string }) {
  const stopButton = <button type="button" class="btn quiet" onClick={() => void stop()}>Stop alerts</button>;
  return (
    <section class="notify">
      {(state.is === "off" || state.is === "lost" || state.is === "working" || state.is === "unanswered") && (
        <>
          {state.is === "lost" && <p role="alert"><strong>This browser has turned your alerts off.</strong> Turn them on again.</p>}
          <button type="button" class="btn secondary" aria-disabled={state.is === "working" || undefined} onClick={() => void ask()}>
            {state.is === "working" ? "Turning alerts on…" : button}
          </button>
          <p class="small">{pushes ? "Alerts can reach you even when this page is closed." : OPEN_ONLY}</p>
          {state.is === "unanswered" && (
            <div role="alert">
              <p><strong>Alerts are still off: the browser did not get permission.</strong></p>
              <WhereToAllow />
            </div>
          )}
        </>
      )}
      {state.is === "push" && (
        <>
          <p><strong>Alerts are on, even when this page is closed.</strong></p>
          <p class="small">A first alert was just sent to this device. They last 7 days. Opening this page again renews them.</p>
          {/Android/.test(navigator.userAgent) && (
            <p class="small">If it says “Possible spam”, open it, tap <strong>Show notifications</strong>, then <strong>Always allow</strong>. Otherwise the next one may be hidden.</p>
          )}
          <button type="button" class="btn secondary" aria-disabled={test === "sending" || undefined} onClick={() => void sendTest()}>
            {test === "sending" ? "Sending…" : "Send a test alert"}
          </button>
          <div role="status">
            {test === "sent" && <p class="small"><strong>Sent.</strong> It should show in a few seconds. Battery saver can delay it.</p>}
            {test === "failed" && <p class="small"><strong>Not sent.</strong> The alert service did not answer. Try again.</p>}
          </div>
          <details>
            <summary>No alert on your screen?</summary>
            <WhereToAllow />
          </details>
          {stopButton}
        </>
      )}
      {state.is === "page" && (
        <>
          <p><strong>Notifications are on.</strong></p>
          <p class="small">
            {state.why === "unreachable" && "The alert service did not answer. "}
            {state.why === "browser" && "This browser cannot get alerts with the page closed. Another browser or phone may. "}
            {state.why === "full" && "No more closed-page alerts can be added here. "}
            {OPEN_ONLY}
          </p>
          {stopButton}
        </>
      )}
      {state.is === "blocked" && (
        <>
          <p><strong>Notifications are blocked in this browser.</strong> No alert can reach you.</p>
          <WhereToAllow />
        </>
      )}
      {state.is === "unsupported" && <p><strong>This browser cannot send notifications from a web page.</strong> Look at this page now and then.</p>}
      {state.is === "home-screen" && (
        <p><strong>On an iPhone, alerts need this page on your Home Screen.</strong> Tap Share, then Add to Home Screen, and open it from there.</p>
      )}
      {stuck && <p class="small" role="alert">Could not stop the alerts. Check your connection and try again.</p>}
    </section>
  );
}

function initialAlerts(pushes: boolean, asked: boolean): Alerts {
  const can = "Notification" in window && !!navigator.serviceWorker;
  if (needsHomeScreen() && (!can || (pushes && !canPush()))) return { is: "home-screen" };
  if (!can) return { is: "unsupported" };
  if (Notification.permission === "denied") return { is: "blocked" };
  return { is: asked && Notification.permission !== "granted" ? "lost" : "off" };
}

/** `sight`: what shows the alarms, for a helper. `every`: also tell what was signed without a PIN. */
export function useAlerts({ address, valid, push, sight, every = false }: { address: string; valid: boolean; push: Push | null; sight: string | null; every?: boolean }) {
  const [state, setState] = useState<Alerts>(() => initialAlerts(!!push, wantsPush(address)));
  const [stuck, setStuck] = useState(false);
  const [test, setTest] = useState<Test>("ready");
  const worker = useRef<ServiceWorkerRegistration | null>(null);
  /** Set while this page shows notifications itself. With push on, the service worker does, once. */
  const shows = useRef(false);
  /** Counts taps on "Stop alerts", so that an answer still on its way cannot turn them back on. */
  const stops = useRef(0);

  /** Permission is granted: get the worker, then push if there is any, else notify from the page. */
  const turnOn = async () => {
    const round = stops.current;
    try {
      await navigator.serviceWorker.register("/sw.js");
      const registration = await navigator.serviceWorker.ready;
      const result = push ? await startPush(push, registration, address, false, sight, every) : null;
      if (round !== stops.current) {
        // Stopped while the answer was on its way.
        if (push && result === "on") await stopPush(push, registration, address);
        return;
      }
      worker.current = registration;
      shows.current = result !== "on";
      setState(result === "on" ? { is: "push" } : { is: "page", why: result });
    } catch {
      setState({ is: "unsupported" });
    }
  };

  // Asked for on an earlier visit: renew without a tap.
  useEffect(() => {
    if (valid && push && state.is === "off" && wantsPush(address) && Notification.permission === "granted") {
      setState({ is: "working" });
      void turnOn();
    }
  }, []);

  const wanted = !!push && (state.is === "push" || (state.is === "page" && state.why !== null));
  useEffect(() => {
    if (!wanted) return;
    const timer = setInterval(() => void turnOn(), RENEW_MS);
    return () => clearInterval(timer);
  }, [wanted, every]);
  // Another wish goes to the service at once.
  const wished = useRef(every);
  useEffect(() => {
    if (wished.current === every) return;
    wished.current = every;
    if (wanted) void turnOn();
  }, [every]);

  const ask = async () => {
    if (state.is !== "off" && state.is !== "lost" && state.is !== "unanswered") return;
    setStuck(false);
    try {
      // The first thing after the tap: a browser only asks while it still counts as one.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState({ is: permission === "denied" ? "blocked" : "unanswered" });
    } catch {
      return setState({ is: "unsupported" });
    }
    setState({ is: "working" });
    await turnOn();
  };

  // Back on the page: the answer may have changed in the phone's settings, or the browser may have taken it back.
  useEffect(() => {
    const on = state.is === "push" || state.is === "page";
    if (!on && state.is !== "blocked") return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      if (!on && Notification.permission !== "denied") setState({ is: "off" });
      if (on && Notification.permission !== "granted") {
        shows.current = false;
        setState({ is: Notification.permission === "denied" ? "blocked" : "lost" });
      }
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [state.is]);

  const sendTest = async () => {
    if (test === "sending" || !push || !worker.current) return;
    setTest("sending");
    setTest(await startPush(push, worker.current, address, true, sight, every) === "on" ? "sent" : "failed");
  };

  const stop = async () => {
    stops.current += 1;
    setStuck(false);
    if (push && worker.current && !await stopPush(push, worker.current, address)) return setStuck(true);
    shows.current = false;
    setTest("ready");
    setState({ is: "off" });
  };

  /** News on the open page. `left`: ms until it happens. A service worker is how phones show notifications; it exists only after the reader opted in. */
  const show = (id: string, kind: NoticeKind, sum: string | null = null, left: number | null = null) => {
    if (!shows.current) return;
    const [title, body] = notice(kind, sum, left);
    void worker.current!.showNotification(title, { body, tag: id, icon: iconFor(kind), requireInteraction: true, data: { vault: address } });
  };
  return { state, pushes: !!push && canPush(), stuck, test, ask, stop, sendTest, show };
}
