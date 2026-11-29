/**
 * The conditions and effects content shares: one vocabulary for what a character must be or have
 * (a condition) and what happens to them or the world (an effect). World-event offerings test
 * conditions as their checks and make effects as their changes (issue #3); authored quests test
 * conditions as their prerequisites and make effects as their rewards. The Control Panel edits both
 * with the same words.
 *
 * Each shape is told apart by the field only it has (`counter`, `level`, `skill`…), so the
 * offerings saved before the vocabulary was shared (`{ counter, atLeast, refusal }` checks and
 * `{ counter, add }` changes) read exactly as they did.
 */
import { z } from "zod";

/** A counter's name: what offerings, perks and quests name it by (case ignored). */
export const counterNameSchema = z.string().trim().min(1).max(40);

/** A counter's value, and the bounds a condition or change on one may use. */
export const counterValueSchema = z.number().int().min(-1_000_000).max(1_000_000);

/**
 * A quest's permanent id: lower-case letters, digits and single dashes (`wolf-trouble-2`). Other
 * quests' conditions and every character's progress name it, so it never changes.
 */
export const questIdSchema = z
  .string()
  .min(1)
  .max(60)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "use lower-case letters, digits and single dashes (wolf-trouble-2)",
  );

/** Said to the player when the condition fails (the engine's own line when left out). */
const refusal = z.string().trim().min(1).max(200).optional();

/** A world counter must be within the bounds. */
export const counterConditionSchema = z
  .strictObject({
    counter: counterNameSchema,
    /** The counter must be at least this. */
    atLeast: counterValueSchema.optional(),
    /** The counter must be at most this. */
    atMost: counterValueSchema.optional(),
    refusal,
  })
  .superRefine((c, ctx) => {
    if (c.atLeast === undefined && c.atMost === undefined) {
      ctx.addIssue({ code: "custom", path: ["atLeast"], message: "give a lowest or a highest" });
    }
  });

/** The character's level must be at least `level`. */
export const levelConditionSchema = z.strictObject({
  level: z.number().int().min(1).max(10_000),
  refusal,
});

/** The character's level in `skill` (a skill's key, case ignored) must be at least `atLeast`. */
export const skillConditionSchema = z.strictObject({
  skill: z.string().trim().min(1).max(40),
  atLeast: z.number().int().min(0).max(1_000_000),
  refusal,
});

/** The character has finished the quest `questDone` at least once. */
export const questDoneConditionSchema = z.strictObject({
  questDone: questIdSchema,
  refusal,
});

/** The character has never finished the quest `questNotDone` (one branch shuts another). */
export const questNotDoneConditionSchema = z.strictObject({
  questNotDone: questIdSchema,
  refusal,
});

/** The character is in one of `classes` (by code), or a class inheriting one. */
export const classConditionSchema = z.strictObject({
  classes: z.array(z.number().int().min(1)).min(1).max(100),
  refusal,
});

/** The character is a member of the faction `faction` (by key, case ignored). */
export const factionConditionSchema = z.strictObject({
  faction: z.string().trim().min(1).max(40),
  refusal,
});

/** A condition: one of the shapes above, told apart by the field only it has. */
export const conditionSchema = z.union([
  counterConditionSchema,
  levelConditionSchema,
  skillConditionSchema,
  questDoneConditionSchema,
  questNotDoneConditionSchema,
  classConditionSchema,
  factionConditionSchema,
]);

/** `add` to a world counter (negative takes away), within its bounds. */
export const counterEffectSchema = z.strictObject({
  counter: counterNameSchema,
  add: counterValueSchema.refine((n) => n !== 0, "adding 0 changes nothing"),
});

/** `qty` of the item `item` (1 when left out) into the bag. */
export const itemEffectSchema = z.strictObject({
  item: z.string().trim().min(1).max(80),
  qty: z.number().int().min(1).max(10_000).optional(),
});

/** `gold` of the world's currency into the purse. */
export const goldEffectSchema = z.strictObject({
  gold: z.number().int().min(1).max(1_000_000_000),
});

/** `xp` experience points. */
export const xpEffectSchema = z.strictObject({
  xp: z.number().int().min(1).max(1_000_000_000),
});

/** `xp` experience in the skill `skill` (a skill's key, case ignored). */
export const skillXpEffectSchema = z.strictObject({
  skill: z.string().trim().min(1).max(40),
  xp: z.number().int().min(1).max(1_000_000_000),
});

/**
 * `levels` levels in the skill `skill` (a skill's key, case ignored), up to the skill's cap: for a
 * skill that levels by chance (Classic's) as well as by XP.
 */
export const skillLevelsEffectSchema = z.strictObject({
  skill: z.string().trim().min(1).max(40),
  levels: z.number().int().min(1).max(100),
});

/** The character joins the faction `faction` (by key), leaving any other. */
export const factionEffectSchema = z.strictObject({
  faction: z.string().trim().min(1).max(40),
});

/** The character is moved to tile (`x`, `y`) of the map `warp` (a grid map name, `x3y7`). */
export const warpEffectSchema = z.strictObject({
  warp: z.string().regex(/^x-?\d+y-?\d+$/, "a map name like x0y0"),
  x: z.number().int().min(1).max(17),
  y: z.number().int().min(1).max(12),
});

/**
 * The character is no longer wanted for murder, as a staff `/pardon` clears it (and, where murderers
 * glow red, the glow goes). It does not free anyone from jail. `text` is said to them (the engine's
 * own line when left out), wanted or not.
 */
export const pardonEffectSchema = z.strictObject({
  pardon: z.literal(true),
  text: z.string().trim().min(1).max(200).optional(),
});

/** An effect: one of the shapes above, told apart by the fields only it has. */
export const effectSchema = z.union([
  counterEffectSchema,
  itemEffectSchema,
  goldEffectSchema,
  xpEffectSchema,
  skillXpEffectSchema,
  skillLevelsEffectSchema,
  factionEffectSchema,
  warpEffectSchema,
  pardonEffectSchema,
]);

export type Condition = z.infer<typeof conditionSchema>;
export type Effect = z.infer<typeof effectSchema>;
