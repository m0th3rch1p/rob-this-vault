# The alarm PIN, while they are watching

What a robber sees, what they could ask, and what we did to find a difference between the two PINs. How the alarm fits into a payment is in [HIDDEN-ALARM.md](HIDDEN-ALARM.md).

[Try it](https://rob-this-vault.blackcat.co.ke/#forced), or read [what was recorded](DEPLOYMENT.md#paying-under-threat):

| They say | Your PIN | Your alarm PIN | The phone shows | The public ledger shows |
|---|---|---|---|---|
| "Send me everything" | $85 is queued and waits | The same, with an alarm inside | "Waiting", both times | The same payment, both times |
| "Then send me $10" | $10 is paid | The same, with an alarm inside | "Paid", both times | The same payment, both times |

- **The phone asks for its place with either PIN**, so even that says nothing. The permission is asked for when the vault is made, never in front of a robber. If the phone does not know where it is, it still calls for help.
- **The vault freezes in time, and not sooner.** A freeze is public. So our [alert service](../push) waits until an hour before the money can leave, or until a quarter of the time is left if that is shorter. It has no key for that, only one freeze that was signed in advance, and it cannot read the place. In [a test on testnet](../push/test/live-guard.ts) it froze the vault about two minutes before a payment with a 10-minute wait could leave.
- **It does not have to be our service.** `npx rob-this-vault watch` does the same on any computer that stays on. Your sister's page does it too, if it is open and the service is late.
- **The alarm hides only while somebody is watching.** The phone asks before every payment, with either PIN. If nobody is, the alarm PIN freezes the vault at once, where everyone can see it, and the phone still shows the same. Blocking the service on the phone's network does not help the robber: its last yes counts for a day, and it finds the alarm on the ledger, not on the phone.
- **A payment that the phone turns away calls for help too.** Five payments can wait at a time, and nobody can send more than there is. Then no payment can hide the alarm, so the alarm PIN freezes the vault at once, unless an earlier payment has called already. The phone says the same with either PIN.
- **Someone can also just watch.** A plain link shows a friend what is waiting to leave, and can send alerts with the page closed: no app, no account, no phone number ([push/](../push)).

## How we looked for a difference

| What was compared | Result |
|---|---|
| Every change of the phone's screen, its pixels, the fingerprint prompts, the question for its place, the question to the service | the same with both PINs ([web/test/forced.test.ts](../web/test/forced.test.ts)) |
| 60 random sets of demands, and what the ledger has afterwards | the same but for the numbers ([sdk/test/forced.test.ts](../sdk/test/forced.test.ts)) |
| Everything that makes the phone say no: five payments waiting, too much money, a network that does not answer | the same words with both PINs, and with the alarm PIN help is called every time ([sdk/test/forced.test.ts](../sdk/test/forced.test.ts)) |
| 180 demands on testnet, by a program that uses the seconds and every part of every transaction. It learns from 35 vaults and guesses on the last | right 109 times. With the answers swapped at random it gets 56 to 115, so it found nothing ([testnet-demands.json](../testnet-demands.json)) |
| The same 180, by somebody who has the vaults' keys | right 180 times, with the right place in every alarm |

Your browser can [do the last two again](https://rob-this-vault.blackcat.co.ke/#proof). And the program does find a difference where there is one: an alarm PIN that takes 0.8 seconds longer, or ordinary payments with numbers that are not random ([web/test/checks.test.ts](../web/test/checks.test.ts)).

### Why the first of two payments costs more

It does so with either PIN. On Stellar, whoever stores something pays rent. A vault's first payment pays a month of rent for what the vault keeps on the ledger. And the first payment to somebody who has never held that coin pays for storing their balance. Of the 180 payments above, the first one of each vault cost 0.0235 or 0.0236 XLM, 21 times with the alarm PIN and 15 times without. All later ones cost 0.0052 or 0.0053, with either PIN.

## Good questions

In February 2026 a Kenyan tweet that asked for an alarm PIN in M-Pesa went viral, and people answered with these doubts ([Techweez](https://techweez.com/2026/02/07/viral-tweet-m-pesa-duress-pin-proposal/)). They are the ones a robber would use.

| The question | Here |
|---|---|
| "…the first thing a sophisticated thief does is make you enter your PIN twice." | Both PINs work and show the same screens, so there is nothing to compare ([every change of the screen, tested](../web/test/forced.test.ts)) |
| "If the balance changes between attempts, they know you're playing games." | There is no second balance and no fake wallet. A big payment from this vault waits after either PIN |
| "If this feature becomes standard, criminals will learn about it." | We assume that they know. They can ask for both PINs and still not tell which is which. The real one gets them $15 and not the savings |
| "You can't have customer care agents calling someone who's currently being robbed." | The alarm goes to people you chose, and tells them first: do not call or message this phone |
| "What if the thief is still watching them an hour later?" | The phone still shows a payment that waits. The vault freezes an hour before the money could leave, and not sooner |
| "What if they're being held hostage?" | Every payment with the alarm PIN says where the phone is at that moment |
| "What if the duress PIN was entered by accident and there's no actual emergency?" | Nothing is lost. The phone and the recovery card together open the vault again |

## What it cannot do

Once the vault is frozen, everyone can see that, and the money does not come. Somebody who copies the phone's storage can try all 10,000 PINs and then find the alarms. If the service promises to watch and then fails for the rest of the delay, and no helper is there, in person or with a page or a computer that watches, the money leaves.

More about each of these is in the [threat model](THREAT-MODEL.md#outside-the-contract).
