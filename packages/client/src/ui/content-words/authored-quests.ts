/** Plain words for the `authoredQuests` dataset's form: the Quests page's own quests. */
import type { WordBook } from "../content-words.ts";
import { conditionWords, effectWords } from "./vocabulary.ts";

const npc = (label: string, help: string) => ({ label, help, names: "npc" });

export const authoredQuestsWords: WordBook = {
  "quests.id": {
    label: "Quest ID",
    help: "Never changes once saved: other quests' prerequisites and every character's journal name it. Lower-case letters, digits and dashes (wolf-trouble-2).",
  },
  "quests.name": {
    label: "Title",
    help: "What players see in the NPC's window and their journal.",
  },
  "quests.giver": npc("Given by", "The NPC who offers it."),
  "quests.turnIn": npc("Turned in to", "Leave empty to turn it in to the NPC who gave it."),
  "quests.offer": {
    label: "When offering it",
    help: "What the NPC says when the player looks at the quest before accepting it.",
    long: true,
  },
  "quests.progress": {
    label: "While it is not finished",
    help: "What the NPC it is turned in to says while objectives are left.",
    long: true,
  },
  "quests.ready": {
    label: "Once it is ready",
    help: "What the NPC it is turned in to says once every objective is done.",
    long: true,
  },
  "quests.done": {
    label: "When it is turned in",
    help: "What the NPC says as the player finishes the quest.",
    long: true,
  },
  ...conditionWords(
    "quests.requires",
    {
      label: "Prerequisites",
      help: "Every one must hold for the NPC to offer the quest. Changing them never affects a character already on the quest or finished with it.",
      noun: "prerequisite",
    },
    "Heard if a player tries to accept it without this. Leave empty for the usual line.",
  ),
  "quests.objectives": {
    label: "Objectives",
    help: "Every one must be met to turn the quest in. Progress is kept by objective, so editing one keeps what players have done; a removed one loses it.",
    noun: "objective",
  },
  "quests.objectives.[]": {
    label: "Objective",
    shapes: ["Kill monsters", "Bring items", "Speak to an NPC", "Gather"],
  },
  "quests.objectives.[].id": { hidden: true },
  "quests.objectives.[].kill": {
    label: "Monster",
    help: "Only kills the XP goes to count, by melee, arrow or spell.",
    names: "monster",
  },
  "quests.objectives.[].count": { label: "How many" },
  "quests.objectives.[].collect": { label: "Item", names: "item" },
  "quests.objectives.[].keepsItems": {
    label: "The player keeps the items",
    help: "Off: turning the quest in takes them.",
  },
  "quests.objectives.[].drops": {
    label: "Quest-only drops",
    help: "Monsters that drop this item only for a player on the quest who killed them and still needs it.",
    noun: "drop",
  },
  "quests.objectives.[].drops.[].monster": { label: "Monster", names: "monster" },
  "quests.objectives.[].drops.[].oneIn": { label: "Chance: 1 in" },
  "quests.objectives.[].speak": npc("NPC", "Opening the NPC's window counts."),
  "quests.objectives.[].gather": {
    label: "Skill",
    help: "Each harvest from a gathering spot that trains it counts, and each fish caught for fishing.",
    names: "skill",
  },
  "quests.objectives.[].tile": {
    label: "Only on tile",
    help: "A layer-2 tile's code (from Pictures & Sounds), to count one kind of spot only. Leave empty for any.",
  },
  ...effectWords("quests.rewards", {
    label: "Rewards",
    help: "All given at turn-in. If one cannot be given (no room in the bag), nothing is, and the quest stays ready.",
    noun: "reward",
  }),
  ...effectWords("quests.choose", {
    label: "Rewards to pick from",
    help: "The player picks one of these at turn-in. Leave empty for none; otherwise give at least two.",
    noun: "choice",
  }),
  "quests.repeat": {
    label: "Can be done again",
    help: "Off: a character finishes it once.",
  },
  "quests.repeat.cooldownHours": {
    label: "Hours before it can be done again",
    help: "Leave empty for straight away.",
  },
};
