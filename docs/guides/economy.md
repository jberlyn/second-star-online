# Economy

## What happens in play

Two players exchange offers, which either can change until the trade is done; once both offers are in, both accept. The server checks the items and gold before settling.

NPCs also give authored quests (an SSO addition beside Classic's quest lines): a yellow "!" over an NPC means it has one to offer, a grey "?" that a quest in hand is turned in there, and a yellow "?" that one is ready. The NPC's Bio window lists them; each opens its text with Accept, Turn in and any reward to pick, and Game ▸ Quest Journal lists the quests in hand.

## Where it lives

Shared rules calculate outcomes; server systems apply them to world and player state.

- [packages/server/src/systems/economy/bank.ts](../../packages/server/src/systems/economy/bank.ts): parses and applies bank commands.
- [packages/server/src/systems/economy/containers.ts](../../packages/server/src/systems/economy/containers.ts): handles named containers, including house and guild vault access and contents.
- [packages/server/src/systems/economy/intents.ts](../../packages/server/src/systems/economy/intents.ts): routes shop, bank, class-trainer and NPC gold actions.
- [packages/server/src/systems/economy/playershop.ts](../../packages/server/src/systems/economy/playershop.ts): manages player shopkeepers and stock.
- [packages/server/src/systems/economy/quests.ts](../../packages/server/src/systems/economy/quests.ts): handles quest items and requests.
- [packages/server/src/systems/economy/shop.ts](../../packages/server/src/systems/economy/shop.ts): maintains NPC shop ledgers and transactions.
- [packages/server/src/systems/economy/trade.ts](../../packages/server/src/systems/economy/trade.ts): locks and settles player trades.
- [packages/server/src/systems/economy/vault.ts](../../packages/server/src/systems/economy/vault.ts): handles personal vault deposits and withdrawals.
- [packages/shared/src/rules/economy/playershop.ts](../../packages/shared/src/rules/economy/playershop.ts): parses shop commands and rewrites stock.
- [packages/shared/src/rules/economy/quests.ts](../../packages/shared/src/rules/economy/quests.ts): defines quest matching and rewards.
- [packages/shared/src/protocol/economy.ts](../../packages/shared/src/protocol/economy.ts): the NPC click, shop, trainer, vault and trade messages.
- [packages/data/schema/authored-quests.ts](../../packages/data/schema/authored-quests.ts) and [packages/data/schema/vocabulary.ts](../../packages/data/schema/vocabulary.ts): the authored quest dataset and the conditions and effects quests and world-event offerings share.
- [packages/shared/src/rules/quests/authored.ts](../../packages/shared/src/rules/quests/authored.ts): offering a quest, progress by objective id, the turn-in's checks, quest-bound items, a log after a publish, markers and the quest graph's problems (pure).
- [packages/shared/src/rules/world/vocabulary.ts](../../packages/shared/src/rules/world/vocabulary.ts): conditions, and effects planned all or none on copies.
- [packages/server/src/systems/quests/quests.ts](../../packages/server/src/systems/quests/quests.ts): accepting, progress from kills, gathers and speaking, quest-only drops, turning in, abandoning, markers and reconciling after a publish; [packages/server/src/systems/world/effects.ts](../../packages/server/src/systems/world/effects.ts) makes a planned effect list.
- [packages/server/src/persistence/quests.ts](../../packages/server/src/persistence/quests.ts): each character's quests in hand and finished records.
- [packages/shared/src/protocol/quests.ts](../../packages/shared/src/protocol/quests.ts): the quest intents, the quest text, the NPC's list and the journal.
- [packages/client/src/ui/quests.ts](../../packages/client/src/ui/quests.ts): the Quest window, the journal and the marker glyphs; [packages/client/src/ui/bio.ts](../../packages/client/src/ui/bio.ts) lists an NPC's quests.
- [packages/server/src/persistence/playershops.ts](../../packages/server/src/persistence/playershops.ts): stores which shopkeeper belongs to whom and the interior it stands in.
- [packages/client/src/ui/shop.ts](../../packages/client/src/ui/shop.ts) and [packages/client/src/ui/trade.ts](../../packages/client/src/ui/trade.ts): draw the shop and trade windows.

Entry points:

- `packages/server/src/systems/economy/intents.ts` (`buyIntent`, `sellIntent`, `trainIntent`).
- `packages/server/src/systems/economy/trade.ts` (`offerTrade`, `acceptTrade`).
- `packages/server/src/systems/economy/shop.ts` (`npcBuy`).
- `packages/shared/src/rules/economy/playershop.ts` (`parseShopCommand`).
- `packages/server/src/systems/quests/quests.ts` (`npcOpened`, `questAccept`, `questTurnIn`, `questAbandon`, `questKill`, `questGather`, `questMarks`, `reconcileQuests`).

## How it works

NPC shop transactions use server-held ledgers, validate stock and prices, and update the player's holdings. Every shopkeeper has a till: its `GLD|` line wherever it sits in the file, or 0 without one. Purchases and gifts fill it, and sales pay from it (an empty till refuses). Bank commands move gold between purse and bank. Vault and container operations check the relevant access and capacity; player shops have commands for their stock and prices.

For player trades, either player may resend an offer, which clears both acceptances; the trade settles on the second Accept. Settlement checks both holdings and available bag space before applying the exchange; leaving or changing maps cancels the trade. Giving gold to an NPC and giving quest items use separate routes. Persistence for economy and containers lives in [economy persistence](../../packages/server/src/persistence/economy.ts) and [container persistence](../../packages/server/src/persistence/containers.ts).

### NPC shops and storage

Opening a shop uses the NPC whose bio was opened and requires that NPC to remain on the map roster. A purchase or sale identifies a server-owned ledger line: the server takes its item, stock and price from that line, checks the player's holdings and updates both sides. The ledger starts from the NPC file's sale, buy and gold lines. Gold given to an NPC has a separate handler. A Small Shop creates a shopkeeper; the owner's spoken commands rewrite stock and prices while preserving its current till and stock. A player shop may sell only the items on the `playerShopWhitelist` (the Control Panel's **Items → Shop and editor lists** tab). A save on the **Creatures & NPCs → Talk & Shops** tab resets the ledger from the edited file. A trainer's `TRN|` line sells a class promotion through the same window (`trainIntent`; see [progression](progression.md)).

