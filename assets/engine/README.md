# The engine's own atlas art

Pictures every world draws whatever packs it has, packed by `bun run assets:build` into the
engine's atlases (`packages/data/assets/engine-<group>-<n>.png`), under every pack: a pack's
sprite of the same name in the same group is drawn instead, so a pack replaces any of them.

| File | What it is |
|---|---|
| `fx/QuestAvailable` | The yellow "!" over an NPC with an authored quest to offer |
| `fx/QuestReady` | The yellow "?" over an NPC a quest in hand is ready to be turned in to |
| `fx/QuestActive` | The grey "?" over an NPC a quest in hand is turned in to, not yet ready |

The quest markers are generated: change `packages/data/build/art/quest-marks.ts` and run it
(`bun packages/data/build/art/quest-marks.ts`), then `bun run assets:build`. Each picture has a
sidecar in the format `assets/added/` uses ([README](../added/README.md)).
