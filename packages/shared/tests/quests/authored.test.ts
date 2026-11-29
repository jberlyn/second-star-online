/**
 * Authored quests' pure rules and the shared conditions and effects: offering a quest, progress by
 * objective id, the turn-in's checks, quest-bound items, a log after a publish, the quest graph's
 * problems, and the effects planned all or none.
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { AuthoredQuest } from "@secondstaronline/data";
import { classicData } from "@secondstaronline/data/classic";
import {
  type ActiveQuest,
  abandonedItems,
  type Bag,
  bagCount,
  buildContentStore,
  type ConditionSubject,
  type ContentData,
  conditionMet,
  conditionText,
  creditGather,
  creditKill,
  creditSpeak,
  creditText,
  effectText,
  emptyBag,
  installContent,
  isQuestBound,
  NO_EQUIPMENT,
  newQuestLog,
  npcMarker,
  npcQuests,
  objectivesHave,
  objectivesMet,
  orphanedBoundItems,
  planEffects,
  type QuestLog,
  questDependents,
  questDropsFor,
  questGraphProblems,
  questStanding,
  questView,
  reconcileLog,
  takeAllWorn,
  takeFromBag,
  turnInRefusal,
  turnInTakes,
} from "@secondstaronline/shared";

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const quest = (q: Partial<AuthoredQuest> & { id: string }): AuthoredQuest => ({
  name: q.id,
  giver: "Jim",
  offer: "Offer.",
  progress: "Progress.",
  ready: "Ready.",
  done: "Done.",
  objectives: [],
  ...q,
});

/** Installs Classic with `quests` and a quest-bound Slime Gel. */
function withQuests(quests: AuthoredQuest[]): void {
  const d = structuredClone(classicData) as ContentData;
  d.authoredQuests = { quests };
  d.items.items.push({ name: "Slime Gel" });
  d.items.definitions = [{ name: "Slime Gel", questBound: true }];
  installContent(buildContentStore(d));
}

afterEach(() => {
  installContent(buildContentStore(classicData));
});

const subject = (log: QuestLog, o: Partial<ConditionSubject> = {}): ConditionSubject => ({
  level: 5,
  skills: Array(38).fill(0),
  classCode: 1,
  faction: null,
  counters: {},
  questDone: (id) => log.done.some((d) => d.quest === id),
  ...o,
});

const bagWith = (...lines: [string, number][]): Bag => {
  const bag = emptyBag();
  lines.forEach(([item, qty], i) => {
    bag[i] = { item, qty };
  });
  return bag;
};

const CULL = quest({
  id: "slime-cull",
  name: "Slime Cull",
  turnIn: "Missie",
  objectives: [
    { id: "slimes", kill: "Slime", count: 3 },
    { id: "kanta", speak: "Kanta" },
  ],
  rewards: [{ gold: 50 }, { xp: 100 }],
  choose: [{ item: "Apple" }, { item: "Ale", qty: 2 }],
});
const GEL = quest({
  id: "slime-gel",
  giver: "Kanta",
  requires: [{ questDone: "slime-cull" }, { level: 3 }],
  objectives: [
    {
      id: "gel",
      collect: "Slime Gel",
      count: 2,
      drops: [{ monster: "Slime", oneIn: 2 }],
    },
    { id: "ore", gather: "Mining", count: 2 },
  ],
});

