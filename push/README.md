# Closed-page alerts, and the guard for hidden alarms

A Cloudflare Worker (`rob-this-vault-push`) that sends a Web Push when something happens to a watched vault, so the
watcher does not need the page open. It also watches for [alarms hidden in payments](../docs/HIDDEN-ALARM.md) and freezes
the vault before the money can leave. And it [listens to other wallets](#wallets-that-are-not-our-vaults) that hide the same alarm.
It holds no key of any vault or wallet and can never move money.

About every 20 seconds, and only while someone is subscribed or a vault is guarded, it reads the watched vaults from testnet (up to 100
ledger entries per call) and notifies on: transfer queued, rule change queued, recovery started, frozen, alarm PIN used, queued money
collected, unfrozen, and recovered. What was already true when you subscribed is not news, except money already
waiting to leave.

## Public contract

| Call | Body | Answers |
|---|---|---|
| `POST /subscribe` | `{vault, subscription, hello?, sight?}` (`hello: true` sends the first message again, as a test; `subscription` is `PushSubscription.toJSON()`; `sight` asks for hidden alarms too, and a wrong one is not commented on) | 200 `{ok, expiresAt}`; calling again renews. 400 `bad-vault`, `bad-subscription`, `bad-request`; 403 `origin`; 404 `not-a-vault`; 409 `vault-full`, `full`; 413; 429 `rate`; 502 `undeliverable`; 503 `unavailable`, `not-configured` |
| `POST /unsubscribe` | `{vault, endpoint}` | 200 `{ok}`, also when there was nothing to remove |
| `POST /guard` | `{vault, sight, freeze}`: what shows the vault's hidden alarms, and one freeze that its alarm key has signed (both base64url) | 200 `{ok}` once the network has confirmed that the freeze would work; again renews. 400 `bad-sight`, `bad-freeze`; 403 `wrong-key`, `void`; 404 `not-a-vault`; 409 `full`; 413; 503 `unavailable` |
| `GET /guard?vault=…` | | 200 `{ok, guarded}`. The phone asks before every payment. It says nothing about alarms. 503 when the network cannot be read |
| `POST /chat-code` | `{vault, sight}` | 200 `{ok, code}`: works once, within an hour, to start the Telegram bot as a helper. 403 `not-guarded` |
| `POST /mailbox/<32 hex>` | `{note}` | 200 `{ok}`. Leaves a guardian's approval for the new phone |
| `GET /mailbox/<32 hex>` | | 200 with the notes left there |
| `POST /telegram` | what Telegram sends for the bot, with its secret header | 200; 403 for anybody else |
| `GET /health` | | 200 `{ok, configured, telegram, lastCheck}` |
| `POST /calls/subscribe` | `{vault, subscription, sight, hello?, every?}` for a wallet that is no vault of ours. `vault` is its address, `G…` or `C…`, on the main network or on testnet. `every: true` also asks for what an ordinary account signs [without a PIN](../docs/HIDDEN-ALARM.md#used-without-a-pin) | 200 `{ok, expiresAt}`; calling again renews. 400 `bad-wallet`, `bad-sight`, `bad-subscription`, `bad-request`; 403 `origin`; 404 `no-wallet`; 409 `full`; 413; 429 `rate`; 502 `undeliverable`; 503 `unavailable`, `not-configured` |
| `POST /calls/unsubscribe` | `{vault, endpoint}` | 200 `{ok}`, also when there was nothing to remove |
| `GET /calls/health` | | 200 `{ok, configured, lastCheck}` |

The push payload, encrypted for the browser, is `{kind, amount, vault}`. `kind` is `transfer-queued`, `change-queued`,
`recovery-started`, `frozen`, `forced`, `hidden-alarm`, `collected`, `unfrozen` or `recovered`, and for other wallets `listening` or `call`. `amount` is in US cents, or `null`.
`web/public/sw.js` turns it into words and opens `/#watch/<vault>` on a tap.

## Guarding a vault

After the alarm PIN the payment itself carries an alarm that only somebody with the vault's *sight* can see. For a guarded vault
this service looks for it in every payment, tells those who have shown it the same sight, and nobody else, and sends the
signed freeze an hour before the money can leave, or with a quarter of the time left, if that is shorter. The payment also says
where the phone is, but that takes the vault's alarm key, which this service never gets: its message sends the helper to the vault's page.

- It checks that the sight and the freeze come from the vault's own alarm key, and tries the freeze out on the network, before it says yes.
- The freeze works for that vault only, and is void once the vault has been frozen and opened again.
- A phone that cannot reach this service goes by its last yes for a day. So it says yes only while its guard has at least a day left, and "unavailable" when it cannot read the network.
- A guard ends after 7 days in which no phone has asked about it, two days before the signed freeze runs out (it is good for 90 days), or when the vault gets a new alarm key.
- Signing happens on the phone. One post-quantum signature took us up to 26 ms of computing, and the free plan promises 10 ms for a request.

`npx tsx push/test/live-guard.ts`, from the repository root, tries it on testnet with two real vaults, in about nine minutes. On 29 December 2026 the freeze went out 4 ledgers after its
time, 26 ledgers before the first payment could leave, with 5 requests; the other vault, which had paid the same with the everyday PIN, was left alone.

## Wallets that are not our vaults

Any wallet can hide [the same alarm](../docs/HIDDEN-ALARM.md), an ordinary account or a smart wallet of any maker. Its helper opens
[a page of ours](../docs/HIDDEN-ALARM.md#the-helpers-side-for-any-wallet) and turns the alerts on. From then on this service reads what the wallet sends, every 20 seconds, and
tells each helper what the sight that they gave shows: "A payment calls for help". It says it again after 2, 10 and 30 minutes.
Who asked for it also gets "Used without a PIN" when an ordinary account signed something that nobody typed a PIN for. That is said once, at most every 10 minutes, and never in the place of a call for help.

- It cannot freeze anything there, and it cannot read the place.
- Such a wallet does not publish which alarm key it has. So nobody can tell here that a sight is wrong, and with a wrong one nothing is ever heard.
- It is a second Durable Object, with its own storage and its own share of requests, so that nothing here can hold up the guard of a vault ([calls.ts](src/calls.ts)).

`npm run build && npm run test:calls -w web`, from the repository root, tries it with a new account on testnet, in about two minutes. With `SMART=1` it is a smart wallet.
On 31 December 2026, with this service online and the helper's page closed, the payment after the everyday PIN brought nothing. The alert for the other one came after
0, 4, 7, 11 and 16 seconds for an ordinary account, and after 2, 9, 18 and 19 seconds for a smart wallet.

## Ringing on Telegram

A website cannot ring a phone that is asleep. An app may. So the watch page can also open a Telegram bot, with the vault's
address in the link. For money that is waiting to leave and for an alarm PIN, the bot sends a message every round, about every
20 seconds, for 10 minutes, until somebody taps "I've seen it". A payment that waits a day is said again after 1, 6, 12
and 20 hours. It stops by itself when the money is safe. `/stop` ends all alerts and forgets the chat.

It is not a phone call: Telegram does not let bots call. Its messages are free.

## What it stores

For each watched vault: its last seen state (owner and alarm public keys, freeze state and whether the alarm key made it, queued items, balance, recovery) and, per
subscriber, the push endpoint and its two browser keys, or the number of the Telegram chat, the sight if they gave one, an expiry, and alerts not yet delivered. For a guarded vault also its sight, the signed freeze, how
far its payments have been searched, and an alarm that is open. For any other wallet: which network it is on, how far it has been read, and per helper
the push endpoint with its two keys, the sight, an expiry, and a call that has to be said again. No name and no phone number. A subscriber is deleted on
unsubscribe or `/stop`, after 7 days without renewal, or when the push service answers 404 or 410 ([not in the first minute](#what-googles-push-service-says-of-a-new-browser)) or the person has blocked the bot.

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
cd web && npx wrangler pages deploy            # and allow the page's address in push/src/validate.ts
```

`ORBIT_PUSH_URL` and `ORBIT_PUSH_KEY` in the environment replace the two values in `web/push.json`. With both empty the web app is built without closed-page alerts and the watch page warns only
while it is open. A half or wrong setting stops the build. A new key pair makes browsers subscribe again the next time
their watch page is opened.

## Run it here

```sh
node push/scripts/vapid.mjs ~/local.key          # prints a public key
cd push && npx wrangler dev --port 8787 --var VAPID_SUBJECT:https://example.org --var "VAPID_PRIVATE_KEY:$(cat ~/local.key)"
```

In another terminal, from the repository root: `ORBIT_PUSH_KEY=<that public key> npm run build`, then any test below with `SERVICE=http://localhost:8787`.

## Check it for real

```sh
npm run build && npm run test:push -w web
```

Creates a vault on testnet, turns alerts on in Google Chrome, closes the page, queues the $85 theft and waits for the
notification to come through Google's push servers. On 28 December 2026 it arrived 5 seconds after the theft was
queued from a local page, and 13 seconds from the live page. On 29 December, with this service running on our own computer: 12 seconds,
17 for an alarm that was hidden in a payment (`ALARM=hidden`), and 14 for an alarm PIN on a vault that nobody guarded (`ALARM=public`).
A check runs every 20 seconds, so expect up to about 25.

## What Google's push service says of a new browser

We signed 46 browsers up and sent each of them a message at once. To 9 of the messages Google's push service answered "410, push
subscription has unsubscribed or expired", and went on doing so for up to 10 seconds. Once it even took a message, and then refused two of the next three. So:

- The page asks again for 24 seconds when the first message was refused, before it says that alerts are not on.
- A browser that has asked for its alerts within the last minute is not forgotten when the push service calls it gone. The alert is tried again 20 seconds later.

## What Chrome on Android does with an alert

Chrome on Android [scores the title and body](https://blog.google/chromium/fighting-unwanted-notifications-wi/) of every web notification on the phone, from 0 to 100. Above 90 it
shows "Possible spam" instead, and after nine of those in a week it takes the site's permission away. We found out on a real
phone: "$85 is waiting to leave. Open to stop it." scored 94, and the first alert, "You will hear about this vault even with
the page closed", 99. So an alert now says what happened, how much and when, and asks for nothing. On that phone (Chrome 159)
the main one, "$85 is waiting. It leaves in 10 minutes unless someone freezes the vault.", scores 7, and none scores above 74.
Another version of Chrome may judge differently, so the watch page also says what to tap if it happens, and it notices when
the browser has turned the alerts off.

Two alerts at the same moment can cost one of them. Chrome [plans every push as the same job](https://chromium.googlesource.com/chromium/src/+/main/chrome/android/java/src/org/chromium/chrome/browser/services/gcm/ChromeGcmListenerServiceImpl.java), and
Android [lets a new job replace a waiting one with the same number, and stops a running one](https://developer.android.com/reference/android/app/job/JobScheduler#schedule(android.app.job.JobInfo)). On 30 December that took the alarm from
a real phone: it was sent 0.1 seconds apart from "Money is leaving", which was shown, and the alarm came two minutes later, with its reminder. So a browser
now gets one message at a time, the call for help first, and the next one about 8 seconds later at the earliest.

Some phones let a browser in the background run for a few seconds only. The alert therefore needs no download: no icon.

A phone in deep sleep is a limit that no website can lift: Chrome hands alerts to Android's job scheduler, which waits until
the phone wakes. With the screen just switched off the alert showed within 2 seconds. In deep sleep, which battery saver
brings on within a minute, it showed when the phone was woken, and once not even then: Chrome keeps only the latest alert it
held, and that phone's battery manager let it out only when the next one came. So an alert that still matters is sent again,
and takes the place of the first: a payment that waits 24 hours after 1, 6, 12 and 20 hours, one that waits 10 minutes after
5 and 8, and an alarm PIN after 2, 10 and 30 minutes. It stops when the vault is frozen, or open again. Two people watching
are better than one.

## Limits

- 20 subscriptions per vault, 500 in all, 20 vaults per browser or chat, 200 guarded vaults, 30 requests a minute per address, 4 KB per request (12 KB for a signed freeze).
- One round freezes one vault, or searches at most 3 for hidden alarms. What does not fit is done 20 seconds later.
- Other wallets: 60 at most, with 20 helpers each, and 10 wallets per browser. A round asks the network about them 30 times at most, and Horizon 15 times. A wallet
  that has sent nothing takes one of those, so with all 60 places taken each still has its turn within a minute and a half, and with up
  to 15 taken every 20 seconds. Only calls that come after the alerts were turned on are told.
- Somebody who floods a wallet can delay its alert. An ordinary account's payments are read 200 at a time: in our test, a call behind 2,500 tiny
  ones is told in the same round. A smart wallet's are read one by one, at most 24 in a round. The other wallets get their turn first.
- The limit per browser stops one browser from taking every place. It does not stop somebody who makes up many.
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
- With every place taken it still fits Cloudflare's free plan, because a round asks at most 45 times. More places mean more rounds or a bigger plan.
