/**
 * Pack-level rule switches: settings a pack can choose, each defaulting to Classic's behaviour. Each
 * is checked with the switch on, and Classic (the switch left out) is pinned unchanged.
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { BalanceData } from "@secondstaronline/data";
import { classicData } from "@secondstaronline/data/classic";

import { buildContentStore, type ContentData, installContent } from "../../src/content/store.ts";
import { dodgeFromRange } from "../../src/rules/combat/armour.ts";
import { monsterHitsPlayer, swingCooldowns } from "../../src/rules/combat/combat.ts";
import {
  type Fighter,
  NO_EQUIPMENT,
  NO_FACTION,
  skillIndex,
} from "../../src/rules/core/fighter.ts";
import type { Rng } from "../../src/rules/core/lingo.ts";
import { rollYield } from "../../src/rules/crafting/gather.ts";
import { equipSlotFor, useItem } from "../../src/rules/inventory/equip.ts";
import { paperdollLayers } from "../../src/rules/inventory/paperdoll.ts";
import { type LootLine, rollKillLoot, rollLoot } from "../../src/rules/monsters/loot.ts";
import { advancedLines, advancedText } from "../../src/rules/progression/progress.ts";
import {
  checkLevelUp,
  levelUpLines,
  type Vitals,
} from "../../src/rules/progression/progression.ts";
import { spellHitOnMonster } from "../../src/rules/spells/spells.ts";

/** A random source with fixed results, repeating the last one when exhausted. */
function scripted(results: readonly number[]): Rng & { calls: number[] } {
  let i = 0;
  const calls: number[] = [];
  return {
    calls,
    random(n) {
      calls.push(n);
      const r = results[Math.min(i, results.length - 1)] ?? 0;
      i += 1;
      return n >= 1 ? Math.min(r, n) : 0;
    },
  };
}

/** Installs Classic with the test's own changes to its data. */
function install(change: (d: ContentData) => void = () => {}) {
  const d = structuredClone(classicData) as ContentData;
  change(d);
  installContent(buildContentStore(d));
}

/** Classic with some balance rows merged into its own. */
function withBalance(over: { [K in keyof BalanceData]?: Partial<NonNullable<BalanceData[K]>> }) {
  install((d) => {
    const b = d.balance as Record<string, unknown>;
    for (const [k, v] of Object.entries(over)) {
      b[k] = { ...(b[k] as object), ...v };
    }
  });
}

afterEach(() => install());

const slime: LootLine[] = [
  { item: "2 Gold", oneIn: 1 },
  { item: "3 Gold", oneIn: 1 },
  { item: "12 Gold", oneIn: 5 },
  { item: "Leather Armor", oneIn: 60 },
];

describe("loot: one line (Classic) or every line", () => {
  test("Classic rolls one line, then its chance, exactly as rollLoot", () => {
    const a = scripted([3, 1]);
    const b = scripted([3, 1]);
    expect(rollKillLoot(slime, a)).toEqual([rollLoot(slime, b) as string]);
    expect(a.calls).toEqual(b.calls);
    expect(rollKillLoot(slime, scripted([3, 2]))).toEqual([]);
    expect(rollKillLoot(null, scripted([1]))).toEqual([]);
  });
  test("every line rolls on its own, in order, and every hit drops", () => {
    withBalance({ drops: { lootRoll: "everyLine" } });
    const rng = scripted([1, 1, 1, 2]);
    expect(rollKillLoot(slime, rng)).toEqual(["2 Gold", "3 Gold", "12 Gold"]);
    expect(rng.calls).toEqual([1, 1, 5, 60]);
    expect(rollKillLoot(slime, scripted([2]))).toEqual(["2 Gold", "3 Gold"]);
    expect(rollKillLoot([], scripted([1]))).toEqual([]);
  });
});

describe("a new level can fill HP and SP", () => {
  const v = (): Vitals => ({
    level: 2,
    hp: 3,
    hpMax: 20,
    sp: 1,
    spMax: 20,
    exp: 400,
    expNeeded: 400,
  });
  test("Classic: the level adds its HP and SP max but heals nothing", () => {
    const x = v();
    expect(checkLevelUp(x)).toBe(1);
    expect(x).toMatchObject({ level: 3, hp: 3, hpMax: 21, sp: 1, spMax: 21 });
  });
  test("levelUpHeal full: HP and SP are full after the level", () => {
    withBalance({ levels: { levelUpHeal: "full" } });
    const x = v();
    expect(checkLevelUp(x)).toBe(1);
    expect(x).toMatchObject({ level: 3, hp: 21, hpMax: 21, sp: 21, spMax: 21 });
    // No level gained, no heal.
    const y = { ...v(), exp: 0 };
    checkLevelUp(y);
    expect(y.hp).toBe(3);
  });
});

