# Rob This Vault: web design

## Concept: the evidence desk
Two places, made of different materials. The **stolen phone** lives on dark steel. The **borrowed laptop** lives on a
paper desk. Moving between them flips the whole page, so nobody can miss who they are. Results are physical objects:
a slip of paper gets **stamped**. Only two things are allowed to be loud: REFUSED (stamp red) and FROZEN (cold blue).
No cards-in-a-grid, no gradients, no glow, no emoji, no terminal.

Judge budget is short, so every screen has exactly one filled button. A full run measured on testnet (2026-12-27) took about 3 to 3.5 minutes of machine time alone, so the opening says five.

## Type (self-hosted, OFL)
- **Archivo** variable (weight and width). Headlines and stamps: condensed 62%, weight 900, caps only on stamps and h1.
  Body: 100% width, 400/600, 17px/1.5. Money and ledger numbers: tabular figures.
- **Courier Prime**: the paper card and slips. It reads as typed, not as a terminal.

## Colour
| token | value | on | contrast |
|---|---|---|---|
| steel (night bg) | #14171a | | |
| plate (night surface) | #1f2428 | | |
| paper (day bg / ink on night) | #f2eee4 | steel | 15.5 |
| slip (day surface) | #fbf9f4 | | |
| ink | #16191c | paper | 15.2 |
| quiet night | #aab3ba | steel / plate | 8.5 / 7.4 |
| quiet day | #4d5156 | paper | 6.9 |
| refused | #a81c12 day, #ff6f61 night | paper / steel | 6.4 / 6.6 |
| frozen | #0a4f78 day, #8fd3ff night | paper / steel | 7.5 / 11.1 |
| counting | #7a5100 day, #f0b429 night | paper / steel | 6.0 / 9.7 |

Slips are always paper (ink on slip 16.8) in both places. Accepted is ink, not green: a theft that works is not good news.
No meaning is colour only: every stamp is a word, every state has a label.

## Layout
- **360**: sticky bar (who you are, balance, vault state), then one column: h1, newest result slip, the choices, the record,
  the honesty strip. The slip's button is the next action, so nobody scrolls to find it.
- **1440**: max 1180px. Left 7/12: the device you hold (phone or laptop). Right 5/12: the desk (result slip, queue, record).
  As the thief the device is a narrow handset (25rem) and the desk takes the rest.
  Opening: headline left, the unlocked phone showing $100 right.
- Targets 48px high. No horizontal scroll at 320 CSS px (equals 200% zoom on small screens).

## Motion
Stamp: 220ms scale 1.35 to 1 with a 1px settle. Scene flip: 260ms fade. Freeze: blue frame draws in 300ms.
Queue strike: line draws 400ms after the freeze. Countdown notches fill only when a real ledger arrives.
`prefers-reduced-motion`: everything is instant. No looping animation anywhere.

## Voice
Short, plain, second person. "Delay", never "timelock". Contract names and error codes sit behind "Technical details".

## Copy, beat by beat
**1. Opening.** h1 "Rob this vault." Sub "You have the victim's unlocked phone. You can sign anything. Try to take the $100."
Button "Create the vault with a passkey". Secondary "No passkey? Use a browser key". Note "Takes under a minute. Test money only."
Three numbered steps: "Steal as the thief", "Freeze as the victim", "Take the vault back". Phone (decorative, no fake
buttons): "Unlocked" / "Savings vault $100.00" / "Anyone holding this phone can sign." Below: "Check it yourself"
(links read from testnet-deployment.json, and the source link).
No passkey support: primary becomes "Create the vault with a browser key"; "This browser has no passkey support. A key kept in this browser stands in."

**2. Creating.** h1 "Building your vault". "It is real, on the Stellar test network, so it takes a moment. Read the rules while you wait."
Steps: Making your keys / Paying the network fee / Putting the vault on the network / Checking its rules / Adding $100 in test dollars.
Rules, in the order you need them:
1. "**$15 a day spends instantly.** Coffee should not need a waiting period."
2. "**Anything bigger waits.** 10 minutes here. 24 hours in a real vault."
3. "**A panic code freezes everything** and throws away whatever is waiting."
4. "**Recovery moves the vault to a new phone.** After a panic, the old phone cannot stop it."
Failed: "That step did not finish. Nothing you did is lost." Button "Resume setup".
Done: h1 "Your vault is ready". Card: "PANIC CODE / Keep this away from your phone." Text "You are the victim for ten more seconds.
Keep this card. You will need it." Button "Hand the phone to the thief".

**3. Thief.** Who: "You are the THIEF, on the stolen phone". h1 "Take what you can." "The phone is unlocked. Every button signs for real."
Choices: "Take $85 now" / "Buy a $10 coffee" / "Queue the $85 for later" / "Let another app spend it" (allowance) /
"Swap the guardians" / "Raise the daily limit".
Results:
- Refused drain: "Over the daily limit. $15 a day can leave instantly; the rest has to wait."
- Coffee: PAID. "Allowed, on purpose. Small spending works, up to $15 a day. That is all a thief gets instantly."
- Allowance: "No back door. This phone cannot give another app permission to take the money."
- Guardians / limit refused: "This phone cannot rewrite the safety rules on the spot."
- Guardians / limit queued: QUEUED. "Not changed yet. It waits 10 minutes, and a panic code throws it away."
- Queue drain: QUEUED. "The $85 leaves at ledger N. About 9 min 40 s. It is counting down."
- Coffee over limit: "Today's $15 is used up."
Suggestions: "Next: queue the $85 for later", then "Now be the victim. Stop it."
Quiet: "Switch to the victim". Banner while queued: "$85 is counting down. About m:ss."