Bank commands operate on the speaker's own character account and require a living banker on the map. A personal vault holds 15 lines. House vaults are for their owner, guild vaults for guild members, carried containers for their carrier, and other placed containers for someone facing them. Quest chests are shared by type and gain an item on the save clock when they have room (`saveClockStep`). A container's capacity comes from the item rules' `containers.capacity` rows by name, the last match winning (`containerCapacity`). Access and capacity checks occur when a player uses storage; an open storage window holds the keys until Cancel, and Drop puts items into it.

After a buy or sale, the [game dispatcher](../../packages/server/src/game.ts) flushes changed holdings immediately. Its persistence transaction writes changed player inventories and dirty banks and personal vaults together with dirty shop ledgers and named containers. Inventory writes use [inventory persistence](../../packages/server/src/persistence/inventory.ts). Sending a trade offer only changes the in-memory session; accepting a trade flushes both participants' changed holdings together after settlement.

### Trading and quests

The initiator opens a trade, sends an offer, and thereby opens the recipient's window. Either player can send or resend an offer, which clears both acceptances, and the trade happens only once both press Accept. The server checks the partner is still on the same map, verifies both offers against current holdings and tests whether the resulting bags fit before applying the transfer. Cancel, departure or a map change ends the session. Quest hand-ins use the NPC on the map and server quest rows, then give a reward or response through the quest rules. The quest pools, a new world's quests, the quest chest and the NPCs' quest replies are edited on the Control Panel's **Quests** page.

### Authored quests

Authored quests are the server-only `authoredQuests` dataset, edited on the Control Panel's **Quests → Quest chains** tab. Classic's 40 quest lines, the "quest?" chat keyword, Oraku and the faction-head turn-ins are a different system and work as they did; Classic and Minimal ship no authored quests.

