# Closed-page alerts

A Cloudflare Worker (`rob-this-vault-push`) that sends a Web Push when something happens to a watched vault, so the
watcher does not need the page open. It holds no vault key and cannot move or freeze anything.

About every 20 seconds, and only while someone is subscribed, it reads the watched vaults from testnet (up to 100
ledger entries per call) and notifies on: transfer queued, rule change queued, recovery started, frozen, alarm PIN used, queued money
collected, unfrozen, and recovered. What was already true when you subscribed is not news, except money already
waiting to leave.

## Public contract

| Call | Body | Answers |
|---|---|---|
| `POST /subscribe` | `{vault, subscription, hello?}` (`hello: true` sends the first message again, as a test; `subscription` is `PushSubscription.toJSON()`) | 200 `{ok, expiresAt}`; calling again renews. 400 `bad-vault`, `bad-subscription`, `bad-request`; 403 `origin`; 404 `not-a-vault`; 409 `vault-full`, `full`; 413; 429 `rate`; 502 `undeliverable`; 503 `unavailable`, `not-configured` |
| `POST /unsubscribe` | `{vault, endpoint}` | 200 `{ok}`, also when there was nothing to remove |
| `POST /mailbox/<32 hex>` | `{note}` | 200 `{ok}`. Leaves a guardian's approval for the new phone |
| `GET /mailbox/<32 hex>` | | 200 with the notes left there |
| `POST /telegram` | what Telegram sends for the bot, with its secret header | 200; 403 for anybody else |
| `GET /health` | | 200 `{ok, configured, telegram, lastCheck}` |

The push payload, encrypted for the browser, is `{kind, amount, vault}`. `kind` is `transfer-queued`, `change-queued`,
`recovery-started`, `frozen`, `forced`, `collected`, `unfrozen` or `recovered`. `amount` is in US cents, or `null`.
`web/public/sw.js` turns it into words and opens `/#watch/<vault>` on a tap.

## Ringing on Telegram

A website cannot ring a phone that is asleep. An app may. So the watch page can also open a Telegram bot, with the vault's
address in the link. For money that is waiting to leave and for an alarm PIN, the bot sends a message every round, about every
20 seconds, for 10 minutes, until somebody taps "I've seen it". A payment that waits a day is said again after 1, 6, 12
and 20 hours. It stops by itself when the money is safe. `/stop` ends all alerts and forgets the chat.

It is not a phone call: Telegram does not let bots call. Its messages are free.

## What it stores

For each watched vault: its last seen state (owner and alarm public keys, freeze state and whether the alarm key made it, queued items, balance, recovery) and, per
subscriber, the push endpoint and its two browser keys, or the number of the Telegram chat, an expiry, and alerts not yet delivered. No name and no phone number. All of it is deleted on
unsubscribe or `/stop`, after 7 days without renewal, or when the push service answers 404 or 410 or the person has blocked the bot.

The mailbox carries guardian approvals during a recovery. A note is a signature for one exact request, not a key, and
the new phone checks each one itself, so a false or missing note can delay a recovery but not redirect it. Notes are
deleted after 24 hours; a box holds 8, and there are at most 300 boxes. If the service is down, the approval can be
copied by hand.

It writes no logs, and Workers observability is off so that endpoints are not traced. IP addresses are counted for
rate limiting as salted hashes held in memory, never stored.

## Deploy

Needs a Cloudflare account. Run from the repository root. The key file must be outside the repository.

```sh
node push/scripts/vapid.mjs ~/vapid.key        # prints the public key; keep it for the web build
cd push
npx wrangler deploy
npx wrangler secret put VAPID_PRIVATE_KEY < ~/vapid.key
npx wrangler secret put VAPID_SUBJECT          # a contact the push services may use: an https: or mailto: address
curl https://rob-this-vault-push.binasta.workers.dev/health     # expect "configured":true

# Optional, for ringing: make a bot with @BotFather and put its token in a file outside the repository.
npx wrangler secret put TELEGRAM_BOT_TOKEN < ~/bot.token
node scripts/telegram.mjs ~/bot.token https://rob-this-vault-push.binasta.workers.dev   # prints the bot's name for ORBIT_TELEGRAM_BOT

cd ..
npm run build                                  # after putting the address and public key in web/push.json
cd web && npx wrangler deploy
```

`ORBIT_PUSH_URL` and `ORBIT_PUSH_KEY` in the environment replace the two values in `web/push.json`. With both empty the web app is built without closed-page alerts and the watch page warns only
while it is open. A half or wrong setting stops the build. A new key pair makes browsers subscribe again the next time
their watch page is opened.

## Check it for real

```sh
npm run build && npm run test:push -w web
```

Creates a vault on testnet, turns alerts on in Google Chrome, closes the page, queues the $85 theft and waits for the
notification to come through Google's push servers. On 28 December 2026 it arrived 5 seconds after the theft was
queued from a local page, and 13 seconds from the live page; after the last change 15 seconds, and 4 after an alarm PIN
(`ALARM=1`). A check runs every 20 seconds, so expect up to about 25.

## What Chrome on Android does with an alert

Chrome on Android [scores the title and body](https://blog.google/chromium/fighting-unwanted-notifications-wi/) of every web notification on the phone, from 0 to 100. Above 90 it
shows "Possible spam" instead, and after nine of those in a week it takes the site's permission away. We found out on a real
phone: "$85 is waiting to leave. Open to stop it." scored 94, and the first alert, "You will hear about this vault even with
the page closed", 99. So an alert now says what happened, how much and when, and asks for nothing. On that phone (Chrome 159)
the main one, "$85 is waiting. It leaves in 10 minutes unless someone freezes the vault.", scores 7, and none scores above 74.
Another version of Chrome may judge differently, so the watch page also says what to tap if it happens, and it notices when
the browser has turned the alerts off.

Some phones let a browser in the background run for a few seconds only. The alert therefore needs no download: no icon.

A phone in deep sleep is a limit that no website can lift: Chrome hands alerts to Android's job scheduler, which waits until
the phone wakes. With the screen just switched off the alert showed within 2 seconds. In deep sleep, which battery saver
brings on within a minute, it showed when the phone was woken, and once not even then: Chrome keeps only the latest alert it
held, and that phone's battery manager let it out only when the next one came. So an alert that still matters is sent again,
and takes the place of the first: a payment that waits 24 hours after 1, 6, 12 and 20 hours, one that waits 10 minutes after
5 and 8, and an alarm PIN after 2, 10 and 30 minutes. It stops when the vault is frozen, or open again. Two people watching
are better than one.

## Limits

- 20 subscriptions per vault, 500 in all, 30 requests a minute per address, 4 KB per request.
- Only the push services of Google, Mozilla, Apple and Microsoft are accepted as endpoints.
- Calls from a page are accepted from the live demo and from `http://localhost`.
- One alarm sends at most 40 messages; the rest follow 20 seconds later.
- An alert the push service does not take is retried for a day.
- A new subscriber gets a place only after a first message ("Alerts are on") was accepted by its push service, so
  made-up subscriptions take none. Someone with 20 real browser profiles could still fill a vault's places before the
  real watcher subscribes; the page then says so. Nobody who already has a place can be pushed out while they renew it.
- It looks at the current state, not at history: something queued and finished entirely while the testnet could not be
  read is missed.
- A collected payment is recognised by the queue entry going and the balance falling. A deposit in the same 20 seconds
  can hide it. Tokens other than the test dollar are announced when queued, not when collected.
- Delivery depends on the browser and its push service. A phone may delay or drop it.
- 20-second checks of hundreds of vaults would exceed Cloudflare's free plan.
