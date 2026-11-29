/**
 * Authored quests: a per-character quest engine (an NPC offers a quest, the character works its
 * objectives, an NPC takes it back for rewards), built beside Classic's 40 shared quest lines
 * (`quests.ts`), which it does not touch. Each quest has a permanent id and each objective an id
 * of its own, so a character's progress survives the quest being edited: progress is kept by
 * objective id. A server-only dataset: the server works out what each player may see.
 *
 * Prerequisites are conditions and rewards effects, in the vocabulary world-event offerings share
 * (`vocabulary.ts`). Classic and Minimal ship none: an operator writes them on the Quests page.
 */
import { z } from "zod";

import { tileCodeSchema } from "./tiles.ts";
import { conditionSchema, effectSchema, questIdSchema } from "./vocabulary.ts";

const name = z.string().trim().min(1).max(80);
const count = z.number().int().min(1).max(10_000);

/**
 * An objective's id: what a character's progress is kept by, so it never changes once players have
 * started. The server fills a blank one when the quest is saved.
 */
const objectiveId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9-]+$/, "use letters, digits and dashes");

/** Kill `count` of the species `kill`: only the kill the XP goes to counts (melee, arrow or spell). */
export const killObjectiveSchema = z.strictObject({
  id: objectiveId,
  kill: name,
  count,
});

/**
 * A quest-only drop: a monster of species `monster` killed by a character on the quest, who still
 * needs this objective's items, drops one 1 time in `oneIn`. Nobody else's kill drops it.
 */
export const questDropSchema = z.strictObject({
  monster: name,
  oneIn: z.number().int().min(1).max(1_000_000),
});

/**
 * Carry `count` of the item `collect` when turning the quest in. The turn-in takes them unless
 * `keepsItems`.
 */
export const collectObjectiveSchema = z.strictObject({
  id: objectiveId,
  collect: name,
  count,
  keepsItems: z.literal(true).optional(),
  drops: z.array(questDropSchema).max(8).optional(),
});

/** Speak to (open the Bio window of) the NPC `speak`. */
export const speakObjectiveSchema = z.strictObject({
  id: objectiveId,
  speak: name,
});

/**
 * Gather `count` times with the skill `gather` (a skill's key, case ignored): each harvest of a
 * node that trains it, and each fish caught when it is the fishing skill. `tile` narrows it to
 * nodes on that layer-2 tile.
 */
export const gatherObjectiveSchema = z.strictObject({
  id: objectiveId,
  gather: z.string().trim().min(1).max(40),
  count,
  tile: tileCodeSchema.optional(),
});

export const objectiveSchema = z.union([
  killObjectiveSchema,
  collectObjectiveSchema,
  speakObjectiveSchema,
  gatherObjectiveSchema,
]);

/** One line of what an NPC says, per state of the quest. */
const line = z.string().trim().min(1).max(1000);

export const authoredQuestSchema = z
  .strictObject({
    /** The permanent id (`wolf-trouble-2`). */
    id: questIdSchema,
    /** The title players see. */
    name: z.string().trim().min(1).max(60),
    /** The NPC (by name) who offers it. */
    giver: name,
    /** The NPC who takes it back; the giver when left out. */
    turnIn: name.optional(),
    /** What the giver says when offering it. */
    offer: line,
    /** What the turn-in NPC says while the objectives are not all met. */
    progress: line,
    /** What the turn-in NPC says once every objective is met. */
    ready: line,
    /** What the turn-in NPC says as the quest is finished. */
    done: line,
    /** Every one must hold to be offered the quest, and again to accept it. */
    requires: z.array(conditionSchema).max(16).optional(),
    /** Every one must be met to turn the quest in. None: it can be turned in at once. */
    objectives: z.array(objectiveSchema).max(16),
    /** Every one is given at turn-in. */
    rewards: z.array(effectSchema).max(16).optional(),
    /** The player picks one of these at turn-in. */
    choose: z.array(effectSchema).min(2).max(8).optional(),
    /**
     * It may be done again: at any time, or `cooldownHours` hours after it was last finished. Left
     * out, a character finishes it once.
     */
    repeat: z
      .strictObject({ cooldownHours: z.number().int().min(1).max(8760).optional() })
      .optional(),
  })
  .superRefine((q, ctx) => {
    const seen = new Set<string>();
    q.objectives.forEach((o, i) => {
      const k = o.id.toLowerCase();
      if (seen.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: ["objectives", i, "id"],
          message: `two objectives share the id ${o.id}`,
        });
      }
      seen.add(k);
    });
  });

export const authoredQuestsDataSchema = z.strictObject({
  quests: z.array(authoredQuestSchema).max(2000),
});

export type AuthoredQuest = z.infer<typeof authoredQuestSchema>;
export type QuestObjective = z.infer<typeof objectiveSchema>;
export type QuestDrop = z.infer<typeof questDropSchema>;
export type AuthoredQuestsData = z.infer<typeof authoredQuestsDataSchema>;

/** A world with no authored quests (Classic's and Minimal's). */
export const EMPTY_AUTHORED_QUESTS: AuthoredQuestsData = { quests: [] };
