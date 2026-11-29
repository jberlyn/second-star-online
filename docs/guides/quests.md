# Quests

## What happens in play

An NPC with a quest for you has a yellow "!" over it. Its Bio window lists the quest; picking it shows what the NPC says, what the quest asks and what it gives, with **Accept**. Kills, gathering and talking to NPCs count as they happen, and items count while they are in your bag. A grey "?" marks the NPC a quest in hand is turned in to, and it turns yellow once every objective is done; there **Turn in** takes the items the quest collects, gives the rewards and the one you pick. **Game ▸ Quest Journal** lists the quests in hand with their progress, and abandons one. These are authored quests: Classic's 40 shared quest lines (the "quest?" keyword and giving items to NPCs) are a separate, older system described in [economy](economy.md#trading-and-quests).

## Where it lives

- [packages/server/src/systems/quests/quests.ts](../../packages/server/src/systems/quests/quests.ts): the NPC's list, accepting, progress, quest-only drops, turning in, abandoning, markers and each log after a publish.
- [packages/shared/src/rules/quests/authored.ts](../../packages/shared/src/rules/quests/authored.ts): the pure rules.
- [packages/shared/src/rules/world/vocabulary.ts](../../packages/shared/src/rules/world/vocabulary.ts) and [packages/server/src/systems/world/effects.ts](../../packages/server/src/systems/world/effects.ts): the conditions and effects quests share with world-event offerings.
- [packages/data/schema/authored-quests.ts](../../packages/data/schema/authored-quests.ts): the dataset's schema.
- [packages/server/src/persistence/quests.ts](../../packages/server/src/persistence/quests.ts): each character's quests in hand and finished.
- [packages/client/src/ui/quests.ts](../../packages/client/src/ui/quests.ts): the Quest window, the journal and the marker glyphs.

Entry points include `packages/server/src/systems/quests/quests.ts` (`npcOpened`, `questAccept`, `questTurnIn`, `questAbandon`, `questKill`, `questGather`, `questMarks`, `reconcileQuests`).

## How it works

The [economy guide](economy.md#authored-quests) describes the engine in full, with a [worked example](economy.md#a-worked-example) of a quest chain. In short: the server works out every list, count and marker a player sees, accepts a quest only from its giver's open Bio window, credits a kill to the player its XP goes to, and turns a quest in only at its turn-in NPC, re-checking everything and making the turn-in all or nothing in one transaction with the bag. A publish that edits quests keeps each character's progress by objective id.

## Differences from 1.6

1.6 had no authored quests (Arcane Lands' are the model), so they change nothing Classic plays, and Classic ships none. The [differences document](../differences-from-fso.md) has no entries for them.
