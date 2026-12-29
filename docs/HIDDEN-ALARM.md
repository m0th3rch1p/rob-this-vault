# The payment is the alarm

How this wallet calls for help without anybody noticing, and what another wallet needs to do the same. It needs no contract of ours, no new transaction, and nothing on the ledger that was not there before.

## The problem

An alarm PIN hides the alarm on the screen. On a public ledger that is only half of it. If the alarm freezes the wallet, opens another wallet or sends a signal of its own, then anyone who looks up the address sees that something happened, including the robber or a friend of theirs with a second phone.

## The idea

A smart wallet on Stellar signs each payment together with a 64-bit number, the *nonce*. The network only wants it to be a number that this wallet has not used before, so wallets pick it at random. Nobody checks how it was picked.

After the alarm PIN, the phone does not pick it. It works it out from a secret key and from the payment itself. To anybody without the key it is one more random number. Whoever has the key works out the same number, sees that it matches, and knows.

So the alarm needs no message of its own. **Whoever stops the alarm stops the payment too.** It stays on the ledger as long as the payment does.

## The number

All integers are big-endian. `HMAC` is HMAC-SHA256. XDR is Stellar's own encoding.

```
sight  = HMAC(alarm key, "rob-this-vault:hidden-alarm:v1")
number = the first 8 bytes, read as a signed integer, of
         HMAC(sight, spare ‖ network ‖ address ‖ expiry ‖ payment)
```

| Part | Bytes | What it is |
|---|---|---|
| alarm key | 32 | A random secret, made with the wallet. Here it is also the seed of a key that can freeze the vault and do nothing else |
| spare | 4 | 0. If this phone has used the number already, 1, then 2, and so on up to 7. After that, any random number, so that the phone does not look different |
| network | 32 | SHA-256 of the network passphrase |
| address | 36 for a contract | The wallet, as an XDR `SCAddress` |
| expiry | 4 | `signature_expiration_ledger` of the same authorization |
| payment | any | The XDR `SorobanAuthorizedInvocation` that is being signed |

To look for an alarm, read the authorization entries of the wallet's transactions and work out the number for `spare` 0 to 7. A random number matches by chance about once in 2 × 10¹⁸ payments.

Two secrets come out of this, on purpose. The *alarm key* can freeze the vault. The *sight* is made from it and cannot be turned back, so it can be given to somebody who should only see the alarms.

An example to test against: alarm key `00 01 02 … 1f`, Stellar testnet, vault `CACQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQLC2U`, expiry 6500100, and `queue_transfer` of 850000000 with this payment in hex:

```
000000000000000105050505050505050505050505050505050505050505050505050505050505050000000e71756575655f7472616e7366657200000000000300000012000000010606060606060606060606060606060606060606060606060606060606060606000000120000000107070707070707070707070707070707070707070707070707070707070707070000000a00000000000000000000000032a9f88000000000
```

| | |
|---|---|
| sight | `0b3e6812ea62d33f0c5ae40f2b3402a70ab1a5e47191cbab9372fa40fb6ede20` |
| spare 0 | -3692499806942845997 |
| spare 1 | 9074213302933948762 |
| spare 2 | -8680910822747492615 |
| spare 3 | -2624631146253813314 |

The code is [hidden-alarm.ts](../sdk/src/hidden-alarm.ts), about 130 lines with comments. In the npm package: `alarmSight`, `hiddenNonce`, `carriesAlarm`, `signedBy`, and `hideAlarm` for a wallet whose authorization entries another library makes. [An example](../examples/smart-account-kit) does it in a wallet made with Stellar's Smart Account Kit.

## Who watches, and when the vault is frozen

An alarm that nobody reads is worse than one that everybody sees. So the phone hides it only while somebody watches.

1. When the vault is made, the phone gives the alarm key to a person the owner trusts, as a link. It keeps no open copy: after that only the alarm PIN opens it.
2. [Our alert service](../push) does not get the key. It gets the sight and **one freeze that the alarm key has signed already**, for this vault and nothing else. It tries the freeze out on the network before it agrees to watch. The freeze is good for 90 days. It is void once the vault has been frozen and opened again, and then the helper's page signs a new one.
3. Before every payment, with either PIN, the phone asks the service whether it is watching this vault. The answer says nothing about alarms.
4. **Yes:** the payment is made as always, and after the alarm PIN its number carries the alarm. **No:** the alarm PIN freezes the vault at once, where everyone can see it, and the phone shows the same screen as before.
5. **No answer in three seconds:** a yes from the last day still counts. Otherwise a robber could put the phone on a network that blocks the service, and look for the freeze. Keeping the phone from asking does not keep the service from seeing the alarm, because the service reads the ledger and not the phone. The day is counted in ledgers, as a robber can also change the phone's clock.
6. If the payment does not go through, for example because the fingerprint was refused, nothing carried the alarm, so the phone freezes the vault then.
7. The service looks at a guarded vault about every 20 seconds. When it finds an alarm it tells the people who have shown it the sight, and nobody else.
8. It freezes the vault as late as is safe: an hour before the first waiting payment can leave, or a quarter of the time that is left, if that is shorter. If nothing waits, it freezes before the daily limit starts again. Freezing throws away everything that waits.