describe("offering a quest", () => {
  test("an NPC offers a quest it gives while every prerequisite holds, and lists it with the giver's !", () => {
    withQuests([CULL, GEL]);
    const log = newQuestLog();
    expect(npcQuests("jim", log, subject(log), emptyBag(), NOW).map((l) => l.state)).toEqual([
      "available",
    ]);
    expect(npcMarker("Jim", log, subject(log), emptyBag(), NOW)).toBe("available");
    // Kanta's quest needs Slime Cull finished.
    expect(questStanding(GEL, log, subject(log), NOW)).toEqual({
      kind: "locked",
      unmet: "Finished Slime Cull",
    });
    expect(npcMarker("Kanta", log, subject(log), emptyBag(), NOW)).toBeNull();
  });

  test("once: a finished quest is never offered again; a cooldown waits its hours; any time at once", () => {
    withQuests([CULL]);
    const log: QuestLog = { active: [], done: [{ quest: "slime-cull", times: 1, lastAt: NOW }] };
    expect(questStanding(CULL, log, subject(log), NOW + 1000 * HOUR).kind).toBe("done");
    const daily = { ...CULL, repeat: { cooldownHours: 24 } };
    expect(questStanding(daily, log, subject(log), NOW + 23 * HOUR)).toEqual({
      kind: "cooldown",
      until: NOW + 24 * HOUR,
    });
    expect(questStanding(daily, log, subject(log), NOW + 24 * HOUR).kind).toBe("available");
    expect(questStanding({ ...CULL, repeat: {} }, log, subject(log), NOW).kind).toBe("available");
  });

  test("a quest in hand is listed at the NPC it is turned in to, grey until ready, then yellow", () => {
    withQuests([CULL]);
    const log: QuestLog = {
      active: [{ quest: "slime-cull", counts: { slimes: 3 }, startedAt: NOW }],
      done: [],
    };
    // Not at the giver (it turns in elsewhere), and at Missie, still in progress.
    expect(npcQuests("Jim", log, subject(log), emptyBag(), NOW)).toEqual([]);
    expect(npcMarker("Missie", log, subject(log), emptyBag(), NOW)).toBe("active");
    creditSpeak(log, "Kanta");
    expect(npcMarker("Missie", log, subject(log), emptyBag(), NOW)).toBe("ready");
  });
});

describe("conditions", () => {
  test("each condition reads what it names", () => {
    const log = newQuestLog();
    const s = subject(log, {
      level: 10,
      skills: classicData.classes.skills.map((k) => (k.skill === "Mining" ? 30 : 0)),
      classCode: 1,
      faction: "Mage",
      counters: { Fire: 40 },
    });
    expect(conditionMet({ level: 10 }, s)).toBe(true);
    expect(conditionMet({ level: 11 }, s)).toBe(false);
    expect(conditionMet({ skill: "mining", atLeast: 30 }, s)).toBe(true);
    expect(conditionMet({ skill: "Mining", atLeast: 31 }, s)).toBe(false);
    expect(conditionMet({ classes: [1] }, s)).toBe(true);
    expect(conditionMet({ classes: [2] }, s)).toBe(false);
    expect(conditionMet({ faction: "mage" }, s)).toBe(true);
    expect(conditionMet({ faction: "warrior" }, s)).toBe(false);
    expect(conditionMet({ counter: "Fire", atLeast: 30, atMost: 40 }, s)).toBe(true);
    expect(conditionMet({ counter: "Fire", atMost: 39 }, s)).toBe(false);
    expect(conditionText({ skill: "Mining", atLeast: 30 })).toBe("Mining 30");
  });

  test("not finished: a quest in hand still counts as not finished; finishing it shuts the condition", () => {
    withQuests([CULL]);
    const log = newQuestLog();
    expect(conditionMet({ questNotDone: "slime-cull" }, subject(log))).toBe(true);
    // Sol's review: only finishing counts, as the requirement says (a turn-in checks it again).
    log.active.push({ quest: "slime-cull", counts: {}, startedAt: NOW });
    expect(conditionMet({ questNotDone: "slime-cull" }, subject(log))).toBe(true);
    log.active = [];
    log.done.push({ quest: "slime-cull", times: 1, lastAt: NOW });
    expect(conditionMet({ questNotDone: "slime-cull" }, subject(log))).toBe(false);
    expect(conditionMet({ questDone: "slime-cull" }, subject(log))).toBe(true);
  });
});

