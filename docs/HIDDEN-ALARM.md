# The payment is the alarm

How this wallet calls for help and says where you are, without anybody noticing. It needs no contract of ours and no transaction of its own, and it puts nothing on the ledger that was not there before. Any smart wallet on Stellar can do the same, and [any ordinary account](#in-an-ordinary-account) too.

## In three steps

1. Every payment by a smart wallet on Stellar carries a random number, so that it cannot be used twice. Nobody checks how it was picked.
2. After the alarm PIN, the phone puts a call for help and its place into that number, encrypted. It still looks random.
3. Your sister's phone has the key. It reads the public ledger, finds the call, and shows her where you are.

The robber sees an ordinary payment, on the screen and on the ledger. **Whoever stops the alarm stops the payment too**, because they are the same thing. It stays on the ledger as long as the payment does.

## Why not simply send a message?

An alarm PIN hides the alarm on the screen. On a public ledger that is only half of it. If the alarm freezes the wallet, opens another wallet or sends a signal of its own, then anyone who looks up the address sees that something happened, including the robber or a friend of theirs with a second phone. A text message can be blocked, and it stays in the phone that the robber is holding.

## The number

Its 64 bits, from the first to the last:

| Bits | What they say | Who can read them |
|---|---|---|
| 25 | *This is a call for help.* | Whoever has the **sight**: the helpers and the alert service |
| 39 | *The phone is here.* | Only who has the **alarm key**: the helpers |

Everybody else sees 64 random bits. All integers are big-endian. `HMAC` is HMAC-SHA256, and XDR is Stellar's own encoding.

```
sight     = HMAC(alarm key, "rob-this-vault:hidden-alarm:v2:sight")
place key = HMAC(alarm key, "rob-this-vault:hidden-alarm:v2:place")
payment   = network ‖ address ‖ expiry ‖ call
hidden    = place XOR the first 39 bits of HMAC(place key, spare ‖ payment)
mark      = the first 25 bits of HMAC(sight, spare ‖ payment ‖ hidden as 8 bytes)
number    = mark ‖ hidden, read as a signed integer
```

| Part | Bytes | What it is |
|---|---|---|
| alarm key | 32 | A random secret, made with the wallet. Here it is also the seed of a key that can freeze the vault and do nothing else |
| network | 32 | SHA-256 of the network passphrase |
| address | 36 for a contract | The wallet, as an XDR `SCAddress` |
| expiry | 4 | `signature_expiration_ledger` of the same authorization |
| call | any | The XDR `SorobanAuthorizedInvocation` that is being signed |
| spare | 4 | 0. For the same payment again in the same ledger 1, then 2, then 3, each only once: two places under one mask would show how far apart they are. After that any random number, so that the phone does not look different |

The place has three parts, from the first bit to the last:

| Bits | What it is |
|---|---|
| 2 | How sure the phone is: 0 within 100 metres, 1 within 1 km, 2 within 10 km, 3 it does not know |
| 18 | Latitude: ⌊(latitude + 90) ÷ 180 × 2¹⁸⌋ |
| 19 | Longitude: ⌊(longitude + 180) ÷ 360 × 2¹⁹⌋ |

That cuts the world into cells of 76 by 76 metres at the equator, narrower towards the poles. The middle of a cell is never more than 54 metres away, and these 54 metres are counted in before the phone says how sure it is.

To look for an alarm, read the authorization entries of the wallet's transactions and work out the mark for `spare` 0 to 3. If one fits, it is an alarm, and the same XOR gives the place. A random number fits by chance about once in 8 million payments (4 in 2²⁵), so a false alarm is possible, and rare.

Read every kind of entry that Stellar has, because an alarm in one that you cannot read is an alarm that nobody hears. Two are easy to miss: a payment to a customer of an exchange, whose address has a number in it (`M…`), and since Protocol 27 an entry that a delegate signs. Our reader knows them all, and [a test holds it against Stellar's SDK](TESTING.md).

The same in Python, which a test runs against the TypeScript ([hidden-alarm.test.ts](../sdk/test/hidden-alarm.test.ts)):

```python
import hmac, math

def mac(key, *parts): return hmac.new(key, b"".join(parts), "sha256").digest()
def first(bits, digest): return int.from_bytes(digest[:8], "big") >> (64 - bits)

def pack(latitude, longitude, within):  # within: metres, or None if the phone does not know
    sure = next((i for i, metres in enumerate([100, 1000, 10000]) if within is not None and within + 54 <= metres), 3)
    if sure == 3: return 3 << 37
    row = min(math.floor((latitude + 90) / 180 * 2**18), 2**18 - 1)
    return sure << 37 | row << 19 | math.floor((longitude + 180) / 360 * 2**19) % 2**19

def number(alarm_key, payment, place, spare=0):
    label, nth = b"rob-this-vault:hidden-alarm:v2:", spare.to_bytes(4, "big")
    hidden = pack(*place) ^ first(39, mac(mac(alarm_key, label + b"place"), nth, payment))
    mark = first(25, mac(mac(alarm_key, label + b"sight"), nth, payment, hidden.to_bytes(8, "big")))
    return int.from_bytes((mark << 39 | hidden).to_bytes(8, "big"), "big", signed=True)
```

An example to test against: alarm key `00 01 02 … 1f`, Stellar testnet, vault `CACQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQLC2U`, expiry 6500100, a phone at -1.2894, 36.8172 within 20 metres (Uhuru Park in Nairobi), and `queue_transfer` of 850000000 with this call in hex:

```
000000000000000105050505050505050505050505050505050505050505050505050505050505050000000e71756575655f7472616e7366657200000000000300000012000000010606060606060606060606060606060606060606060606060606060606060606000000120000000107070707070707070707070707070707070707070707070707070707070707070000000a00000000000000000000000032a9f88000000000
```

| | |
|---|---|
| sight | `f6dcbe90f0936a216d8b98d0722fe4a29a752ff9f7626aa284d454867757dd8c` |
| at the park, spare 0 | 4394311937941071391 |
| at the park, spare 1 | -5665472985839682101 |
| no place, spare 0 | -2771607116293032083 |

The code is [hidden-alarm.ts](../sdk/src/hidden-alarm.ts) and [place.ts](../sdk/src/place.ts), about 270 lines with comments. In the library: `alarmNumbers`, `alarmSight`, `carriesAlarm`, `fromAccount`, `placeIn`, `readKey` and `signedBy`. For a wallet whose authorization entries another library makes: `hideAlarm`, or `alarmNonce` if that library asks for the number. For the helper: `listenForCalls`. Two examples do it in wallets made with Stellar's own kits, the [Smart Account Kit](../examples/smart-account-kit) and [Passkey Kit](../examples/passkey-kit), as the kits are. A third does it in [an ordinary account](../examples/ordinary-account), and a fourth puts it into [an app that asks other people's wallets to sign](../examples/wallets-kit).

## In an ordinary account

Most accounts on Stellar have no contract: [10.7 million of them are active](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived), as Stellar counts. A payment by one of them carries no such number. But its address has room for one. An address with a number in it begins with M instead of G. They were [made for exchanges](https://developers.stellar.org/docs/build/guides/transactions/pooled-accounts-muxed-accounts-memos), which keep the money of many customers in one account and tell them apart by that number. The network leaves it alone, and it may also stand in the address that a payment *comes from*.

So the wallet sends every payment from its M address: with a random number after the everyday PIN, and with the alarm after the other one. It has the same 64 bits, made in the same way. Only `payment` is put together from other parts:

| Part | Bytes | What it is |
|---|---|---|
| address | 40 | The account, as an XDR `SCAddress` |
| expiry | 4 | 0 |
| call | 8 | The sequence number of the transaction. An account never uses one twice |

For the alarm key above, the account `GACQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKG7N` on testnet, sequence number 28043572347404289 and the same park, the number is **4852185434951488621**, read as an unsigned integer. To look for an alarm, read the account's transactions: in Horizon the number is `account_muxed_id`.

- **It costs nothing more.** The fee is the usual 0.00001 XLM. Whoever sends money back to the M address sends it to the same account.
- **It gives away the app, not the PIN.** Hardly anybody sends from such an address today: of 5,000 transactions in a row on the main network, on 30 December 2026, five did, all from the same account. So a robber who knows this page knows that the wallet may have an alarm PIN, and the contract of our vault tells them that too. Which PIN was typed, neither shows.
- **The money is gone.** An ordinary account has no limit and no wait. What arrives is the call for help, and the place.
- **The wallet does not have to know.** A page that prepares the payment can put the number in, and the wallet signs it. [Our page](https://rob-this-vault.blackcat.co.ke/#send) does that, for XLM and USDC, on the main network and on testnet ([send.ts](../sdk/src/send.ts)). [Stellar's own browser wallet](../examples/varial#as-it-is) signed for it as it is, on testnet, and showed the same window with and without the call.
- **An app can do it for any wallet.** [`withAlarm`](../sdk/src/with-alarm.ts) puts a PIN in front of a wallet that an app asks to sign, and the number into what it asks. It changes the sender's address and no other byte: we compare that with Stellar's SDK, for 1,000 random transactions of every kind that an account can send by itself ([the test](../sdk/compare/compare.test.ts)). [Three wallets](../examples/wallets-kit#tried-with-three-wallets) signed that way.
- **Not in contract calls.** There [the network refuses an M address](https://developers.stellar.org/docs/build/guides/transactions/pooled-accounts-muxed-accounts-memos) as the sender. They have the number of the authorization.

[The example](../examples/ordinary-account) does it with nothing but Stellar's own SDK. With [our patch](../examples/varial#with-the-patch), Stellar's own browser wallet has an alarm password that does the same for payments made in the wallet.

### Used without a PIN

A robber can say "not on that page, open your wallet and pay there". Then there is no PIN of ours to type, and no alarm. But both of our PINs leave a number in the sender's address, and a wallet that pays by itself leaves none. So the helper's page lists, for an ordinary account, everything that the account signed and that has no such number. That is no call for help. It says that nobody typed a PIN, and the helper has to ask whether it was the owner. It is also how they learn that somebody has the phone or the secret words, and pays without the owner.

It needs nothing from the wallet: the account can be any one on the main network or on testnet. Whoever signed is read from the end of the transaction, where the last four bytes of each key stand in front of its signature ([signed.ts](../sdk/src/signed.ts)). So it also finds what the account signed in somebody else's transaction, or with somebody else paying the fee.

- **It counts from the first time that the helper opens the page.** What was signed before that is in the list, and raises no question.
- **It is quiet where the owner does not want it.** Somebody who often pays in the wallet itself can have it switched off, on the helper's page. The list stays.
- **A contract call always shows here,** because the network allows no number there. So does what the account signs in another app.
- **What gets past it.** A permission that somebody else sends in for the account: it is inside another person's transaction and has a number of its own, which every wallet picks at random. And whoever has the secret words *and* knows this project can write a number by hand. It then looks like a payment with the usual PIN.
- **A smart wallet does not show it.** All its payments have a number, with a PIN and without.

Checked on three real payments that one of our accounts made on the main network on 1 January 2027: [once without our page](https://stellar.expert/explorer/public/tx/ff354c63543b4cbba1994bcf983c97db9416352f69ffe0658d1669556922babe), to open the other account, once with the PIN and once with the alarm PIN. Only the first is in the list, and `./demo.sh verify` looks that up. On testnet [a live test](../web/test/live-send.ts) pays in all three ways. Her page showed the payment without a PIN 7 and 8 seconds later. With the page closed, the alert came after 19 seconds, in the one time that we tried.

## The helper's side, for any wallet

Whoever puts the alarm into a wallet does not have to build the other half. The wallet shows its owner one link to give to a helper:

```
https://rob-this-vault.blackcat.co.ke/#watch/<address>/<alarm key>
```

The address is that of an ordinary account or of a smart wallet, on the main network or on testnet. The key has 43 characters (base64url) or 64 (hex). What stands behind the `#` stays in the browser: no server gets it.

- **The page** reads what the wallet sends, every 10 seconds, and says which payment calls for help, and from where ([calls.ts](../sdk/src/calls.ts)). For an ordinary account it asks Horizon. For a smart wallet it reads the events of the tokens that it sends, whatever tokens those are. If the wallet has [the latch](LATCH.md), a payment that has to wait calls for help as soon as it is announced. It begins three days back, for a helper who was away, and says "No call for help" only when it has read everything up to now.
- **When the page is closed,** [our alert service](../push/README.md#wallets-that-are-not-our-vaults) listens for whoever asked it to. It gets the address and the sight and not the key, so its alert says that there is a call, and not from where. Ours is small: 60 such wallets, with 20 helpers each. A wallet with more people runs its own copy, on whatever plan it needs.
- **Without our page and our service,** `./demo.sh watch` in this repository does the same in a terminal, and `listenForCalls` from the library does it in an app of your own.

We tried it on testnet with the page closed, five times with an ordinary account and four times with a smart wallet. After the everyday PIN nothing came. After the alarm PIN the alert came every time, within 20 seconds of the payment (`npm run test:calls -w web`, and the same with `SMART=1`). The three examples, [an ordinary account](../examples/ordinary-account) and a wallet made with [each](../examples/smart-account-kit) [of](../examples/passkey-kit) Stellar's kits, print such a link for the wallet that they have just made. Our call [on the main network](DEPLOYMENT.md#a-hidden-alarm-on-the-main-network) is of 30 December 2026, so the page stops finding it on 2 January. `./demo.sh verify` always reads it.

- **Nobody can stop the payment from there.** What the helper gets is the call, and the place. Only a wallet with the latch makes money wait, and whoever has its paper code can freeze it.
- **Try it once together, with a very small payment.** Our vault publishes the public half of its alarm key, so a wrong link is noticed. Other wallets publish nothing of the kind, and with a wrong key everything stays silent.
- **Somebody can make it slower, not silent.** Everybody can send an account a thousand tiny payments, and a contract of their own can pretend that a smart wallet pays with it. Those stand in the same lists, so the reader goes through all of them. On testnet, 50 tiny payments sent after a call did not hide it.
- **Only payments that went through.** A payment of a smart wallet that fails on the ledger leaves no event, so the helper does not hear its call. That takes money that is gone, or a limit that was reached, between the wallet's own check and the ledger. For an ordinary account the failed ones are heard too. A smart wallet's calls to contracts that move no token are not looked at, except for the latch's announcements.

## Where the phone is

- **It looks with either PIN.** The phone asks for its place before every payment, or the question itself would give the alarm away. After the everyday PIN the place is thrown away. It is kept nowhere.
- **It never asks for permission in front of a robber.** The browser's question comes when the vault is made. If the permission is gone later, or the phone's location is switched off, nothing shows on the screen and the alarm goes without a place.
- **It does not wait long.** It starts to look when the PIN pad opens and waits 2.5 seconds at most after the PIN. A place from the last 15 seconds counts as now. An older one is given with a wider circle, and after ten minutes not at all.
- **Our alert service cannot read it.** It gets the sight, and the place needs the alarm key. The message it sends says that the vault's page shows where.
- **Each payment brings a new place.** If they take you to another part of town and make you pay again, the helper's page shows both places and the times.

## Who watches, and when the vault is frozen

An alarm that nobody reads is worse than one that everybody sees. So the phone hides it only while somebody watches.

1. When the vault is made, the phone gives the alarm key to a person the owner trusts, as a link. It keeps no open copy: after that only the alarm PIN opens it.
2. [Our alert service](../push) does not get the key. It gets the sight and **one freeze that the alarm key has signed already**, for this vault and nothing else. All 64 bits of that freeze's number are the start of `HMAC(sight, "freeze" ‖ payment)`, so the service can be sure that the two belong together. It tries the freeze out on the network before it agrees to watch. The freeze is good for 90 days. It is void once the vault has been frozen and opened again, and then the helper's page signs a new one.
3. Before every payment, with either PIN, the phone asks the service whether it is watching this vault. The answer says nothing about alarms.
4. **Yes:** the payment is made as always, and after the alarm PIN its number carries the alarm. **No:** the alarm PIN freezes the vault at once, where everyone can see it, and the phone shows the same screen as before. The number of that freeze carries the place, which still only a helper can read.
5. **No answer in three seconds:** a yes from the last day still counts. Otherwise a robber could put the phone on a network that blocks the service, and look for the freeze. Keeping the phone from asking does not keep the service from seeing the alarm, because the service reads the ledger and not the phone. The day is counted in ledgers, as a robber can also change the phone's clock.
6. If the payment does not go through, for example because the fingerprint was refused, nothing carried the alarm, so the phone freezes the vault then. It is the same when the phone turns the payment away: five are waiting already, it is more than the savings, or the network does not answer.
7. The service looks at a guarded vault about every 20 seconds. When it finds an alarm it tells the people who have shown it the sight, and nobody else.
8. It freezes the vault as late as is safe: an hour before the first waiting payment can leave, or a quarter of the time that is left, if that is shorter. If nothing waits, it freezes before the daily limit starts again. Freezing throws away everything that waits.

A helper can freeze it earlier with one tap. And two things freeze it in time when our service does not:

- the helper's page, as long as it is open. It waits until the service is 40 seconds late;
- `npx rob-this-vault watch`, on any computer that stays on. It asks for the helper's link, reads the ledger itself and freezes the vault with the key from the link ([keep-watch.ts](../sdk/src/keep-watch.ts)). It works without our service.

## What was checked

- **With the key, all of them; without it, no better than chance.** 36 vaults on testnet were told 180 times to send $85, with either PIN in random order. Each phone stayed in one of twelve parks and squares, from Reykjavík to Melbourne. The recorded payments, and the keys to check them with, are in [testnet-demands.json](../testnet-demands.json). With the keys all 180 are told apart, and every alarm names the right place. A program without them had the seconds before each answer and 780 things about each transaction. It learned from 35 vaults, guessed on the last, and was right 109 times. With the answers swapped at random it is right 56 to 115 times, so it found nothing. We made the recordings in three rounds of 60. In the second round alone the program was right 45 times, one more than swapped answers give. But the best rule of that round was right only 33 and 34 times of 60 in the other two, so that was chance. We also planted clues to see what the program would miss: one that is right in 75 of 100 payments was found every time, weaker ones not always. `./demo.sh verify` works it out again.
- **On the main network.** A wallet that runs the unchanged program of Stellar's Smart Account Kit paid the same amount to the same address twice, once with a hidden alarm. [Both payments, and the key to read them](DEPLOYMENT.md#a-hidden-alarm-on-the-main-network). A vault of ours was robbed there too, [with one demand under each PIN](DEPLOYMENT.md#robbed-on-the-main-network).
- **In other makers' wallets.** The twelve programs that most smart wallets on the main network run, each with one ordinary payment and one that calls for help: [all of them](DEPLOYMENT.md#the-alarm-in-other-wallets), on testnet, byte for byte the same programs.
- **The phone.** Every change of its screen, its pixels, the fingerprint prompts and the questions it asks are compared between the two PINs ([forced.test.ts](../web/test/forced.test.ts)), and 60 random sets of demands leave the same ledger behind apart from the numbers ([forced.test.ts](../sdk/test/forced.test.ts)).
- **The freeze.** `npx tsx push/test/live-guard.ts` makes two real vaults on testnet and waits until the service has frozen the right one in time (about nine minutes). On 29 December 2026 it did so 26 ledgers, about two minutes, before the first payment could leave.

## What it cannot do

- **It does not hide the freeze.** From then on everyone can see that the alarm key was used. The cover is there for the time the robber is.
- **It needs a watcher who works.** If the service says yes and then fails for the rest of the wait, and no helper has the page or the command running, the payment leaves. Freezing at once has no such gap, but everyone sees it. We chose the hidden one because the wait of a real vault leaves about 23 hours to notice and repair a service, and none to undo that a robber has noticed an alarm.
- **It does not hold against somebody who takes the phone apart.** There are only 10,000 PINs. Whoever copies the phone's storage can try them all, gets the alarm key, and can then see on the ledger whether it was used, and where.
- **Our service is trusted with a little.** It could freeze a vault it guards without a reason, once, or tell somebody about an alarm. It has no key and could never move money, and the owner opens a frozen vault with the phone and the recovery card.
- **It says where the phone is, not where you are.** If they leave with the phone, the place goes with them. Indoors it can be off by more than it says.
- **The helper's link is a secret.** Whoever has it sees every alarm of that vault and its place, old ones too. Show it as a code from screen to screen, or delete the message afterwards: a robber may read the chats on the phone.
- **It says that the alarm PIN was used, not why.** It can be shown to others later, for example to the police, but it does not prove that there was a robber.

## Doing the same in another wallet

It works for every Soroban smart account whose signer picks the nonce, whatever its contract: the network hands the contract a hash of what was signed, and never the number itself. [Ordinary accounts](#in-an-ordinary-account) have the number in their address.

1. Make the random numbers of ordinary payments in the same range, over all 64 bits with the sign. If yours are never negative, make these so too, or the sign gives alarms away.
2. After the alarm PIN, use `alarmNumbers` in place of the random number, and change nothing else: same call, same expiry, same fee. Ask for the place with either PIN.
3. Have somebody look, and something worth doing when they find an alarm. Without a limit and a wait in the wallet the money is gone before anyone can help.

## Where the idea comes from

Hiding a message in a number that has to look random is old: Gustavus Simmons described such *subliminal channels* in signatures in 1983. Research on people who are forced to hand over their keys has taken it up again as [anamorphic encryption](https://eprint.iacr.org/2022/639.pdf) (2022) and [anamorphic signatures](https://eprint.iacr.org/2023/356) (2023). The rules for a PIN under threat follow [Panic Passwords](https://www.usenix.org/legacy/events/hotsec08/tech/full_papers/clark/clark_html/) (2008). Phone apps that send a text message with the place after a second PIN exist. On 29 to 31 December 2026 we looked for a wallet that calls for help inside the payment, with or without a place, on the web, in public requests to wallets and in the repositories of this hackathon that we could find, and found none.

The closest three:

- [Wallert](https://github.com/rmdls2b/wallert) (since February 2026) watches one wallet on Ethereum and writes to your contacts as soon as anything leaves it. There every payment is an alarm. So it takes a second wallet that the robber has to believe, it says no place, and that money is gone.
- [A request to Ledger](https://github.com/LedgerHQ/ledger-live/issues/11314) (August 2025) describes a wallet that sends a silent alert with the phone's place when somebody wants money sent to a stranger. We found no such app.
- [Zignal](https://github.com/Zkignal/zignal) (since October 2026) is a messenger on Zcash. Each message travels inside a payment, in a note that the chain keeps secret. It has a PIN for threats, too: that one opens a decoy and tells nobody. On Stellar everybody can read all of a payment, so there the message has to look like something else.
