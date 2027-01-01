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
  // For a wallet that is no vault of ours.
  listening: ["Alerts are on", () => "This phone gets a message when a payment of that wallet calls for help."],
  call: ["A payment calls for help", () => "The alarm PIN or password was used. Someone may be forcing the owner to pay. Do not call or message their phone. Only you can see this. The wallet’s page shows where, if their phone knew."],
  "no-pin": ["Used without a PIN", () => "This wallet signed something, and no PIN was typed for it. It may be the owner. The wallet’s page shows when it was."],
};

// Written out, as in src/icons.ts: a download would have to end before the alert shows, and some phones let a push run for 5 seconds only.
const ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAMFBMVEUUFxotLzBfYF8hHyGRkIzW08vo5NrBv7fy7uSurKaCgn5WMC7Gw7ymNy7XQTX+Sjr0Ym8zAAAE7klEQVR42u1bzWsTQRTf7fZWhLQ2iiLSJP1SPKRVkFoU21JtwYtFYjxaTCnopX5Az9IkU+nFWqEHT/XisSJ4U1FEPOpZ2iIeRf0DxMS42d15k7drd15mtIX5HX+w7+28mXmfu5ZlYGBgYGBgYGBgsPPRnk7v3Z4aSKfbSeKd7tzMzOWRrEDdqVGjAtVZowoCFVd+3yyroTgCuCMuVVoGVGfepW7Ka+h0hdU0dAXUYN6jMgHV4lGlEVn59irzMO2/nHPOp64F79vrU4sJSQVD/pOs5C/hRECxMX8BswH1QFLBBJc21fi2tVV5VA+n7snJ923rrr5uEBtQxbpBnFVAdREtFNioFVDsbKOFZG30nKFHk5C6iF6DXZdS8AQ+erVxC/xN2AcpqU2AxmXsbuO2M7bgUv2QWpS5a3BDPWmizro0QWcxQVbgSnPmIVXOIp1yCmaRAlGnK01UUGpyBfZ7SC0lmlyB7j0QDa7hFInSprG0u/hqLEhdNOHRW1E3+SR+DYovYtG+iJF9EXRj5USUN7XnGQ4bMXd5Aq+9v3ELBEsuSEbl/fzVHkdHtFN8oXOyMXkeBWAepoMAzMN0WTYmWwf8BWRQogFSiEF/Cfel0xa7Hm9hEuT01YXBJKieKrEpQuZl980wVliGT9pHcn8oaA3nDzVzM2ER4HR0r6WyDdTREGo0lbUMDP4XjuPj58Si4mGge3IlLd4g++jkyppIOS82Nj6RVAyO17xA6S0U1+ZSl9ah/M1qDd+eETyF5yiBl7HH69QlrtR5WXXxS34Nxxhynb6DBa7zdNXDV1n5vAIJnD8PEYHzd7Z8BZV1SQVJHL54kAvCV7AA6SXAPG4ah2k/AL/iCiR3oQXnhDDR8FII+wdXUF0nxvwgCRrCSdAeIL/6hZ7ZvY7K7M5ABT8t9bnpK6jgl9Vcdu2EZNdbUEGl2RoNl1DKFERWOKICDTWaqGCdbqKsZhNF1mh0BaK06agajX5MxUN/MapXcZh+0ZLYLwjeYw67is9SClpxv6gFl21tUMEHuYCZR74ZFmRexIHntCKZYPc2+jqhQee38c5Qt6BWkM2iZhwPCEFF2faDaCFYfU0FXA+mXhIDGmjzLnIP0OK5oyVeErdtEWN+0JW+kQHUwTxqZw+7Rqp8pKR2HQ9zhdspkbqQK7wVqeHN75VvT4nJaXt7FlON8wNn+NlxUycY/DfEPKaYauKiPUIXreN8rnAlRZHvuYrU311FxztEKXV2fhesmLGad9dOL26R9uDJV9yAw+IEHF7JlcYsHSHzELXxGzfoTxCb73HTFmHMdVZD4jWE8z+1qWMSV1Vqk99/O+ZaanZIJBYgiZ0+5tpOgY4xV0iNpnTM5Wx3iso7eMwV2Qw5RB9zxWvntGLvQRlz/aUhlUf+T3FLrZc6yozbFDxBdaZx25p88iX5WUXsxqw/+WJvdLWWvUB9LaGkOW7Xm+MCdcGlMpalq71vpydXRonJacxphGOmaAY7CiHjXqUIGVirfX/PAb7RtYaQjwbUGmiV/N2hJfu9y5gWBf3EWoCSThZ12Cjk8x+1SNILMkLZpmMTJuiZLqEuXFR/mUPGXPpOqZZzKq6gnN19e6D9FIX1KnbZTdbui7R707BP09WCT740RbSw3wPUIuQHB8UI+UVDsZHwTyaqMYB/kzEwMDAwMDAwMDDYJfgNU1v4jdelXHUAAAAASUVORK5CYII=";
const ALARM_ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAKlBMVEWoHBKnIhmwMym2RDq8VkzFb2XYo5njxLrs3NLy7uTNhnxdGRYqGBkUFxqCmADCAAAEpklEQVR42u1bS09TQRTuvTwWwAKMdMGqglDjipCgxJWa8NAVIAHKyioW2CIS6xIBqWvpg5WoRNmxFxJdQ3+B9L94287cOXPPkMxMZ7Am8y2/9M6ZOXPmvGYaizk4ODg4ODg4ODg0PbyB8bn+CBdQIxGqP6C6dcb3J97mih++wm+9GrXMUQ9qVEJj/pOlKoovATeRq1HLgBqqUaUN9TWQL0uF6ZDqJVRxJqTasoR6oaygtRLBDp2cF1L5kFoMKVUlDdEvS0W6hHhIldJ0AbmQUl3CMRttm1CLjNoh1BSjDtTGb2VTo6v3s4wqJCJ6DBb6UEkAUEepVNdRB6Q+1zUEqbSSgDH8aRJS63ga73W3gH6agtQ+nobSJnhreDSOymOZeZWzBjeUjMbLrI/GUQWVk+Dn0Gi8zNpovMyiioAWHQHDzbSCiACpPVAS4GUtWxE/2vZV52AKy5TFFD62dyC1hQ/3dqO+qB1Szxv1RdCbkhMETZeYJLQsRW8KbYauPRXdAk6TecWoDNR7eHVE64tulMJZzqKpsfASBmC20MJwTDMoFw9RogFSCJpoKIfkYL4L9S9BEuQR6g1Q9wShNDIvfyGY3d4r+KU/H1DFCLUXUDrjBxMeXTp6zNuGd1tIPdPKTR0cjKAHm59n0CJvzGcyc/wJ8p9mMt8ih+pnAK3xb65W3c47OFzLStUtbHJ+7bQS4PxEw1OsIsdDqd1EZPxK5Y+6gElcutyjFCsMOysEv1XHZzEzdP4sRDDnX6YCLlWVdB+HryQOX+EClJcAi6N9HKZplDtjAi7VBLThvBwmGjSFKDMBlRPdmE8LsjhOgoCGKpVfSgJSOLMbw1VVFxSgZqlyuemZtgC+GDgQZNfdSIDSLovqA74AaVCAXAllX0DZlIrMr0CyTtYXIKr0j7Fh6Zspb/RbuKrabvSgyXVbGnAV0PEQz9aGyzZOwIlm/RH6ZkHHqwF3DRt067ggo2Vbl+4WwOorLB9ZizFsRHaWNTUUGOoPOtpGDDVJw1YqTSp00opeovI8y4JaCVVgJbFX1oz51SSlppHCLKDu1iQUvgCqriSd8WOx0ZW9vc1ZjhrEVOfpxcW51vhBcjowksDULfQ7V6E5/EPImakvsly5VoXUQatRWs0KOVcxmEWXYbLOLifj7FpIdlCYUVbQqpS7Diu5XVUlxaUCDihK0ooCQN7y+uqQmcQ3X0aDPszPFNuO7VJpCyzbSLe5aa655FLHMZzBmk1+3TWXxWuu675Hu6qMbeAeDRfiok0+1t5k+9dcT6SaIdzh/mShndOBp2G2IcVt1bSNlloKvV0w3BSM47Bktq3JFqp4ESjdmB1CqUFDrWVSGH5MoJuv3UTMUnPc/17V5e4jrdR0Saa9749nMkd6yansBYXX4+oEh2ZC9QbY5t2u4MLa7PwFV+5GIXg0YFZBa9rvDpV7qWkrAlKatYBOvloctiBA8PzHLAQPmKxtgZ1NWNPPdDXqwrz5wyy6JHICrncPrFuR/XOQ1K+X5CB4Fm3PjCwYUUz4NN0s+vDrRFsnIW8prRD8wcEwBH/RMKwk/CcT0xD8TcbBwcHBwcHBwcHhP8FfY36Ud769BUcAAAAASUVORK5CYII=";

const ALARMS = ["forced", "hidden-alarm", "call"];

const vaultOf = (value) => (typeof value === "string" && /^[CG][A-Z2-7]{55}$/.test(value) ? value : null);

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
  // One notice for each thing: a reminder takes the place of the first alert and sounds again.
  const same = vault && Object.hasOwn(NOTICES, news.kind) ? { tag: `${vault}:${news.kind}:${news.item ?? ""}`, renotify: true } : {};
  const show = self.registration.showNotification(title, {
    ...same,
    // `at`: when it can leave, by the service's clock. Worked out here, because a push can arrive late.
    body: body(dollars(news?.amount), wait(Number.isFinite(news?.at) ? news.at - Date.now() : null)),
    icon: ALARMS.includes(news?.kind) ? ALARM_ICON : ICON,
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
