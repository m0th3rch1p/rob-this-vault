# Compared with other work

Many projects in this hackathon ask what happens once somebody else can sign. This is what we read in their READMEs on 29 and 30 December 2026. We did not run them, and they may have changed since. What happens when somebody forces you has [its own table in the README](../README.md#the-same-robbery-in-other-projects).

| Project | What it does about a thief who can sign | What is different here |
|---|---|---|
| [Lifeboat](https://github.com/codemagician1949/lifeboat) | Large transfers wait and a guardian can veto them. A rescue moves everything to a vault that was chosen at setup. New keys after a lost phone need a guardian and 7 days, and the old phone can cancel that | Once the paper code was used, the stolen phone cannot cancel the recovery, and it takes two days |
| [PullCord](https://github.com/orjinameh/Pullcord) | Delays large transfers, alerts through Telegram, and a rescue key freezes the stolen key and moves everything to a safe address | Its rescue key can empty the vault alone, and without that file nobody can pull the cord. Here the paper code can only freeze |
| [Vaultline](https://github.com/vickman787/vaultline) | A daily limit, and a hold that guardians can cancel | Its off-phone key can withdraw everything alone. Here no single key can |
| [DecoyKey](https://github.com/techAlhaji/DecoyKey) | A second passkey that locks the wallet | Its normal passkey still pays everything. Here the wait and the limit hold for the real PIN too |
| [Countersign](https://github.com/DiegoPoveda01/countersign) | Two keys, approved destinations, a daily limit and a 24-hour wait with a veto, for exchanges and custodians. It has run on mainnet | This is for one person with one phone, who may be forced |
| [Stolen Key](https://github.com/VladimirRadev/stolen-key) | A daily limit on the everyday key, which it publishes for anyone to rob | Its owner key can do everything at once. Here no single key can |
| [Dialtone](https://github.com/edycutjong/dialtone) | Payments to new people wait, against phone scams | Its phone can still pay people on the list up to the cap, and alerts need an open page |
| [Mora](https://github.com/Jfash-cmd/mora) | The sender can undo a payment for a short time, against mistakes | An undo that belongs to the sender does not stop somebody who holds the sender's phone |
| [Veto402](https://github.com/MuhamadHamzah/Veto402) | Rules for what an AI agent may buy; it can also be added to an OpenZeppelin wallet | The latch is for people: a wait, a freeze and a rescue |
| [Tripwire](https://github.com/adidshaft/tripwire) | A daily limit, and a lock against broken signatures | It leaves stolen phones and leaked keys out |

[OpenZeppelin smart accounts](https://github.com/OpenZeppelin/stellar-contracts) provide the signers, rules and policies that the vault and the latch build on.
