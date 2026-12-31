# Rob This Vault: build spec of the vault, the SDK and the game

One sentence: **a thief has your unlocked phone and can sign; your savings still don't move.**
The vault does three things: (1) capped instant spending with a timelock queue, (2) a panic code that freezes and wipes
the queue, (3) recovery that a thief cannot veto after a panic freeze. Stellar testnet, unaudited, Apache-2.0.
This file is the contract between the people and agents who build it. Do not change an interface here without saying so.

What came later has its own document: the alarm PIN and the call for help inside a payment in [HIDDEN-ALARM.md](HIDDEN-ALARM.md),
the latch for wallets that exist already in [THREAT-MODEL.md](THREAT-MODEL.md#the-latch). Neither changes the vault's contract.

## 1. Contract: `contracts/smart-vault` (starts as a copy of the v1 vault)

Constructor: `__constructor(owner: Key, verifiers: Verifiers, oracle: OracleConfig, policy: Policy, protection: Protection)`

```
Policy     { token: Address, instant_daily_cap: i128, transfer_delay_ledgers: u32, recovery_delay_ledgers: u32 }
Protection { recovery_key: Vec<Key> /*0|1*/, guardians: Vec<Key> /*0|3*/, freeze_keys: Vec<Key> /*0..3*/ }
FreezeKind  None=0 | RecoveryAuto=1 | Panic=2                (repr u32)
QueuedTransfer { token, to: Address, amount: i128, executable_at_ledger: u32, expires_at_ledger: u32 }
Change      SetRecoveryKey(Vec<Key>) | SetGuardians(Vec<Key>) | AddFreezeKey(Key) | RemoveFreezeKey(BytesN<65>)
            | RaiseDailyCap(i128) | AddSession(SessionGrant) | SetOracle(OracleConfig)
QueuedChange { change: Change, executable_at_ledger: u32, expires_at_ledger: u32 }
Queue       { transfers: Map<u32, QueuedTransfer>, changes: Map<u32, QueuedChange> }
VaultConfig = v1 fields + policy: Policy, freeze_kind: FreezeKind, lockdown_until_ledger: u32, production_delays: bool
```
Delays are immutable, each 6..=518_400 ledgers. `production_delays = transfer_delay >= 17_280 && recovery_delay >= 34_560`.
Cap >= 0. Freeze keys require at least one second factor, and a second factor requires at least one freeze key at
enrolment (without a panic the owner key alone can stop every recovery). All enrolled keys are distinct, well formed and unrevoked.

| Function | Who | Effect |
|---|---|---|
| `queue_transfer(token, to, amount) -> u32` | Owner, not frozen | waits transfer_delay; max 5 |
| `execute_transfer(id)` | anyone, after delay, not frozen, not expired | vault itself calls `token.transfer` |
| `queue_change(change) -> u32` | Owner, not frozen | validated now and again at execution; max 5 |
| `execute_change(id)` | anyone, same conditions | applies it |
| `cancel_queued(id)` | Owner, not frozen | removes either kind |
| `lower_daily_cap(new)` | Owner, not frozen | instant; must be lower |
| `revoke_session(rule_id)` | Owner, not frozen | instant |
| `enroll_protection(Protection)` | Owner, not frozen, ONLY while there are zero second factors | instant; must add at least one factor and, with it, a freeze key |
| `set_frozen(true)` | Owner or freeze key | Panic, always wipes both queues and sessions |
| `set_frozen(false)` | Owner + any second factor, no recovery pending | None |
| `remove_freeze_key(key)` | Owner + second factor | instant, frozen or not; may remove the last one (the way out of a stolen code; add a new one right after, and only while the phone is safe: its holder can cancel the queued replacement) |
| `initiate_recovery(initiator, new_owner, possession_proof)` | recovery key, or 2 guardians | wipes queues and sessions; None becomes RecoveryAuto, Panic stays Panic |
| `veto_recovery()` | Owner alone | see below |
| `veto_recovery_cosigned(cosigner: BytesN<65>)` | Owner + that second factor, which must not have started the recovery | see below |
| `finalize_recovery()` | anyone, after recovery_delay | rotates owner, revokes old key for good, None, clears queues, spends, lockdown |
| views | anyone | `get_config, get_queue, get_sessions, get_rules, get_pending_recovery, is_frozen, is_revoked, instant_remaining() -> i128, recovery_challenge, verifier_of, get_auth_epoch() -> BytesN<32>, extend_ttl` |

Removed from v1: direct `add_freeze_key`, `set_recovery_key`, `set_guardians`, `add_session`, `set_oracle`.
Queue ids come from one increasing counter. Items expire 120_960 ledgers after they become executable.
The queue cannot add the first second factor to a vault with no freeze key, and cannot remove the last freeze key while
a second factor is enrolled. Both are checked when queued and again when executed.

**Signing epoch.** The instance holds 32 random bytes, drawn in the constructor and redrawn every time the vault goes
from open to frozen (panic, recovery start) or from frozen to open (unfreeze, a veto that unfreezes, finalize). A panic
or recovery start on a vault that is already frozen does not redraw. `__check_auth` hands OpenZeppelin
`sha256(epoch || signature_payload)` (64 bytes, in that order) for every role and session, so signers build the
`AuthDigestPreimage` over that value and read `get_auth_epoch` before each signature. Every signature made before the
last such change is void, including a veto signed ahead of a recovery. The entry that causes the change is checked
before the redraw, so it succeeds.
`recovery_challenge` is not bound to the epoch.

**Owner allowlist in `__check_auth`** (Owner alone, not frozen). Own-contract calls pass only for the owner functions
above. External: ONLY `policy.token` + `transfer` + exactly `(vault, to: Address, amount > 0)`, with rolling-24h owner spend
+ amount <= effective cap; recorded per context, so several contexts in one transaction add up. Effective cap is 0 while
`ledger < lockdown_until`. Everything else (approve, burn, other tokens, other contracts, contract creation) is refused.
Sessions keep v1 rules. A cosigned rule never widens external calls.

**Veto rules.** An *independent factor* is a second factor that did not start this recovery: for RecoveryKey, any guardian;
for Guardians(i,j), the recovery key or the third guardian.
1. Solo veto is refused (#137) when freeze_kind == Panic and an independent factor exists.
2. Solo veto under RecoveryAuto: unfreeze, and set `lockdown_until = now + transfer_delay` (instant cap 0). Revoke the initiating
   credential only if another second factor will REMAIN enrolled afterwards. Otherwise keep it and block restarts for
   `transfer_delay / 2` ledgers: shorter than any queued drain, so a real victim can always start again first.
   (Vetoed guardians: the whole set is removed and the two initiators revoked, so "remain" then means the recovery key.)
3. Solo veto under Panic with no independent factor (single-factor vault): credential kept, same wait, vault stays Panic-frozen.
4. Cosigned veto: revoke the initiating credential, unfreeze, no lockdown. If revoking would leave no second factor
   (guardians only, co-signed by the third), keep the guardians and block restarts for `2 * transfer_delay`: time to
   queue and execute replacement guardians before those two can start again and wipe the queue. The
   `RecoveryVetoed` event then says `credential_revoked: false`. Only a new recovery key or new guardians end a wait early.

Invariants to test: (I1) one owner signature never moves more than the cap in any 24h before the delay; (I2) owner alone can never
reach a state where the owner alone gains a second factor before the delay; (I3) after any freeze both queues are empty; (I4) no reachable
state leaves funds permanently stuck while the owner plus one enrolled factor, or a full recovery credential, is held by the honest side
(one exception, the single-factor stalemate: a vault whose only factor is a recovery key, against a thief who keeps vetoing
under rule 3; the money does not move either way until the owner key and that factor are in the same hands);
(I5) solo action never removes the last second factor before the delay; (I6) a thief with only the owner key can never stop a recovery after a panic freeze
in a vault with an independent factor.

New errors (v1 codes 100-133 keep their meaning):
134 ExceedsInstantCap, 135 OwnerExternalCallBlocked, 136 QueueFull, 137 SoloVetoBlocked, 138 QueuedItemNotFound, 139 InvalidPolicy,
140 CapNotLower, 141 AlreadyProtected, 142 QueuedItemExpired, 143 CosignerNotIndependent, 144 FreezeKeyRequired. `TimelockNotExpired` (114) is reused for early execution.
New events: TransferQueued{id,token,to,amount,executable_at_ledger}, TransferExecuted{id}, ChangeQueued{id,executable_at_ledger}, ChangeExecuted{id},
QueuedCancelled{id}, QueueWiped{}, DailyCapChanged{cap}, OwnerSpend{to,amount,remaining}.

## 2. Demo parameters
Demo vault: 100 test USDC, instant cap 15 USDC, transfer_delay **120 ledgers (~10 min)**, recovery_delay **12 ledgers (~60 s)**.
Transfer delay is long so the judge can panic before the drain matures. Always badged "Demo delays"; the production vault (17_280 / 34_560) is linked.
Protection from birth: 1 recovery key, 3 guardians, 1 freeze key. No fake timers, no simulated results shown as real.

## 3. Repo layout (this folder becomes the public repo root)
```
contracts/{smart-vault,hybrid-verifier,webauthn-verifier,p256-verifier}  Cargo.toml  scripts/{Dockerfile,cargo.sh,verify.sh,testnet.ts,extend.ts}
sdk/      @rob-this-vault/sdk: XDR, RPC, signing, passkeys, sponsorship, vault client, robbery engine
web/      single-page app, esbuild, no framework runtime unless justified, static output web/dist
docs/SPEC.md  THREAT-MODEL.md  DEPLOYMENT.md  README.md  AGENTS.md  demo.sh  .github/workflows/ci.yml  LICENSE (Apache-2.0)
testnet-deployment.json   machine-readable evidence, written only by scripts/testnet.ts --publish
```
Node >= 22.12. Standalone npm workspace: nothing may import from outside this repository. Plain English in all copy. No personal data, secrets, private paths or internal ticket ids.

## 4. UX
Read `sdk/src/engine-types.ts` for the only interface between web and SDK.

- **First page:** headline "They make you pay. The payment calls for help." Beside it two phones: what the robber sees, and what your sister sees. Primary: *Pay with a robber watching* (`/#forced`). Then how a payment can call for help, with a real one and what the key reads in it; the game; the wallet you already have; evidence links that work without creating anything.
- **Check it yourself (`/#proof`):** the visitor's browser looks up every recorded claim on the public ledger. It starts by itself, shows each claim with its answer as it comes in, never hides one that does not hold, and asks again only what got no answer. A file of its own, so that nobody else has to load it.

The game (`/#rob`), in which the visitor owns the vault, then plays the thief, then the victim. One vault, always one obvious next action:
- **Opening:** headline "Rob this vault." Sub: "You have the victim's unlocked phone. You can sign anything. Try to take the $100." *Create the vault with a passkey*, or *No passkey? Use a browser key*.
- **Stage:** a balance that never hides, a clear statement of who you are right now (THIEF on the stolen phone / VICTIM on a borrowed laptop), and the vault's state. Role switch is an unmistakable change of the scene, not a tab.
- **Thief attempts:** buy a $10 coffee (works, and says why that is acceptable), take $85, approve an allowance, swap the guardians, raise the limit, queue the $85. Each gives: what you tried, what the network answered, what it means in plain words, proof link.
- **Victim:** enter the panic code: freeze lands, the queued theft visibly disappears. Start recovery to a new phone. Back to thief: veto is refused. Live ledger countdown. Finish: the new key owns the remaining $90, the old key is dead. End screen: money stolen ($10 coffee, at most the cap), money saved, every transaction, and "Rob it again".
- If the judge lets the delay run out, the thief can really collect the $85. The page says so plainly: this round is lost, and why the panic code matters.
- The panic code is 28 characters (7 groups of 4, Crockford base32: 128-bit seed plus checksum), readable aloud and typeable. The vault address is printed separately on the card.
- Refusals are the product, so they must feel satisfying, not like app errors. Real app errors (network down, passkey cancelled, faucet slow) look different and always offer a next step.
- Waiting is explained in place with real progress ("Waiting for ledger 6,461,300, 7 to go"). Never a bare spinner. Never blocks reading.
- State survives reload (testnet keys in localStorage, stated in the UI). Everything keyboard usable, WCAG 2.2 AA, respects reduced motion, works at 360 px and 1440 px. First view useful in under 2 s.
- Visual direction: a real point of view, not a dashboard template. Serious and physical (steel, paper, a phone in the wrong hand), restrained colour where the only loud moments are REFUSED and FROZEN. No crypto gradients, no glass cards, no emoji, no fake terminal. System or self-hosted open fonts only.

## 5. Watch link
A delay only helps if someone notices. `/#watch/<vault address>` is a read-only page for a trusted person: balance, freeze state, anything
queued with its countdown, and an opt-in browser notification when something new is queued, the vault freezes or a recovery starts. It holds no key and can move
nothing. If that person also holds the panic code they can freeze from the same page. A helper's link, `/#watch/<vault address>/<alarm key>`, also shows alarms that are hidden in payments,
and where the phone was ([HIDDEN-ALARM.md](HIDDEN-ALARM.md)), and freezes with one tap. A map is loaded only when the helper asks for one. The page takes the key out of the address bar and keeps it in the browser; it cannot move money. With the page closed, alerts come from the service in `push/` through Web Push. Where that is not possible the page says that it must stay open.