A helper can freeze it earlier with one tap. And two things freeze it in time when our service does not:

- the helper's page, as long as it is open. It waits until the service is 40 seconds late;
- `npx rob-this-vault watch`, on any computer that stays on. It asks for the helper's link, reads the ledger itself and freezes the vault with the key from the link ([keep-watch.ts](../sdk/src/keep-watch.ts)). It works without our service.

## What was checked

- **With the key, all of them; without it, no better than chance.** Twelve vaults on testnet were told 60 times to send $85, with either PIN in random order. The recorded payments, and the keys to check them with, are in [testnet-demands.json](../testnet-demands.json). With the keys all 60 are told apart. A program without them had the seconds before each answer and 780 things about each transaction. It learned from eleven vaults, guessed on the twelfth, and was right 21 times. With the answers swapped at random it is right 18 to 44 times, so it found nothing. We also planted clues to see what the program would miss: one that is right in 85 of 100 payments was found every time, weaker ones not always. `./demo.sh verify` works it out again.
- **The phone.** Every change of its screen, its pixels, the fingerprint prompts and the questions it asks are compared between the two PINs ([forced.test.ts](../web/test/forced.test.ts)), and 60 random sets of demands leave the same ledger behind apart from the numbers ([forced.test.ts](../sdk/test/forced.test.ts)).
- **The freeze.** `npx tsx push/test/live-guard.ts` makes two real vaults on testnet and waits until the service has frozen the right one in time (about nine minutes). On 29 December 2026 it did so 26 ledgers, about two minutes, before the first payment could leave.

## What it cannot do

- **It does not hide the freeze.** From then on everyone can see that the alarm key was used. The cover is there for the time the robber is.
- **It needs a watcher who works.** If the service says yes and then fails for the rest of the wait, and no helper has the page or the command running, the payment leaves. Freezing at once has no such gap, but everyone sees it. We chose the hidden one because the wait of a real vault leaves about 23 hours to notice and repair a service, and none to undo that a robber has noticed an alarm.
- **It does not hold against somebody who takes the phone apart.** There are only 10,000 PINs. Whoever copies the phone's storage can try them all, gets the alarm key, and can then see on the ledger whether it was used.
- **Our service is trusted with a little.** It could freeze a vault it guards without a reason, once, or tell somebody about an alarm. It has no key and could never move money, and the owner opens a frozen vault with the phone and the recovery card.
- **The helper's link is a secret.** Whoever has it sees every alarm of that vault, old ones too. Show it as a code from screen to screen, or delete the message afterwards: a robber may read the chats on the phone.
- **It says that the alarm PIN was used, not why.** It can be shown to others later, for example to the police, but it does not prove that there was a robber.

## Doing the same in another wallet

It works for every Soroban smart account whose signer picks the nonce, whatever its contract.

1. Make the random numbers of ordinary payments in the same range, over all 64 bits with the sign. If yours are never negative, make these so too, or the sign gives alarms away.
2. After the alarm PIN, use `hiddenNonce` in place of the random number, and change nothing else: same call, same expiry, same fee.
3. Have somebody look, and something worth doing when they find an alarm. Without a limit and a wait in the wallet the money is gone before anyone can help.

## Where the idea comes from

Hiding a message in a number that has to look random is old: Gustavus Simmons described such *subliminal channels* in signatures in 1983. Research on people who are forced to hand over their keys has taken it up again as [anamorphic encryption](https://eprint.iacr.org/2022/639.pdf) (2022) and [anamorphic signatures](https://eprint.iacr.org/2023/356) (2023). The rules for a PIN under threat follow [Panic Passwords](https://www.usenix.org/legacy/events/hotsec08/tech/full_papers/clark/clark_html/) (2008). On 29 December 2026 we looked for a wallet that calls for help inside the payment, on the web and in the repositories of this hackathon that we could find, and found none.