describe("food can stop healing when you are full", () => {
  const vit = (hunger: number) => ({ hp: 5, hpMax: 50, sp: 5, spMax: 50, hunger });
  test("Classic: food heals below 35,000 and is refused at it", () => {
    const fed = useItem("Fish", vit(20_000), scripted([4]));
    expect(fed.consume).toBe(true);
    expect(fed.hp).toBe(14);
    const full = useItem("Fish", vit(35_000), scripted([4]));
    expect(full.consume).toBe(false);
    expect(full.lines).toEqual(["You're stuffed!"]);
  });
  test("healBelow: at or above it food fills you up but heals nothing, and is never refused", () => {
    withBalance({
      hunger: {
        stuffed: 50_000,
        stuffedRefuses: "none",
        healBelow: 37_500,
        fullText: "You are no longer hungry.",
      },
    });
    const below = useItem("Fish", vit(30_000), scripted([4]));
    expect(below.hp).toBe(14);
    expect(below.hunger).toBe(32_400);
    expect(below.lines).not.toContain("You are no longer hungry.");
    // The meal that crosses the line still heals, and says so.
    const crossing = useItem("Fish", vit(36_000), scripted([4]));
    expect(crossing.hp).toBe(14);
    expect(crossing.lines.at(-1)).toBe("You are no longer hungry.");
    const rng = scripted([4]);
    const at = useItem("Fish", vit(37_500), rng);
    expect(at.consume).toBe(true);
    expect(at.hp).toBe(5);
    expect(at.hunger).toBe(39_900);
    expect(rng.calls).toEqual([]);
    expect(at.lines.at(-1)).toBe("You are no longer hungry.");
    // Stuffed refuses nothing, even at the most hunger can be.
    expect(useItem("Fish", vit(50_000), scripted([4])).consume).toBe(true);
  });
});

describe("parry and block: a bonus off the range", () => {
  const zero: Fighter = {
    level: 1,
    str: 1,
    sta: 1,
    int: 1,
    wis: 1,
    skills: Array.from({ length: 40 }, () => 0),
    equip: { ...NO_EQUIPMENT },
    faction: { ...NO_FACTION },
    attackBonus: 0,
    wanted: false,
  };
  test("dodgeFromRange: the last step's range less the bonus, one draw", () => {
    const ladder: [number, number][] = [
      [20, 85],
      [30, 80],
    ];
    const rng = scripted([7]);
    expect(dodgeFromRange(90, ladder, 25, 5, rng)).toBe(7);
    expect(rng.calls).toEqual([80]);
    const low = scripted([1]);
    dodgeFromRange(90, ladder, 0, 5, low);
    expect(low.calls).toEqual([85]);
    const big = scripted([1]);
    dodgeFromRange(3, [], 0, 10, big);
    expect(big.calls).toEqual([1]);
  });
  test("Classic: a monster's hit draws the base roll, then one roll per ladder step passed", () => {
    const rng = scripted([2, 2, 2, 2]);
    monsterHitsPlayer(5, zero, 0, rng);
    expect(rng.calls).toEqual([3, 90, 90]);
  });
  test("a monster's own base roll, and one draw each with the bonus off the range", () => {
    withBalance({ combat: { monsterDodgeBaseRandomN: 40, dodgeBonus: "fromRange" } });
    const rng = scripted([2, 2, 2, 2]);
    monsterHitsPlayer(5, zero, 0, rng);
    expect(rng.calls).toEqual([3, 40, 40]);
  });
});

describe("healing spells can pass through monsters", () => {
  test("Classic: Minor Heal heals a monster and hurts the undead", () => {
    expect(spellHitOnMonster("minor heal-3", {}, 0, 1, scripted([1]))).toMatchObject({
      heal: true,
    });
    expect(
      spellHitOnMonster("major heal-3", { hurtByHealing: true }, 0, 1, scripted([1])),
    ).toMatchObject({ heal: false });
  });
  test("onMonster passes: no hit at all, on the living or the undead", () => {
    install((d) => {
      for (const r of d.balance?.spellEffects ?? []) {
        if (r.effect === "Minor Heal" || r.effect === "Major Heal") {
          r.onMonster = "passes";
        }
      }
    });
    const rng = scripted([1]);
    expect(spellHitOnMonster("minor heal-3", {}, 0, 1, rng)).toBeNull();
    expect(spellHitOnMonster("major heal-3", { hurtByHealing: true }, 0, 1, rng)).toBeNull();
    expect(rng.calls).toEqual([]);
    // Replenish keeps its own row's setting.
    expect(spellHitOnMonster("replenish-3", {}, 0, 1, scripted([1]))).toMatchObject({
      heal: true,
    });
  });
});

/** Answers each `random(n)` from its own queue, else `n` (never a 1 unless n is 1). */
function byN(queues: Record<number, number[]> = {}): Rng & { calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    random(n) {
      calls.push(n);
      const q = queues[n];
      return q && q.length > 0 ? (q.shift() as number) : n;
    },
  };
}

