# Threat model

**Unaudited. Do not put real money in it.**

This describes the version 2 vault in `contracts/smart-vault`. The design is frozen in [SPEC.md](SPEC.md).

## Honest limits

- Unaudited. On the main network it has only ever held a coin that is worth next to nothing.
- We found no study that shows whether alarm PINs keep people safer. A [2010 report by the staff of the US FTC](https://www.ftc.gov/node/47107) on emergency PINs for cash machines found that none had been put to use, and warned that they may even increase the danger. That is why the phone and the payment look the same with either PIN, and the alarm PIN refuses nothing that the usual one allows. What a robber can see is the freeze. It comes hours later if somebody watches the vault, and at once if nobody does.
- The place is where the phone is, not where you are. Indoors it can be off by more than it says.
- The thief can still take the daily cap, every day, until the vault is frozen.
- If nobody notices the theft for the length of the delay, the queued transfer goes through.
- The owner key plus any one second factor (the recovery key or one guardian) is enough to defeat the vault.
- Whoever holds the recovery key, or two guardians, can take the vault if you have lost your phone and do not act first.
- The passkey verifier does not check the website origin on-chain.
- A guardian who approves without calling you can be tricked by a thief. The app asks for the call; it cannot check that it happened.
- The demo creates all the cards in one browser and shows them there. A real setup would create each guardian's key on the guardian's own device.
- Someone has to notice. Alerts depend on one small service, and so does the freeze after a hidden alarm, unless a helper has the page open or runs `npx rob-this-vault watch`. The service can be late or down, and so can the browser's push service. A phone in deep sleep shows an alert only when it wakes up. Alerts last 7 days unless the watch page is opened again.
- The app believes the server it reads the ledger from. When Stellar's own test server does not answer, a second one takes over, run by somebody else; on 29 December 2026 we played the whole story with both of Stellar's data servers switched off. New vaults still need Stellar's test faucet.
- Alerts on an iPhone need the page on the Home Screen, which we have not tested.
- There is no mobile app. The demo is a web page that works on testnet only and keeps the keys in the browser.

## Starting assumption

The thief has your unlocked phone and can sign with the owner key. We do not try to stop the signature. We limit what that one signature can do before you have time to react.

## What is protected, and from whom

- **Asset:** the tokens the vault holds. Instant spending is possible only in `policy.token`; a queued transfer can move any token.
- **Honest side:** the owner, the holders of the recovery key, the guardians and the panic code.
- **Attackers:** a thief with the phone; a thief who also has one other credential; dishonest guardians; a dishonest deployer, fee sponsor, token issuer or web host.
- **Trusted:** Stellar consensus, the OpenZeppelin `stellar-accounts` library, the two verifier contracts chosen at deployment, and the token contract.

## The rules that matter

| Rule | Production vault | Demo vault |
|---|---|---|
| Owner alone can send at once | up to the daily cap, in any rolling 24 hours | 15 test USDC |
| Larger transfers and risky settings wait (`transfer_delay`) | 17,280 ledgers, about 24 hours | 120 ledgers, about 10 minutes |
| Recovery waits (`recovery_delay`) | 34,560 ledgers, about 48 hours | 12 ledgers, about 1 minute |
| Instant cap is zero after a solo veto (lockdown, equals `transfer_delay`) | about 24 hours | about 10 minutes |
| A vetoed but kept credential cannot restart (`transfer_delay / 2`) | about 12 hours | about 5 minutes |
| Guardians that are the only factor, after a co-signed veto (`2 * transfer_delay`) | about 48 hours | about 20 minutes |

Alone, the owner key can: pay up to the cap, queue a transfer or a settings change, cancel queued items, lower the cap, revoke a session, freeze the vault, and (sometimes) veto a recovery. It cannot approve an allowance, call any other contract, or move another token.

A panic freeze wipes every queued transfer and change and every session, and blocks all spending.

Every vault with a second factor is deployed with a panic code. Without one, whoever has the phone could veto every recovery.

## Signatures made in advance

A thief with your phone for a few minutes can sign things and submit them later. Each signature can be made valid for weeks.

Every signature covers the vault's **signing epoch**, a random value redrawn each time the vault goes from open to frozen (panic or recovery start) and each time it opens again. So:

- **You got your phone back: panic, then unfreeze.** Everything signed before is now worthless, including what was signed after the panic.
- **You did not: recover to a new key.** A thief who still has the phone can read the new epoch and sign again.
- **A veto signed in advance is worthless.** Starting a recovery on an open vault voids it. The thief has to sign again, with the phone or the owner key still in hand.
- **If the vault is never frozen, earlier signatures stay good.** An instant payment signed in advance is still limited by the daily cap, and a queued transfer by the delay.
- **A second panic voids nothing.** While the vault stays frozen the epoch stays put, so the panic code cannot be used to keep cancelling your signatures. What was signed during the freeze dies when the vault opens.
- **A freeze also voids your own unsent signatures.** A guardian who signed a recovery before a panic landed has to sign again.

The epoch is not a secret. It comes from the network's random generator, so validators could predict it and anyone can read it afterwards. It only has to be unknown to the person holding the phone before you unfreeze.

The demo delays are short so that a judge can watch the whole story. **The order is also different:** in production recovery (48 h) is slower than a queued transfer (24 h); in the demo it is faster. So in production, starting a recovery does not by itself outlast anything. What stops a queued theft at once is that freezing, or starting a recovery, empties the queue.

## A quantum computer

Someone who can compute private keys from public ones can sign as the phone, because its P-256 key is public on the ledger. That is the thief of this document, without the theft: capped, delayed, and shut out by a panic freeze.

The recovery key, the guardians and the panic code are ML-DSA-65 keys, checked by the host function of Protocol 30. The vault stores `0x04 || 0xff * 32 || sha256(public key)`, which can never be a P-256 point, so no one can present a computed P-256 key in their place.

Limits: a panic code carries 128 bits of randomness. The new phone key after a recovery is P-256 again, so the same attacker is again a thief with the daily cap. The network's own transaction signatures are Ed25519 and outside this contract. A vault created by another client may enrol P-256 backup keys; the contract accepts both.

## One credential compromised

`O` owner key (the phone), `R` recovery key, `G` one guardian, `F` panic (freeze) code, `S` session key. A protected vault here has one `R`, three guardians and one `F`, like the demo vault.

| Stolen | What the attacker gets | How it ends |
|---|---|---|
| `O` | Up to the cap per 24 h. Can queue a larger transfer or a change that runs after `transfer_delay`. Can cancel your queued items, freeze the vault, and veto a recovery started without a panic freeze first. That veto can cost you one credential (the recovery key, or the whole guardian set), never the last one. | Panic freeze **first**, then recover: the attacker gets the cap for each day before the freeze and nothing more. **If nobody notices for one `transfer_delay` (24 h), the queued theft executes and the attacker wins.** |
| `R` | Can start a recovery to a key of their own. This empties your queue and freezes the vault. | With your phone: veto it. `R` is revoked because the guardians remain, and your instant cap is zero for one `transfer_delay`. **Without your phone, or if you miss the `recovery_delay` window, the attacker takes the whole vault.** |
| One `G` | Nothing on its own. | Replace the guardians (a queued change). |
| `F` | Can freeze the vault, which also empties the queue and sessions. Cannot move money. | With the owner key and a second factor, remove `F` (instant) and unfreeze, then queue a new code. Until the new one is in place, whoever has the owner key can stop a recovery, and can also cancel the queued replacement, so this has no time limit if the phone is stolen in between. If the phone may be at risk too, recover to a new key first and replace the code afterwards. Otherwise a nuisance. |
| `S` | Up to that session's daily cap, to its listed destinations, until it expires, is revoked, or the vault is frozen. These payments do not count against the owner's cap. | Revoke or freeze. |

## Two credentials compromised

| Stolen | Outcome |
|---|---|
| `O` + `R` | **Vault lost.** The pair can unfreeze, remove the panic code and cancel a guardian recovery with a co-signed veto, which revokes the guardians. Large transfers still wait one `transfer_delay`, and nothing the honest side can do stops them for good. |
| `O` + one `G` | **Treat the vault as lost.** One dishonest guardian who also has your phone can unfreeze, remove the panic code and co-sign a veto of your recovery, which revokes whatever started it. If you try the recovery key and then the other two guardians, both are revoked. Trying the guardians first can leave a standoff that keeps the money from moving, but nothing gets it back to you for certain. |
| `O` + `F` | The same as `O` alone. `F` is not a second factor, and you know the code too. |
| `R` + `F` | The attacker freezes the vault and starts a recovery. Because the freeze is a panic and the guardians are independent of `R`, **your solo veto is refused.** You need your phone and one guardian to co-sign the veto within `recovery_delay` (48 h). If you cannot, the attacker takes the vault. The rule that stops a thief cuts both ways. |
| `G` + `F` | A freeze you can undo. Same as `F`. |
| `G` + `G` (guardian collusion), you have your phone | They start a recovery. If the vault is not panic-frozen, your solo veto cancels it, removes all three guardians and leaves `R`. If it is panic-frozen, you need the owner key with `R` or the third guardian. In a vault with guardians only, co-sign with the third guardian: the guardians stay but cannot start again for `2 * transfer_delay`, so **queue replacement guardians at once** and execute them after `transfer_delay`. If your phone is stolen during that wait, no recovery can start in time to stop a queued theft: use the panic code, then recover when the wait is over. |
| `G` + `G`, you do not have your phone | **They take the vault after `recovery_delay`.** Holding the recovery key does not help: it cannot veto, and a second recovery cannot start while one is pending. The only defence is to have started your own recovery first. |
| `R` + `G` | As `R`; the attacker also removes one of your possible co-signers. |

## Vaults with only one second factor

The **single-factor stalemate** is the one case where the honest side can be kept from the money for as long as the other side keeps acting. If the only second factor is a recovery key, a thief with the owner key can veto every recovery it starts, even after a panic. The money does not move; it also does not come back until the owner key and the recovery key are in the same hands.

If the only second factor is a recovery key and it is stolen:

- With or without the panic code, you can keep vetoing, but the key cannot be revoked (that would leave you no way out). The attacker can start again after `transfer_delay / 2`.
- **If the attacker has the panic code too, the vault stays frozen.** Without your own copy of the recovery key you cannot unfreeze it. The attacker wins the first time you miss a `recovery_delay` window.
- Even without the panic code, an attacker who restarts every time can keep your money from moving: each restart empties the queue, and each veto sets your instant cap to zero for a full `transfer_delay`, which is longer than the restart block.
- If you still hold a copy of the recovery key, this becomes a race that you can win: whichever side starts first after the block cannot be stopped by the other unless that side also has the owner key.

Use at least two independent factors.

**A vault deployed with no second factor at all is not protected against your phone's thief.** It has only the cap and the delay. It cannot be panic-frozen, and whoever holds the owner key can enrol their own factors at once (`enroll_protection` is open only while there are none), then freeze you out and recover the vault to their own key. Enrol at creation, as the demo does.

## STRIDE

| Threat | Example | What limits it | What does not |
|---|---|---|---|
| **Spoofing** | Someone signs as the owner or a guardian | secp256r1 (phone) and ML-DSA-65 (backup keys) signatures checked by fixed verifier contracts; OpenZeppelin context rules; revoked keys stay revoked | The passkey verifier **does not check the origin or relying party id on-chain.** A signature obtained by a phishing page is not rejected for that reason; browsers enforce the origin, the contract does not. |
| **Tampering** | Changing the recipient or amount after signing | The signature covers the authorization payload and the selected rules; no admin key, no upgrade entry point | A tampered web page can ask you to sign something else. Check what you sign. |
| **Repudiation** | "I never queued that" | Every queue, execution, freeze, veto and owner spend emits an event | Events do not say which person held the phone. |
| **Information disclosure** | Reading balances and keys | No personal data on-chain | Balances, keys, queued transfers and timings are public. |
| **Denial of service** | Freeze spam, recovery spam, filling the queue (5 transfers, 5 changes) | Freeze is reversible with a second factor; vetoes revoke or delay the credential | See single-factor vaults above. A thief with the phone can freeze it or fill the queue. |
| **Replay of old signatures** | Entries signed during a short theft, sent later | The signing epoch (above) | Signatures made while the vault is never frozen, or during a freeze that has not ended, stay valid until they expire. |
| **Elevation of privilege** | The owner key alone gains a second factor or a wider rule | Adding factors, keys or sessions, raising the cap and changing the oracle all wait `transfer_delay`; external calls are limited to one token's `transfer` | After the delay, an unnoticed thief can do all of these. |

## Outside the contract

- **Someone has to be watching.** The delay only helps if somebody notices. The watch page (`/#watch/<vault address>`) shows anyone you trust what is waiting to leave, and can send alerts to that person with the page closed.
- **Alert service.** It reads public ledger data and holds no key of any vault, so it can never move money. For a vault that it guards against hidden alarms it has two things: what shows an alarm, and one freeze that the alarm key signed in advance. With these it could freeze that vault once without a reason, or tell somebody that the alarm PIN was used. It cannot read where the phone was: that takes the alarm key. It can fail or stay silent, and it knows which browsers watch which vault. A new watcher gets a place only once a first message was accepted by its push service; someone with 20 real browser profiles could still fill a vault's 20 places before the real watcher turns alerts on. The page then says so. Set alerts up when you create the vault, not after a theft.
- **Helpers of other wallets.** For a wallet that is no vault of ours the service gets its address and the sight, and can neither freeze anything nor read a place. Such a wallet does not publish which alarm key it has, so nobody can notice a wrong link: the page says to try it once with a very small payment. The helper's link holds the alarm key, as with a vault. And the page that opens it is ours: whoever does not want to rely on that runs `./demo.sh watch`, or the page from their own copy of this repository.
- **Coercion.** A thief can force you to sign. That gives them what `O` gives: the cap, and queued transfers that wait. You can also be forced to reveal the panic code (it only freezes) or, if you keep it at home, the recovery key: `O` + `R` loses the vault, so keep the recovery key somewhere you cannot reach alone. The owner key can panic-freeze the vault by itself. It gains the thief nothing: a freeze moves no money, and it takes away the owner key's own right to veto a recovery alone.
- **Alarm PIN.** A signal, not a lock: the savings are safe with either PIN, and the alarm PIN decides whether help is called and told where the phone is. We assume the robber knows that it exists, can demand both PINs, can repeat demands and can watch the screen. With either PIN they see the same answers, the same number of fingerprint prompts and the same money arriving, and the public ledger shows the same payment ([how the alarm hides in it](HIDDEN-ALARM.md)). What gives it away:
  - *Time.* When the delay is over, the queued money does not come.
  - *The freeze.* It comes an hour before the money could leave, or with a quarter of the time left if that is shorter. From then on anyone who has the vault's address can see it, and which key made it. A payment after that comes from the pocket account, not from the vault.
  - *Nobody watching.* If the alert service says that it does not guard this vault, or has not answered for a day, the alarm PIN freezes the vault at once, which everyone can see. A robber who only blocks the service on their own network gains nothing: its last yes counts for a day, and it sees the alarm on the ledger all the same.
  - *A payment that the phone turns away.* Five can wait at a time, and nobody can send more than there is. No payment can hide the alarm then, so the alarm PIN freezes the vault at once, which everyone can see, unless an earlier payment has called for help already.
  - *The seconds before the answer.* With both PINs the phone asks the same question, sends one payment and waits for it. We measured 180 demands for $85 on 36 testnet vaults without the app's seven-second minimum: half of the answers came within 12.3 s with the PIN and within 12.8 s with the alarm PIN. A program that learned from 35 vaults and guessed on the last was right 84 times of 180 from the seconds alone; with the answers swapped at random it is right 61 to 108 times. That rules out a large difference, not a small one, and it was measured from one computer. Repeat it: `npx tsx scripts/demands.ts`.
  - *The phone's storage, with tools.* The two PINs are sealed with a slow hash, but there are only 10,000 of them. Someone who copies the browser's storage can try them all. Then they know both PINs, can take the pocket money ($15 in the demo), and can see on the ledger whether the alarm PIN was used, and where. They still cannot move the savings.
  - *The helper's link in your chats.* It has the alarm key, so whoever finds it sees every alarm of that vault and the place of each, old ones too. Show it from screen to screen, or delete the message.
  - *The sign that a phone shows when an app looks for its place.* It comes with either PIN, so it says nothing about which one. The question for permission comes only when the vault is made. A robber who switches the phone's location off gets no question and no error: the alarm goes without a place.
  - *An empty pocket.* Only after a freeze: when the pocket money is spent, a small payment waits, as it does when the daily limit is used up.
  - *Alerts on your own phone.* Do not turn on alerts for your vault on the phone that has the PINs.

  The place of an alarm is on a public ledger for ever, encrypted. It is as safe as the alarm key: 32 random bytes that only the helpers and the sealed store on the phone have. It is the place of the phone, not of its owner, and it can be wrong indoors or if somebody feeds the phone a false one.

  The hidden alarm also needs a watcher that does not fail for the whole wait: if the service has said yes, then stops until the money leaves, and no helper reacts, the money is gone.

  The alarm needs the phone to be online. A robber who switches the network off first stops it, and every payment with it. Whether an alarm PIN keeps people safer is untested. The assumptions follow Clark and Hengartner, [Panic Passwords](https://www.usenix.org/legacy/events/hotsec08/tech/full_papers/clark/clark_html/) (2008), who show that two-password schemes fail when the real one gives the attacker what they want. Here it does not.
- **Wallet check.** The page sends the address you type to public Stellar servers (Horizon and, for contracts, an RPC provider), which can log it with your IP address. A pasted secret key or recovery phrase is recognised by its form, cleared, and not sent.
- **The server that reads the ledger.** A page or a phone asks one public server at a time: Stellar's own, or [Gateway.fm](https://gateway.fm/public-rpc)'s when that one does not answer. A server that lies could hide a waiting payment, or show one that is not there. It cannot sign, pay or freeze anything. It sees the addresses you look at, with your IP address.
- **Tricked guardians.** A thief can start their own recovery request and send the link to your guardians. The signature covers the new key, so nobody can swap the key after approval, but a guardian who approves the thief's request has helped the thief. Both screens show a 12-digit check number computed from the vault and the new key; the guardian is told to call you and compare it. Matching another request to the same number takes about 10^12 tries of a deliberately slow hash. The app cannot check that the call took place. Two tricked guardians count as `G` + `G` above.
- **Approval mailbox.** Guardian approvals travel through the alert service. It sees public keys and signatures, no codes. It can lose or delay a note; it cannot change one, because the new phone and the contract both check it. Approvals can also be copied by hand. A request is void after about a day, or as soon as the vault's epoch changes.
- **Token issuer.** The issuer of the token keeps its own powers, such as freezing or clawing back balances, depending on the asset's flags. The vault cannot prevent them.
- **Ledger speed.** Delays are counted in ledgers, not seconds. The hours above assume about 5 seconds per ledger. If the network closes ledgers faster, which recent protocol work allows for, the wall-clock delay gets shorter.
- **Fee sponsor.** A sponsor can refuse or delay your transactions. Anyone can submit them with their own fee account.
- **Deployer.** Whoever creates a vault chooses its keys, verifiers, token, oracle and delays. Read `get_config` before funding.
- **Web app.** The demo keeps testnet keys in the browser's localStorage. Any script running on the same origin, or anyone with the unlocked browser, can read them. The demo also shows you the panic code on screen; a real user would keep it away from the phone.
- **Storage archival.** Soroban archives entries whose rent runs out. They must be restored before use, and whoever pays for the next transaction pays for that; `extend_ttl` is open to anyone. Our contract tests restore a vault. On testnet, a payment to a contract whose balance had run out long ago brought it back by itself and cost 0.02 XLM (30 December 2026).
- **The panic code must be a working key.** The contract cannot tell whether a freeze key it is given can sign. This client derives the key from the code itself; another client should test a signature before relying on it.
- **Phone lock.** Whether the key asks for a fingerprint or PIN is a property of the device and the client, not of the contract. We assume the thief passes it.

## The latch

[The latch](../contracts/latch) is a separate contract for OpenZeppelin smart accounts that exist already. It assumes the same thief, who holds the wallet's key. Nobody owns it and it cannot be changed after deployment.

With only the wallet's key, the thief gets the daily amount until the paper code is used. Everything else waits in public: larger payments, other tokens, any other contract, and changes to the wallet itself, including taking the latch off.

| Who has what | What they can do |
|---|---|
| The wallet's key | The daily amount at once. Anything else after the wait, if nobody freezes the wallet. Until then they can also stop a rescue |
| The paper code | Freeze the wallet and throw away what waits. It cannot pay or open the wallet |
| One helper | Nothing alone |
| The wallet's key and one helper, or a helper who was fooled | Open a frozen wallet or change the latch's settings |
| Two helpers | Freeze the wallet and, after twice the wait, give it a new key, unless the owner stops them |

What it does not do:

- **Every rule of the wallet needs it.** A rule without the latch is a way around it. The [wallet check](https://rob-this-vault.blackcat.co.ke/#check) says so, and [our code](../sdk/src/latch.ts) puts the latch on each of them, with one signature per rule.
- **Allowances given before it was attached still count.** The token does not ask the wallet again.
- **It knows one token.** Every payment in another token and every call to an app has to be announced first, each one separately.
- **Payments signed in advance** within the daily amount stay valid until they expire.
- **A rescue needs a rule on which the latch is the only policy**, because nobody signs a rescue and another policy may ask for a signature. If the wallet has no such rule, our code adds one before it attaches the latch. It has no keys and is limited to calls to the wallet itself, so it lets through nothing but what the helpers agreed on.
- **The wallet needs `add_policy` and `execute`.** Announcing goes through `execute`. Without it, the latch would hold everything over the daily amount for good. Our code checks before it asks for a signature.
- **The wallet can no longer create contracts in its own name.** The latch always refuses that.

**When an ordinary account is the key** ([our page](https://rob-this-vault.blackcat.co.ke/#own) does this with a browser wallet), the same table holds: the account can do what "the wallet's key" can do, from any website. Three things are different:

- The alarm key is a second paper code. Whoever has it can freeze the savings and read the calls for help. The phone keeps it, so a thief with the open phone and developer tools can find it. They can freeze the savings with it, which only hurts them.
- The browser wallet shows a code instead of the sum and the recipient. A page that lies could have another payment signed. It still gets no more than the daily amount at once, and the rest waits in public.
- The usual money of that account has none of this protection.

Its money rules are proven: `./demo.sh prove` checks seven statements about [rules.rs](../contracts/latch/src/rules.rs) with [Kani](https://github.com/model-checking/kani). Six of them hold for every possible input. The seventh, the whole sum over any 24 hours, is tried for any three payments; that it holds for more follows from the first three. The proofs do not cover the code around those rules, which reads the call, the time and the storage. That part has tests, also on the exact programs that wallets run on mainnet and on [copies of those wallets](LATCH.md).

## The page for payments from an ordinary account

[Pay from the wallet you have](https://rob-this-vault.blackcat.co.ke/#send) works with real money, so this is what can go wrong there. The code is [send.ts](../sdk/src/send.ts), and [its tests](../sdk/test/send.test.ts) play each of these cases.

| What happens | What follows |
|---|---|
| The page is changed by somebody, or lies | It never has the wallet's key. It can ask the wallet to sign something else. The wallet shows the recipient and the sum under "Transaction details", so look there |
| The wallet, or something between it and the page, gives back another payment | It is not sent. The page compares every byte, and checks the signature |
| The relay between the page and a wallet app on a phone is bad, or somebody listens there | It passes on sealed messages, and can neither read nor change them. It sees that two sides talk and when, which is the same after either PIN. If it drops a message, nothing is sent. [Our side of it](../sdk/src/wallet-connect.ts) is one file, held against values made with WalletConnect's own library |
| Somebody else scans the code on your screen before you do | The page shows their account instead of yours, and they are asked to sign with it. They cannot sign for yours. After five minutes, or once an app has answered, the code is of no use |
| The network gives no answer | The page looks the payment up by its hash and never sends it twice. If it still does not know, it says so |
| The recipient needs a memo, as exchanges do, or has no account yet | The page says so before it asks for a PIN |
| Somebody opens the page on your computer and guesses your PIN | They still need your wallet to sign. There is no limit on guesses |
| Somebody with developer tools reads the page's storage | They find no PIN and no alarm key as they are. But a PIN has only 10,000 values, so with patience they can try them all, and then they know both PINs and can read your calls for help. They cannot pay. They can also ask the wallet app that was connected here to sign something, and then it asks you |
| They make you pay in the wallet itself, or on another page | No alarm goes out. Your sister's page says "Used without a PIN" a few seconds later. It may have been you, so she has to ask. [What gets past that](HIDDEN-ALARM.md#used-without-a-pin) |
| A thief has your secret words and pays from a device of their own | The same: her page shows each payment that nobody typed a PIN for. Somebody who knows this project can write a number into the address by hand, and then it looks like a payment of yours |

It does not hold the money back: with either PIN, everything can leave at once.

## Not audited

No third party has reviewed the contracts, the SDK or the web app. Tests show the cases we thought of. See [SECURITY.md](../SECURITY.md) to report one we did not.
