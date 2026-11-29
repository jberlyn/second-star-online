/**
 * The words of the conditions and effects content shares (the data schema's `vocabulary.ts`):
 * world-event offerings' checks and changes and authored quests' prerequisites and rewards are
 * edited with the same controls and the same words, wherever they sit in a form.
 */
import type { WordBook } from "../content-words.ts";

/** The condition shapes, in the schema's order. */
const CONDITION_SHAPES = [
  "A counter's value",
  "The character's level",
  "A skill's level",
  "Has finished a quest",
  "Has not finished a quest",
  "Is in a class",
  "Is in a faction",
];

/** The effect shapes, in the schema's order. */
const EFFECT_SHAPES = [
  "Change a counter",
  "Give an item",
  "Give gold",
  "Give XP",
  "Give skill XP",
  "Give skill levels",
  "Join a faction",
  "Send somewhere",
  "Pardon for murder",
];

/**
 * The words for a list of conditions at `at` (`offerings.checks`, `quests.requires`): `label` and
 * `help` name the list, `refusal` says when a failed condition's line is heard.
 */
export function conditionWords(
  at: string,
  list: { label: string; help: string; noun: string },
  refusal: string,
): WordBook {
  return {
    [at]: { label: list.label, help: list.help, noun: list.noun },
    [`${at}.[]`]: {
      label: list.noun.charAt(0).toUpperCase() + list.noun.slice(1),
      shapes: CONDITION_SHAPES,
    },
    [`${at}.[].counter`]: { label: "Counter", help: "A counter from the World Events page." },
    [`${at}.[].atLeast`]: { label: "Must be at least" },
    [`${at}.[].atMost`]: { label: "Must be at most" },
    [`${at}.[].level`]: { label: "Level at least" },
    [`${at}.[].skill`]: { label: "Skill", names: "skill" },
    [`${at}.[].questDone`]: {
      label: "Quest",
      help: "The quest's ID (the Quests page shows it). The character must have finished it.",
    },
    [`${at}.[].questNotDone`]: {
      label: "Quest",
      help: "The quest's ID. The character must not have finished it, and is checked again at turn-in: two quests that each name the other are a choice of one.",
    },
    [`${at}.[].classes`]: {
      label: "Classes",
      help: "Any of these (a class inheriting one counts).",
      noun: "class",
      names: "class",
    },
    [`${at}.[].faction`]: { label: "Faction", names: "faction" },
    [`${at}.[].refusal`]: { label: "Said when it fails", help: refusal, long: true },
  };
}

/** The words for a list of effects at `at` (`offerings.changes`, `quests.rewards`). */
export function effectWords(
  at: string,
  list: { label: string; help: string; noun: string },
): WordBook {
  return {
    [at]: { label: list.label, help: list.help, noun: list.noun },
    [`${at}.[]`]: {
      label: list.noun.charAt(0).toUpperCase() + list.noun.slice(1),
      shapes: EFFECT_SHAPES,
    },
    [`${at}.[].counter`]: { label: "Counter", help: "A counter from the World Events page." },
    [`${at}.[].add`]: {
      label: "Add",
      help: "A negative number takes away. It stops at the counter's lowest and highest.",
    },
    [`${at}.[].item`]: { label: "Item", names: "item" },
    [`${at}.[].qty`]: { label: "How many", help: "Leave empty for 1." },
    [`${at}.[].gold`]: { label: "Gold" },
    [`${at}.[].xp`]: { label: "XP" },
    [`${at}.[].levels`]: {
      label: "Levels",
      help: "Added to the skill, never past its highest. Works for every skill.",
    },
    [`${at}.[].skill`]: { label: "Skill", names: "skill" },
    [`${at}.[].faction`]: {
      label: "Faction",
      help: "The character joins it, leaving any other.",
      names: "faction",
    },
    [`${at}.[].warp`]: { label: "Map", help: "A map's name, like x3y7." },
    [`${at}.[].x`]: { label: "Tile x", help: "1 to 17, from the left." },
    [`${at}.[].y`]: { label: "Tile y", help: "1 to 12, from the top." },
    [`${at}.[].pardon`]: {
      label: "Pardon",
      help: "The character is no longer wanted for murder (and stops glowing red), as a staff /pardon does. It does not free anyone from jail.",
    },
    [`${at}.[].text`]: {
      label: "Said to them",
      help: "Leave empty for the game's own line.",
      long: true,
    },
  };
}