Each quest has a permanent id, a giver and an optional turn-in NPC, one line of text per state (offer, in progress, ready, done), prerequisites, objectives, rewards, an optional group of rewards to pick one from, and a repeat (once, any time, or after a cooldown in real hours). Prerequisites are conditions and rewards effects, in the vocabulary world-event offerings share ([world events](world.md#world-events)): conditions test a counter, the level, a skill, a quest finished, a quest not finished (tested again at turn-in, so two quests naming each other are a choice of one: finishing either shuts the other), a class or a faction; effects give items, gold, XP, skill XP or skill levels, join a faction, change a counter or move the character to a map tile.

The server works out everything a player sees. Opening an NPC's Bio window (`npcOpened`) meets every speak objective naming it and lists the quests it gives that are available to that character, and those in hand it takes back. A quest is accepted only from its giver's open window while every prerequisite holds and the journal has room (setting `questsActiveMax`, 25 by default). Prerequisites are read only then, so changing them never touches a character already on the quest or finished with it. Kill objectives count for the player a kill's XP goes to, whether the killing blow was melee, an arrow or a spell (`questKill`, called beside the XP in `melee.ts` and `collide.ts`). Gather objectives count each harvest of a node that trains the skill, and each catch for fishing (`questGather`). A collect objective is what the bag holds at the moment. Its quest-only drops roll only for the killer, only while the quest is in hand and short of the items, and go straight into the bag. Markers are worked out each tick for each player and sent as a `questMarks` delta when they change.

A turn-in is made only at the turn-in NPC's open window. It checks every objective again (collect objectives naming one item share the bag, as the turn-in takes from it), any "not finished" prerequisite, then the pick (by the words the player saw, so a list changed by a publish since is refused rather than giving another reward), then plans everything on copies of the bag and purse: the collected items taken (unless the objective keeps them), every reward and the pick added. Only a plan that stands is made, in one transaction with the bag, the XP and the record (`questTurnIn`); a refused one changes nothing and the quest stays ready. A warp reward moves the character last and ends the Bio window's session; it is refused on the jail map, as exits are. A quest-bound item (the item definition's **A quest item** flag) cannot be dropped (on death either), given, traded, sold to a shop, banked or put in a container, and abandoning a quest takes the quest-bound items it collects, worn or carried, that no other quest in hand needs. A carried container a quest collects must be empty.

After a publish each online character's log follows the store (`reconcileQuests`; an offline one at login): progress is kept by objective id, a removed objective's progress goes, a new one starts at 0, a lowered count is cut (so the quest may be ready at once), and a deleted quest is cancelled while its finished records stay, so later chapters that need it stay reachable; the quest items no quest names any more go with it. New objectives get random ids, so one never inherits a removed objective's progress. A publish is refused while a quest names an NPC, monster, item, skill, class, faction, counter, quest or warp map the world does not have, gives skill XP to a skill that does not level by XP, or can never be reached: an NPC no click opens, two factions at once, a gather no spot counts, a counter range it can never be in, or prerequisites that loop or can never all hold.

#### A worked example

The test fixtures build this chain ([quest-chain.ts](../../packages/server/tests/fixtures/quest-chain.ts)); [the end-to-end test](../../packages/server/e2e/authored-quests.test.ts) plays it on a running server.

1. **Slime Cull** (`slime-cull`): given by Jim, turned in to Missie. *Kill 3 Slime* and *Speak to Kanta*. Rewards 50 gold and 20 XP, and the player picks an Apple or 2 Ale. Jim shows a yellow "!"; once it is accepted Missie shows a grey "?", turning yellow when Kanta has been spoken to and three Slimes are dead.
2. **Sticky Samples** (`slime-gel`): given by Missie, needs *Finished Slime Cull*. *Bring 2 Slime Gel* (a quest item that a Slime drops only for a killer on this quest who still needs it, 1 in 1 here) and *Gather with Mining* once. Rewards 150 Mining XP (Mining levels by XP in the fixture) and a Long Sword. The gel cannot be dropped or traded; abandoning the quest takes it.
3. **The Mage's Way** and **The Warrior's Way**: given by Kanta, each needs *Finished Sticky Samples* and *Not finished* the other, with nothing to do. One joins the mages and adds 1 to the Fire counter; the other joins the warriors and sends the character to `x1000y992` (2, 2). Taking one shuts the other with its refusal.
4. **Slime Patrol** (`slime-patrol`): given by Jim, needs *Finished Slime Cull*, *Kill 1 Slime*, 10 gold, and can be done again 24 hours after it was last turned in.

Editing Sticky Samples to need 1 gel while a character holds one makes it ready at once; deleting Slime Patrol cancels it for anyone on it, and their records of finishing it stay. The Quests page shows, on Sticky Samples, that The Mage's Way and The Warrior's Way need it finished.

## Differences from 1.6

Free goods, unpaid sales, the line-17 deed, locked trade offers, lossy storage and player-shop rewrites, substring quest matching and more are fixed. Server checks prevent a third player taking over a trade.

See the [economy bugs fixed](../differences-from-fso.md#economy) and [server-side economy changes](../differences-from-fso.md#server-side-economy).
