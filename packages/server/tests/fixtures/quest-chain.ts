/**
 * A chain of authored quests over the Classic pack, for the quest engine's tests: every objective
 * kind, a turn-in at another NPC, a pick-one reward, a quest-bound item with a quest-only drop, an
 * exclusive branch, a cooldown repeat, skill XP, a faction, a counter and a warp. Written as
 * operator rows, the way the Quests page saves them, so a test lays them over a store
 * (`withQuestChain`) or into a database's operator layer (`questChainRows`).
 *
 * - **Slime Cull** (Jim → Missie): kill 3 Slimes, speak to Kanta; 50 gold, 20 XP, and an Apple or
 *   2 Ale to pick.
 * - **Sticky Samples** (Missie; needs Slime Cull): bring 2 Slime Gel (a quest item only a Slime
 *   killed by someone on the quest drops), mine once; 150 Mining XP and a Long Sword.
 * - **The Mage's Way** / **The Warrior's Way** (Kanta; need Sticky Samples and not the other):
 *   nothing to do; one joins the mages and feeds the Fire counter, the other joins the warriors and
 *   sends the character to the scenario map's corner.
 * - **Slime Patrol** (Jim; needs Slime Cull): kill a Slime, every 24 hours, for 10 gold.
 */
import type { AuthoredQuest } from "@secondstaronline/data";
import type { ContentData } from "@secondstaronline/shared";

export const SLIME_CULL: AuthoredQuest = {
  id: "slime-cull",
  name: "Slime Cull",
  giver: "Jim",
  turnIn: "Missie",
  offer:
    "The slimes are eating my turnips. Kill three, then ask Kanta what she saw, and tell Missie.",
  progress: "Jim sent you? The slimes are still about.",
  ready: "Three slimes and word from Kanta. Well done.",
  done: "Jim will sleep easier. Take your pick.",
  requires: [{ level: 1 }],
  objectives: [
    { id: "slimes", kill: "Slime", count: 3 },
    { id: "kanta", speak: "Kanta" },
  ],
  rewards: [{ gold: 50 }, { xp: 20 }],
  choose: [{ item: "Apple" }, { item: "Ale", qty: 2 }],
};

export const STICKY_SAMPLES: AuthoredQuest = {
  id: "slime-gel",
  name: "Sticky Samples",
  giver: "Missie",
  offer: "Slime gel would make a fine glue. Bring me two, and some ore while you are at it.",
  progress: "No gel yet?",
  ready: "Two jars of gel and ore. Perfect.",
  done: "Here, a sword for a sticky job.",
  requires: [{ questDone: "slime-cull", refusal: "Help Jim with his slimes first." }],
  objectives: [
    {
      id: "gel",
      collect: "Slime Gel",
      count: 2,
      drops: [{ monster: "Slime", oneIn: 1 }],
    },
    { id: "ore", gather: "Mining", count: 1 },
  ],
  rewards: [{ skill: "Mining", xp: 150 }, { item: "Long Sword" }],
};

export const MAGE_PATH: AuthoredQuest = {
  id: "mage-path",
  name: "The Mage's Way",
  giver: "Kanta",
  offer: "Will you walk with the mages?",
  progress: "Well?",
  ready: "Say the word.",
  done: "Welcome, mage.",
  requires: [
    { questDone: "slime-gel" },
    { questNotDone: "warrior-path", refusal: "You have chosen the warrior's way." },
  ],
  objectives: [],
  rewards: [{ faction: "mage" }, { counter: "Fire", add: 1 }],
};

export const WARRIOR_PATH: AuthoredQuest = {
  id: "warrior-path",
  name: "The Warrior's Way",
  giver: "Kanta",
  offer: "Will you stand with the warriors?",
  progress: "Well?",
  ready: "Say the word.",
  done: "Welcome, warrior. Off you go.",
  requires: [
    { questDone: "slime-gel" },
    { questNotDone: "mage-path", refusal: "You have chosen the mage's way." },
  ],
  objectives: [],
  rewards: [{ faction: "warrior" }, { warp: "x1000y992", x: 2, y: 2 }],
};

export const SLIME_PATROL: AuthoredQuest = {
  id: "slime-patrol",
  name: "Slime Patrol",
  giver: "Jim",
  offer: "Keep the slimes down: one a day.",
  progress: "Still one out there.",
  ready: "Got it?",
  done: "Same time tomorrow.",
  requires: [{ questDone: "slime-cull" }],
  objectives: [{ id: "patrol", kill: "Slime", count: 1 }],
  rewards: [{ gold: 10 }],
  repeat: { cooldownHours: 24 },
};

export const QUEST_CHAIN: AuthoredQuest[] = [
  SLIME_CULL,
  STICKY_SAMPLES,
  MAGE_PATH,
  WARRIOR_PATH,
  SLIME_PATROL,
];

/** One operator row (`content_rows`). */
export interface ChainRow {
  dataset: string;
  part: string;
  key: string | null;
  data: unknown;
}

/**
 * The rows the chain needs over `base` (Classic): the Slime Gel item and its quest-bound
 * definition, Mining as an XP skill on a steady curve (so its XP reward counts), and the quests.
 */
export function questChainRows(base: ContentData, quests = QUEST_CHAIN): ChainRow[] {
  const progression = structuredClone(base.classes.progression);
  progression.curves.steady = {
    counting: "perLevel",
    table: [0, 100],
    formula: [
      { op: "set", value: "level" },
      { op: "multiply", value: 10 },
      { op: "add", value: 100 },
    ],
  };
  const mining = base.classes.skills.find((s) => s.skill === "Mining");
  return [
    { dataset: "items", part: "items", key: "Slime Gel", data: { name: "Slime Gel" } },
    {
      dataset: "items",
      part: "definitions",
      key: "Slime Gel",
      data: { name: "Slime Gel", questBound: true },
    },
    { dataset: "classes", part: "progression", key: null, data: progression },
    {
      dataset: "classes",
      part: "skills",
      key: "Mining",
      data: {
        ...mining,
        skill: "Mining",
        progression: { model: "xp", curve: "steady", on: { gather: { xp: 25 } } },
      },
    },
    ...quests.map((q) => ({ dataset: "authoredQuests", part: "quests", key: q.id, data: q })),
  ];
}

/** `base` with the chain's rows laid over it (a copy). */
export function withQuestChain(base: ContentData, quests = QUEST_CHAIN): ContentData {
  const d = structuredClone(base) as ContentData;
  d.authoredQuests ??= { quests: [] };
  for (const r of questChainRows(base, quests)) {
    const host = (d as unknown as Record<string, Record<string, unknown>>)[r.dataset] ?? {};
    if (r.key === null) {
      host[r.part] = r.data;
      continue;
    }
    host[r.part] ??= [];
    const list = host[r.part] as Record<string, unknown>[];
    const field =
      r.dataset === "classes" ? "skill" : r.dataset === "authoredQuests" ? "id" : "name";
    const i = list.findIndex((x) => String(x[field]).toLowerCase() === r.key?.toLowerCase());
    if (i >= 0) {
      list[i] = r.data as Record<string, unknown>;
    } else {
      list.push(r.data as Record<string, unknown>);
    }
  }
  return d;
}