describe("progress", () => {
  test("kills, gathers and speaks count up to what they need, by objective id", () => {
    withQuests([CULL, GEL]);
    const log: QuestLog = {
      active: [
        { quest: "slime-cull", counts: {}, startedAt: NOW },
        { quest: "slime-gel", counts: {}, startedAt: NOW },
      ],
      done: [],
    };
    for (let i = 0; i < 4; i++) {
      creditKill(log, "slime");
    }
    expect(log.active[0]?.counts).toEqual({ slimes: 3 });
    expect(creditKill(log, "Orc")).toEqual([]);
    const credited = creditGather(log, "mining", "a1");
    expect(credited.map(creditText)).toEqual(["slime-gel: Mining 1/2"]);
    expect(creditGather(log, "Fishing", null)).toEqual([]);
    expect(creditSpeak(log, "KANTA").map(creditText)).toEqual(["Slime Cull: spoke to Kanta."]);
    // A gather narrowed to a tile counts only there.
    const tiled = quest({
      id: "t",
      objectives: [{ id: "o1", gather: "Mining", count: 1, tile: "b2" }],
    });
    withQuests([tiled]);
    const l2: QuestLog = { active: [{ quest: "t", counts: {}, startedAt: NOW }], done: [] };
    expect(creditGather(l2, "Mining", "a1")).toEqual([]);
    expect(creditGather(l2, "Mining", "b2")).toHaveLength(1);
  });

  test("a collect objective is what the bag holds now; quest-only drops stop once it is met", () => {
    withQuests([CULL, GEL]);
    const log: QuestLog = {
      active: [{ quest: "slime-gel", counts: { ore: 2 }, startedAt: NOW }],
      done: [],
    };
    const bag = bagWith(["Slime Gel", 1]);
    const a = log.active[0];
    if (!a) {
      throw new Error("no quest");
    }
    expect(objectivesMet(GEL, a, bag)).toBe(false);
    expect(questDropsFor(log, "Slime", bag)).toEqual([
      { item: "Slime Gel", oneIn: 2, quest: "slime-gel" },
    ]);
    expect(questDropsFor(log, "Orc", bag)).toEqual([]);
    bag[1] = { item: "slime gel", qty: 1 };
    expect(bagCount(bag, "Slime Gel")).toBe(2);
    expect(objectivesMet(GEL, a, bag)).toBe(true);
    expect(questDropsFor(log, "Slime", bag)).toEqual([]);
    expect(questView(GEL, a, bag).objectives).toEqual([
      { text: "Bring Slime Gel", have: 2, need: 2 },
      { text: "Mining", have: 2, need: 2 },
    ]);
  });
});

describe("turning in", () => {
  test("every objective, then the pick, is checked; collected items are taken unless kept", () => {
    withQuests([CULL, GEL]);
    const a: ActiveQuest = { quest: "slime-cull", counts: { slimes: 3 }, startedAt: NOW };
    expect(turnInRefusal(CULL, a, emptyBag(), 0)).toBe("You have not finished everything yet.");
    a.counts = { slimes: 3, kanta: 1 };
    expect(turnInRefusal(CULL, a, emptyBag(), null)).toBe("Pick one of the rewards first.");
    expect(turnInRefusal(CULL, a, emptyBag(), 2)).toBe("Pick one of the rewards first.");
    expect(turnInRefusal(CULL, a, emptyBag(), 1, "2 x Ale")).toBeNull();
    // The pick is the one the player saw: a list changed since (another reward at that place) is
    // refused rather than given (Sol's review).
    expect(turnInRefusal(CULL, a, emptyBag(), 1, "Apple")).toBe(
      "The rewards have changed since you looked: pick again.",
    );
    expect(turnInRefusal(CULL, a, emptyBag(), 1)).toBe(
      "The rewards have changed since you looked: pick again.",
    );
    expect(turnInTakes(GEL)).toEqual([{ item: "Slime Gel", qty: 2 }]);
    const kept = quest({
      id: "k",
      objectives: [{ id: "o1", collect: "Apple", count: 1, keepsItems: true }],
    });
    expect(turnInTakes(kept)).toEqual([]);
    const bag = bagWith(["Apple", 1], ["Apple", 3]);
    expect(takeFromBag(bag, "Apple", 5)).toBe(false);
    expect(bag[0]).toEqual({ item: "Apple", qty: 1 });
    expect(takeFromBag(bag, "Apple", 2)).toBe(true);
    expect(bag.slice(0, 2)).toEqual([null, { item: "Apple", qty: 2 }]);
  });

  test("effects are planned on copies: one with no room in the bag fails them all", () => {
    const rng = { random: (n: number) => n };
    const bag = bagWith(
      ...Array.from({ length: 15 }, (_, i) => [`Thing ${i}`, 1] as [string, number]),
    );
    const r = planEffects([{ gold: 5 }, { item: "Apple" }], { bag, gold: 10 }, {}, rng);
    expect(r).toEqual({ ok: false, reason: "bagFull" });
    expect(bag[14]).toEqual({ item: "Thing 14", qty: 1 });
    bag[3] = null;
    const ok = planEffects(
      [
        { gold: 5 },
        { item: "Apple", qty: 2 },
        { xp: 40 },
        { skill: "Mining", xp: 9 },
        { counter: "Fire", add: 2 },
      ],
      { bag, gold: 10 },
      { Fire: 25 },
      rng,
    );
    if (!ok.ok) {
      throw new Error("refused");
    }
    expect(ok.plan.gold).toBe(15);
    expect(ok.plan.bag[3]).toEqual({ item: "Apple", qty: 2 });
    expect(bag[3]).toBeNull();
    expect(ok.plan.xp).toEqual([40]);
    expect(ok.plan.skillXp).toEqual([{ skill: "Mining", xp: 9 }]);
    expect(ok.plan.counters.Fire).toBe(27);
    expect(ok.plan.countersChanged).toBe(true);
    expect(
      [{ item: "Ale", qty: 2 }, { gold: 5 }, { warp: "x3y7", x: 2, y: 4 }].map(effectText),
    ).toEqual(["2 x Ale", "5 gold", "A journey to x3y7"]);
  });
});