describe("ore tables: crystals, chunks and a fallback", () => {
  test("Classic: a strike rolls its crystal and the three chunks, then the find", () => {
    const rng = byN({ 5: [1] });
    expect(rollYield("Mining", 0, rng)).toBe("1 Blue Crystal");
    expect(rng.calls).toEqual([100, 130, 230, 5]);
    expect(rollYield("Mining", 0, byN({ 130: [1], 5: [1] }))).toBe("Chunk of Steel");
  });
  test("one tool's table finds crystals only, another's chunks or else its fallback", () => {
    install((d) => {
      d.gather.yields.Crystals = { kind: "ore", chunks: false };
      d.gather.yields.Chunks = { kind: "ore", crystals: false, fallback: "Chunk of Coal" };
      d.gather.yields.Bare = { kind: "ore", crystals: false };
    });
    const crystals = byN({ 100: [1], 5: [1] });
    expect(rollYield("Crystals", 0, crystals)).toBe("1 Blue Crystal");
    expect(crystals.calls).toEqual([5]);
    expect(rollYield("Chunks", 0, byN({ 5: [1] }))).toBe("Chunk of Coal");
    expect(rollYield("Chunks", 0, byN({ 100: [1], 5: [1] }))).toBe("Chunk of Iron");
    expect(rollYield("Chunks", 0, byN({ 230: [1], 5: [1] }))).toBe("Chunk of Star");
    expect(rollYield("Chunks", 0, byN({}))).toBeNull();
    expect(rollYield("Bare", 0, byN({ 5: [1] }))).toBeNull();
  });
});

describe("swing speed-ups add up", () => {
  const ring = { ...NO_EQUIPMENT, ring: "Ring of Quickness" };
  test("Classic: the Ring of Quickness sets both delays to 10", () => {
    expect(swingCooldowns(ring, [])).toEqual({ atDelay: 10, actionDelay: 10 });
    expect(swingCooldowns(NO_EQUIPMENT, [])).toEqual({ atDelay: 14, actionDelay: 14 });
  });
  test("speedUp rows take frames off and stack, never below 1", () => {
    install((d) => {
      d.itemRules.swing.cooldowns = [
        { slot: "ring", match: "exact", pattern: "Ring of Quickness", speedUp: 1 },
        { slot: "ring", match: "contains", pattern: "Wings", speedUp: 2 },
        { slot: "weapon", match: "exact", pattern: "Long Sword", speedUp: 2 },
        { slot: "weapon", match: "exact", pattern: "Club", atDelay: 2, actionDelay: 2 },
      ];
    });
    expect(swingCooldowns(ring, [])).toEqual({ atDelay: 13, actionDelay: 13 });
    expect(swingCooldowns({ ...NO_EQUIPMENT, ring: "Angel Wings" }, [])).toEqual({
      atDelay: 12,
      actionDelay: 12,
    });
    expect(
      swingCooldowns({ ...NO_EQUIPMENT, ring: "Angel Wings", weapon: "Long Sword" }, []),
    ).toEqual({ atDelay: 10, actionDelay: 10 });
    expect(swingCooldowns({ ...NO_EQUIPMENT, ring: "Angel Wings", weapon: "Club" }, [])).toEqual({
      atDelay: 1,
      actionDelay: 1,
    });
  });
});

describe("{level} in the skill and level lines", () => {
  test("Classic: the lines are 1.6's, with no level in them", () => {
    const skills = Array.from({ length: 40 }, () => 0);
    const punch = skillIndex("Punch");
    skills[punch] = 12;
    expect(advancedLines(punch, 1, skills)).toEqual(["You have advanced in the art of Punch!"]);
    expect(levelUpLines(5, 2)).toEqual([
      "You have become more powerful!",
      "You have become more powerful!",
    ]);
  });
  test("a world's lines name each level reached", () => {
    install((d) => {
      d.classes.progression.line = "You have advanced to level {level} in the art of {skill}.";
      d.classes.progression.levelUpLine = "You have advanced to level {level}.";
    });
    const skills = Array.from({ length: 40 }, () => 0);
    const punch = skillIndex("Punch");
    skills[punch] = 12;
    expect(advancedLines(punch, 2, skills)).toEqual([
      "You have advanced to level 11 in the art of Punch.",
      "You have advanced to level 12 in the art of Punch.",
    ]);
    expect(advancedText("Punch", 30)).toBe("You have advanced to level 30 in the art of Punch.");
    expect(levelUpLines(5, 2)).toEqual([
      "You have advanced to level 4.",
      "You have advanced to level 5.",
    ]);
  });
});

describe("the accessory slot (stored as 1.6's Ring slot)", () => {
  test("an item marked for it equips there, and its worn picture draws on the character", () => {
    install((d) => {
      d.itemRules.equip.slots.push({ match: "contains", pattern: "Wings", slot: "Ring" });
    });
    expect(equipSlotFor("Angel Wings")).toBe("Ring");
    const layers = paperdollLayers(
      { head: 1, equip: { ...NO_EQUIPMENT, ring: "Angel Wings" } },
      "F1",
      "S",
    );
    expect(layers).toContain("Angel Wings-F1-S");
    // Classic's rings still draw nothing (their alias), as before.
    expect(
      paperdollLayers(
        { head: 1, equip: { ...NO_EQUIPMENT, ring: "Ring of Quickness" } },
        "F1",
        "S",
      ),
    ).not.toContain("Ring of Quickness-F1-S");
  });
});
