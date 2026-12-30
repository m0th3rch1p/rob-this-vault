# After a phone is stolen

The thief has your unlocked phone and can sign with its key. This is what the vault does then, and what a thief can try. For the moment when somebody forces you to pay, see [the alarm PIN](ALARM-PIN.md).

1. **Capped spending with a delay.** The phone alone can pay up to a daily cap. Anything bigger, and any change that would weaken the vault, is queued and waits about 24 hours.
2. **A panic code.** 28 characters you can keep on paper and type on another device, next to the vault address. It names a freeze-only key: it freezes the vault and empties the queue, and it cannot move money.
3. **Recovery the thief cannot veto.** A recovery key or 2 of 3 guardians move the vault to a new phone. After a panic freeze, the old phone alone cannot stop them.

| The thief tries | What stops it | Proof |
|---|---|---|
| Buy a $10 coffee | Nothing. It is under the $15 daily cap, and that is the most an instant payment can cost | paid <!-- TX:Thief buys a $10 coffee -->[16ca33e3](https://stellar.expert/explorer/testnet/tx/16ca33e3127bb40ab767b2eac91930db494027203fbb144e6b94abb53fa7070f)<!-- /TX --> |
| Send $85 at once | #134 ExceedsInstantCap | failed <!-- TX:Thief takes $85 -->[7599f2fa](https://stellar.expert/explorer/testnet/tx/7599f2fad4810dd64d16aa783ed0e4be3fc4673eb9e1db9dc6ef789a93d68199)<!-- /TX --> |
| Approve an allowance to drain later | #135 OwnerExternalCallBlocked: only `transfer` of the one token is allowed | failed <!-- TX:Thief approves an allowance -->[e23fc5e1](https://stellar.expert/explorer/testnet/tx/e23fc5e16cbbfbc8458c14e7047e4268a18a59ef783e81c2623dee0bc00f31a7)<!-- /TX --> |
| Swap the guardians or raise the limit | Nothing changes yet: the vault has no instant function for it, so the thief can only queue a change that waits | queued <!-- TX:Thief queues new guardians -->[331983b3](https://stellar.expert/explorer/testnet/tx/331983b35306a417bbebdcf1b8083066c6465bf02d90893eb3fb11f96462010f)<!-- /TX -->, <!-- TX:Thief queues a higher limit -->[662dd6c9](https://stellar.expert/explorer/testnet/tx/662dd6c9a13c9472286d298ab325dfa0188e967b17e6ae4f7bd08995e663bbe7)<!-- /TX --> |
| Queue the $85 | The panic code empties the queue | queued <!-- TX:Thief queues the $85 -->[01c25557](https://stellar.expert/explorer/testnet/tx/01c25557ccb278ed56099d938181016494daaf3131fdc4c9fadf66d0d00e5a5e)<!-- /TX -->, wiped <!-- TX:Victim enters the panic code -->[7c765b5c](https://stellar.expert/explorer/testnet/tx/7c765b5c99b9d02ac9b1137c38d1a6e51ae3c3138e5c0e5af592610300d3bae6)<!-- /TX --> |
| Queue the $85 and nobody reacts | Nothing. After the delay the thief collects it, and the demo lets you watch that happen | paid <!-- TX:After the delay the thief collects: this round is lost -->[499ae24f](https://stellar.expert/explorer/testnet/tx/499ae24ff5bd2233634603e8993e546b23e7234a387ca4d082fe959d0b9f736e)<!-- /TX --> |
| Veto the victim's recovery after the panic | #137 SoloVetoBlocked | failed <!-- TX:Thief tries to veto the recovery -->[8b56d805](https://stellar.expert/explorer/testnet/tx/8b56d8055ab8178b687f4d09e3c054fc697eb57019b4776d0e79f3adfc7f004a)<!-- /TX --> |
| Spend from the frozen vault | #107 Frozen | failed <!-- TX:Thief spends while frozen -->[771765df](https://stellar.expert/explorer/testnet/tx/771765df0d88b1ebfe620c0408533ea1101c2a6dfb8b0895bb7c6b127b54b7c4)<!-- /TX --> |
| Sign payments now and send them after the victim unfreezes | Every signature covers a random value that changes at each freeze and unfreeze, so the old ones no longer verify | refused in simulation; a fresh signature works <!-- TX:A fresh signature for the same transfer works -->[30446561](https://stellar.expert/explorer/testnet/tx/304465619d7f64e61c8013f4636782eeeb4a92b3ebd2e926f19d149f16a9b43e)<!-- /TX --> |
| Keep using the old phone after recovery | The old key is revoked for good | recovered <!-- TX:Recovery finishes -->[652c9498](https://stellar.expert/explorer/testnet/tx/652c9498afc9d200463de977e58960167e25b4a4256fac3a02ee5089fb1838dc)<!-- /TX -->; the old key is then refused in simulation |

"Failed" links open a transaction that reached the ledger and was rejected by the contract. "Refused in simulation" means the network rejected the call before it reached the ledger, so there is no hash to link. All 47 recorded steps are in [docs/DEPLOYMENT.md](DEPLOYMENT.md); `./demo.sh testnet` repeats them with new vaults. The story was also played [on a physical Android phone with a real passkey](DEPLOYMENT.md#the-same-story-on-a-physical-phone), and [by separate people on separate phones](DEPLOYMENT.md#recovery-between-separate-people).

**Robbed every day.** [![robbed today](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml/badge.svg)](https://github.com/m0th3rch1p/rob-this-vault/actions/workflows/daily.yml) GitHub robs a new vault on testnet each morning, forces the owner of another one to pay, puts the latch on a wallet made with Stellar's Smart Account Kit, and looks up our recorded evidence again.

Demo delays are short (queued transfer about 10 minutes, recovery about 1 minute) and the app labels them. A production vault uses about 24 and 48 hours.