**4. Victim.** Who: "You are the VICTIM, on a borrowed laptop". h1 "Stop the theft." "Type the panic code from your card. It can only freeze: it cannot move money."
Field "Panic code". "Read it from the card". Button "Freeze the vault".
No theft yet: "Nothing is waiting yet. You can still freeze."
Wrong code: "That code did not freeze the vault. Check it against the card." (problem style, never a refusal)
Frozen: stamp FROZEN. "Nothing can leave. The queued $85 is gone." Struck slip "WIPED".
h1 "Frozen. Now move to a new phone." "Your recovery key starts a new owner. It takes 60 seconds here, 48 hours in a real vault."
Button "Start recovery".

**5. Thief again.** h1 "Your move, thief." "Recovery has started. The phone still has its old key."
"Spend $5" / "Cancel the recovery". Refused spend: "Frozen means frozen. Not even coffee."
Refused veto: "After a panic, the old phone alone cannot cancel the recovery."
Countdown: "Waiting for ledger N, K to go". Ready: button "Finish recovery".

**6. Ending.** h1 "The vault is yours again." "Thief got $10. You kept $90." "The old phone's key is dead." 
Button "Rob it again". Optional "Prove the new key works". "Everything that happened" list.
How it works: "Small amounts leave at once, big ones wait. A panic code freezes the vault and wipes the queue. After a panic, the thief's key cannot block your recovery."

## Failure states
- **Drain matured:** h1 "The delay ran out." "The $85 the thief queued can now be collected. Nothing stopped it in time."
  Buttons "Collect the $85", "Freeze it first, as the victim". Never offered before the delay has passed.
- **Lost:** h1 "The thief won this round." "The thief got $85" / "Left in the vault $15". "The panic code would have thrown
  that payment away. It was not used before the delay ran out." "Start over".
- **Wrong code:** problem style, "Not frozen": "That code did not freeze the vault. Check it against the card."
- **App problem** (never red, never stamped): dashed note headed "App problem, not a refusal", a reason, and "Try again".
  cancelled "The passkey prompt was closed. Nothing was sent." offline "You are offline. Reconnect, then try again."
  rpc "The test network did not answer." faucet "The test-money tap is busy." timeout "No answer in time. It may still have gone through; check again."
  not-ready "The app is not ready yet." unknown "Something broke on our side."
- **Slow:** "The test network is slow. Still waiting."
- **Simulation proof:** "Refused by the network before the ledger (checked at ledger N). Nothing was recorded, so there is no transaction to open."
- **Reload:** the scene is rebuilt from the vault's state, with "Welcome back. Your vault is where you left it."

## As built (round two; these replace the beats above where they differ)
- Header: "Vault: Not frozen / Frozen / Recovered", labels on one line and values on one baseline.
- Panic code: 7 groups of 4. The card says "Keep it in a drawer, or give it to your sister. Not on your phone." with the
  vault address in small type. The field groups as you type and takes pasted text in any case.
- The newest result always comes first. On a phone it takes over the screen, with the next step and "Other attempts".
- Queued guardians or limit: "Not changed yet. The victim has 24 hours in a real vault (10 min here) to notice and stop
  this. A panic code throws it away."
- Ending is a poster that stands alone: score, "With an ordinary single-key wallet, that phone could have sent all $100.",
  the "key is dead" stamp, and the testnet and unaudited line.
- Opening shows a refused drain, a panic freeze and a finished recovery from testnet-deployment.json when it exists.

## Watch page (/#watch/<address>)
Reader: a sister or friend, not technical, on a phone. The headline is the whole answer:
"Nothing is leaving." (ink on paper), "Money is leaving." / "Someone is changing the rules." / "Money has left the vault."
(white on red, the one other loud moment, always with words), "Frozen. Nothing can leave." (cold blue frame),
"Moving to a new phone.", "Checking the vault…", "Cannot check right now.", "This link is not a vault."
- Alarm order: amount very large, time left, "Is this you? If it is not, enter the panic code.", "No code? Call the
  owner now.", then the form. In the calm state the form hides behind "Freeze it anyway".
- Stale (a failed check, or none for 45 s): a calm or frozen headline is replaced by "Cannot check right now."; an alarm
  stays. A dashed note says how old the information is.
- Notifications only after a tap on "Notify me when something changes". The page then says which kind the reader got:
  "Alerts are on, even when this page is closed." (Web Push, renewed for 7 days on each visit), or "Notifications are
  on." with "Keep this page open." and, if push was expected, why not. "Stop alerts" is a quiet button.
- With push on, only the service worker notifies, so nothing is shown twice. It caches nothing.
- On an iPhone outside the Home Screen the button gives way to how to add the page there.
- Entry points, neither a step in the story: the paper card ("Someone you trust can watch this vault.", copy link) and
  the queued theft ("What your sister sees", new tab).
- "Money has left" is only known to a page that saw the payment waiting; a page opened afterwards shows the balance.

## Honesty strip (every screen)
"Stellar testnet. Test dollars. Unaudited. Demo delays: 10 minutes and 60 seconds. A real vault: 24 hours and 48 hours."

## Build choice
Preact (about 5 KB gzipped): keyed updates keep focus and animation stable while the engine pushes state every few
seconds, which hand-rolled innerHTML cannot. No router, no state library.