describe("review fixes", () => {
  test("two collect objectives naming one item share the bag as the turn-in takes it", () => {
    const pelts = quest({
      id: "pelts",
      objectives: [
        { id: "a", collect: "Apple", count: 3 },
        { id: "b", collect: "Apple", count: 3 },
        { id: "c", collect: "Apple", count: 1, keepsItems: true },
      ],
    });
    withQuests([pelts]);
    const a: ActiveQuest = { quest: "pelts", counts: {}, startedAt: NOW };
    expect(objectivesHave(pelts, a, bagWith(["Apple", 3]))).toEqual([3, 0, 0]);
    expect(objectivesMet(pelts, a, bagWith(["Apple", 3]))).toBe(false);
    expect(objectivesHave(pelts, a, bagWith(["Apple", 7]))).toEqual([3, 3, 1]);
    expect(objectivesMet(pelts, a, bagWith(["Apple", 7]))).toBe(true);
  });

  test("skill levels are an effect of their own, for any skill", () => {
    const rng = { random: (n: number) => n };
    const r = planEffects([{ skill: "Slash", levels: 2 }], { bag: emptyBag(), gold: 0 }, {}, rng);
    if (!r.ok) {
      throw new Error("refused");
    }
    expect(r.plan.skillLevels).toEqual([{ skill: "Slash", levels: 2 }]);
    expect(effectText({ skill: "Slash", levels: 2 })).toBe("Slash +2 levels");
    expect(effectText({ item: "Ale", qty: 2 })).toBe("2 x Ale");
  });

  test("several containers given at once each get their own id (Neon's review)", () => {
    let n = 0;
    const rng = { random: () => ++n };
    const r = planEffects([{ item: "Crate", qty: 2 }], { bag: emptyBag(), gold: 0 }, {}, rng);
    if (!r.ok) {
      throw new Error("refused");
    }
    const crates = r.plan.bag.flatMap((l) => (l ? [l] : []));
    expect(crates).toHaveLength(2);
    expect(crates.every((l) => l.qty === 1 && l.item.startsWith("Crate#"))).toBe(true);
    expect(crates[0]?.item).not.toBe(crates[1]?.item);
  });

  test("a deleted quest's quest items are orphans; an item a quest still names is not", () => {
    withQuests([GEL]);
    const equip = { ...NO_EQUIPMENT };
    expect(orphanedBoundItems(bagWith(["Slime Gel", 2]), equip)).toEqual([]);
    withQuests([CULL]);
    expect(orphanedBoundItems(bagWith(["Slime Gel", 2], ["Apple", 1]), equip)).toEqual([
      "Slime Gel",
    ]);
    const worn = { ...NO_EQUIPMENT, ring: "Slime Gel" };
    expect(orphanedBoundItems(emptyBag(), worn)).toEqual(["Slime Gel"]);
    expect(takeAllWorn(worn, "slime gel")).toBe(1);
    expect(worn.ring).toBe(NO_EQUIPMENT.ring);
  });
});

describe("quest-bound items", () => {
  test("an item definition marks an item quest-bound; abandoning takes those no other quest needs", () => {
    withQuests([CULL, GEL]);
    expect(isQuestBound("Slime Gel")).toBe(true);
    expect(isQuestBound("slime gel")).toBe(true);
    expect(isQuestBound("Apple")).toBe(false);
    const log: QuestLog = {
      active: [{ quest: "slime-gel", counts: {}, startedAt: NOW }],
      done: [],
    };
    expect(abandonedItems(log, "slime-gel")).toEqual(["Slime Gel"]);
    const twin = { ...GEL, id: "slime-gel-2" };
    withQuests([CULL, GEL, twin]);
    log.active.push({ quest: "slime-gel-2", counts: {}, startedAt: NOW });
    expect(abandonedItems(log, "slime-gel")).toEqual([]);
  });
});

describe("a log after a publish", () => {
  test("removed objectives lose their progress, new ones start at 0, a lowered count is cut, a deleted quest is cancelled but its record stays", () => {
    const edited = quest({
      id: "slime-cull",
      objectives: [
        { id: "slimes", kill: "Slime", count: 2 },
        { id: "orcs", kill: "Orc", count: 1 },
      ],
    });
    withQuests([edited]);
    const log: QuestLog = {
      active: [
        { quest: "slime-cull", counts: { slimes: 3, kanta: 1 }, startedAt: NOW },
        { quest: "gone", counts: { a: 1 }, startedAt: NOW },
      ],
      done: [{ quest: "gone", times: 1, lastAt: NOW }],
    };
    expect(reconcileLog(log)).toEqual({ cancelled: ["gone"], changed: true });
    expect(log.active).toEqual([{ quest: "slime-cull", counts: { slimes: 2 }, startedAt: NOW }]);
    expect(log.done).toEqual([{ quest: "gone", times: 1, lastAt: NOW }]);
    expect(reconcileLog(log)).toEqual({ cancelled: [], changed: false });
  });
});

describe("the quest graph", () => {
  test("a loop of prerequisites, a quest needing X both finished and not finished, and one needing both of two exclusive branches are problems", () => {
    const a = quest({ id: "a", requires: [{ questDone: "c" }] });
    const b = quest({ id: "b", requires: [{ questDone: "a" }] });
    const c = quest({ id: "c", requires: [{ questDone: "b" }] });
    const loop = questGraphProblems([a, b, c]);
    expect(loop).toHaveLength(1);
    expect(loop[0]?.message).toContain("round the loop");
    const x = quest({ id: "x" });
    const y = quest({ id: "y", requires: [{ questDone: "x" }] });
    const bad = quest({ id: "bad", requires: [{ questDone: "y" }, { questNotDone: "x" }] });
    const branchA = quest({ id: "branch-a", requires: [{ questNotDone: "branch-b" }] });
    const branchB = quest({ id: "branch-b", requires: [{ questNotDone: "branch-a" }] });
    expect(questGraphProblems([x, y, bad, branchA, branchB])).toEqual([
      {
        quest: "bad",
        message: "needs x finished and x not finished: no character can ever be offered it",
      },
    ]);
    // Neon's case: A needs B and C finished, and B and C each shut the other.
    const both = quest({
      id: "both",
      requires: [{ questDone: "branch-a" }, { questDone: "branch-b" }],
    });
    expect(questGraphProblems([branchA, branchB, both])).toEqual([
      {
        quest: "both",
        message:
          "needs both branch-a and branch-b finished, and each shuts the other: no character can ever be offered it",
      },
    ]);
    expect(questDependents([x, y, bad], "x").map((d) => [d.quest.id, d.how])).toEqual([
      ["y", "finished"],
      ["bad", "notFinished"],
    ]);
  });
});
