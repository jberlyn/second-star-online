/**
 * Golden tests for the gathering rules: each test pins one behaviour of 1.6, or one fixed 1.6 bug
 * ("bug fixed:").
 */
import { describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";

import {
  buildContentStore,
  type ContentData,
  content,
  installContent,
} from "../../src/content/store.ts";
import { NO_FACTION, skillIndex } from "../../src/rules/core/fighter.ts";
import type { Rng } from "../../src/rules/core/lingo.ts";
import {
  asksAboutTreasure,
  buildTreasure,
  canPlant,
  castLine,
  catchesFor,
  catchShares,
  FISHING_LAYERS,
  fishCheck,
  fishingOffset,
  fishingSpot,
  fishingTrains,
  harvestNode,
  harvestNodes,
  harvestUsesUp,
  hitCounter,
  hitsPerSuccess,
  isFishingWater,
  newGatherCounters,
  nodeChance,
  nodeTier,
  nodeTool,
  orePool,
  pickCatch,
  type RegrowthHooks,
  regrowthFrame,
  rollMiningFind,
  rollYield,
  rumourLine,
  seedTile,
  sprinkleOffset,
  swingHarvests,
  TREASURE,
  tierText,
  tileAt,
  toolCan,
  toolUses,
  underOk,
  wateredTile,
  withTile,
  workedNode,
} from "../../src/rules/crafting/gather.ts";
import { oddsAt, rollChance } from "../../src/rules/crafting/odds.ts";
import { train } from "../../src/rules/progression/progress.ts";

/** Skill `skill` at `value`, trained once from `source`: whether it rose. */
function gainAt(skill: string, source: "gather" | "craft", value: number, rng: Rng): boolean {
  const skills = content().classes.skills.map(() => 0);
  skills[skillIndex(skill)] = value;
  const t = { level: 1, str: 1, sta: 1, int: 1, wis: 1, skills, faction: NO_FACTION };
  return train(t, skillIndex(skill), source, rng) === 1;
}

/** A cast of the line and, as the server does next, the Fishing gain (the `gather` source). */
function fish(skill: number, left: number, rng: Rng) {
  const r = castLine(skill, left, rng);
  const gained = r.trainsCast && gainAt("Fishing", "gather", skill, rng);
  return { fish: r.fish, gained, antiMacro: r.antiMacro };
}

/** Answers `random(n)` from per-n queues; otherwise `n` (never 1 unless n = 1). */
function rngByN(queues: Record<number, number[]> = {}): Rng & { calls: number[] } {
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

const row = (codes: string[]) => codes.join(" ");
const grass = Array.from({ length: 12 }, () => row(Array(17).fill("G3")));

describe("tools and counters", () => {
  test('Classic\'s tools: an axe contains "Axe" (Gold Axe too); the rest are exact', () => {
    expect(toolCan("Gold Axe", "Chop")).toEqual({ can: "Chop", tier: 1, counter: "Axe" });
    expect(toolCan("Shovel", "Dig")?.counter).toBe("Shovel");
    expect(toolCan("Golden Shovel", "Dig")).toBeNull();
    expect(toolCan("ice hammer", "Mine")?.counter).toBe("Ice Hammer");
    expect(toolCan("Fire Hammer", "Mine")?.counter).toBe("Fire Hammer");
    expect(toolCan("Watering Bucket", "Water")?.counter).toBe("Watering Bucket");
    expect(toolCan("Fishing Pole", "Fish")?.counter).toBe("Fishing");
    expect(toolUses("Long Sword")).toEqual([]);
  });

  test("Classic's nodes: each hammer works only its own rock; any axe fells a tree", () => {
    const rock = harvestNode("B8");
    const ice = harvestNode("1g");
    const tree = harvestNode("S3");
    expect(rock?.becomes).toBe("O8");
    expect(ice?.becomes).toBe("0Z");
    expect(harvestNode("G1")).toBeNull();
    expect(harvestNode("")).toBeNull();
    if (!rock || !ice || !tree) {
      throw new Error("Classic's nodes are missing");
    }
    expect(nodeTool("Mining Hammer", rock)?.counter).toBe("Mining Hammer");
    expect(nodeTool("Ice Hammer", rock)).toBeNull();
    expect(nodeTool("Mining Hammer", ice)).toBeNull();
    expect(nodeTool("Ice Hammer", ice)?.counter).toBe("Ice Hammer");
    expect(nodeTool("Gold Axe", tree)?.counter).toBe("Axe");
    expect(nodeTool("Shovel", tree)).toBeNull();
    expect(nodeTier(tree)).toBe(1);
    expect(tierText(tree)).toBe("You need a better tool to chop this.");
  });

  test("nodes may share a tile: the first one the swung tool can work decides", () => {
    const d = structuredClone(classicData) as ContentData;
    d.gather.harvest.push({
      tile: "B8",
      can: "Mine",
      tools: ["Ice Hammer"],
      becomes: "0Z",
      skill: "Mining",
      gains: false,
      hitSound: null,
      successSound: null,
    });
    installContent(buildContentStore(d));
    try {
      expect(workedNode("Mining Hammer", "B8")?.node.becomes).toBe("O8");
      expect(workedNode("Ice Hammer", "B8")?.node.becomes).toBe("0Z");
      expect(workedNode("Axe", "B8")).toBeNull();
    } finally {
      installContent(buildContentStore(classicData));
    }
  });

  test("nodes may share a tile over different grounds: the ground test picks among them", () => {
    const d = structuredClone(classicData) as ContentData;
    d.gather.harvest.push({
      tile: "G3",
      can: "Dig",
      tools: ["Shovel"],
      under: ["S1"],
      becomes: "2K",
      skill: "Shoveling",
      gains: false,
      hitSound: null,
      successSound: null,
    });
    installContent(buildContentStore(d));
    try {
      const layer1 = (code: string) => Array.from({ length: 12 }, () => row(Array(17).fill(code)));
      const on = (code: string) =>
        workedNode("Shovel", "G3", (n) => underOk(n, layer1(code), 5, 5))?.node.becomes ?? null;
      expect(on("G1")).toBe("1K");
      expect(on("S1")).toBe("2K");
      expect(on("W1")).toBeNull();
    } finally {
      installContent(buildContentStore(classicData));
    }
  });

  test("bug fixed: every success takes exactly the table's number of hits, the first too", () => {
    const c = newGatherCounters();
    const hits = (skill: number) => {
      let n = 0;
      do {
        n += 1;
      } while (!hitCounter(c, "Axe", skill));
      return n;
    };
    expect(hits(0)).toBe(18); // 18 at skill >= 0
    expect(hits(0)).toBe(18);
    expect(hits(95)).toBe(3); // 3 at skill > 90
    expect(hits(95)).toBe(3);
  });

  test("bug fixed: each hammer keeps its own count", () => {
    const c = newGatherCounters();
    for (let i = 0; i < 17; i++) {
      expect(hitCounter(c, "Mining Hammer", 0)).toBe(false);
    }
    // Switching hammers starts that hammer's own count.
    expect(hitCounter(c, "Ice Hammer", 0)).toBe(false);
    expect(hitCounter(c, "Mining Hammer", 0)).toBe(true);
  });

  test("tiles off the map are EMPTY", () => {
    expect(tileAt(grass, 0, 5)).toBe("");
    expect(tileAt(grass, 5, 13)).toBe("");
    expect(tileAt(grass, 17, 12)).toBe("G3");
    expect(withTile(grass, 18, 1, "P3")).toBeNull();
    expect(tileAt(withTile(grass, 3, 4, "P3") ?? [], 3, 4)).toBe("P3");
  });

  test("bug fixed: the shovel checks the ground under every tile, on every row", () => {
    const layer1 = [
      row([...Array(16).fill("G1"), "H1"]),
      row(["D6", ...Array(16).fill("W1")]),
      ...Array.from({ length: 10 }, () => row([...Array(8).fill("O1"), ...Array(9).fill("N1")])),
    ];
    const dig = harvestNode("G3");
    if (!dig) {
      throw new Error("Classic's dig node is missing");
    }
    expect(underOk(dig, layer1, 5, 1)).toBe(true);
    expect(underOk(dig, layer1, 17, 1)).toBe(true); // H1: no longer joined to row 2
    expect(underOk(dig, layer1, 1, 2)).toBe(false); // D6
    expect(underOk(dig, layer1, 5, 2)).toBe(false); // W1 water
    expect(underOk(dig, layer1, 8, 12)).toBe(true); // O1
    expect(underOk(dig, layer1, 9, 12)).toBe(false); // N1 water
    expect(underOk(dig, layer1, 0, 5)).toBe(false); // off the map
    // A node with no ground test works anywhere.
    const tree = harvestNode("S3");
    expect(tree && underOk(tree, layer1, 1, 2)).toBe(true);
  });
});

describe("drops", () => {
  test("bug fixed: Lumberjacking 0 drops logs like any other skill", () => {
    expect(rollYield("Logs", 0, rngByN({ 3: [1] }))).toBe("Logs");
    expect(rollYield("Logs", 1, rngByN({ 3: [1] }))).toBe("Logs");
    expect(rollYield("Logs", 50, rngByN({ 3: [2] }))).toBeNull();
  });

  test("a yield table the store lacks, or none, drops nothing and draws nothing", () => {
    const rng = rngByN({ 3: [1] });
    expect(rollYield(undefined, 50, rng)).toBeNull();
    expect(rollYield("Nothing Here", 50, rng)).toBeNull();
    expect(rng.calls).toEqual([]);
  });

  test("a find: count, colour, three ore rolls, then random(5)", () => {
    const rng = rngByN({ 2: [2], 28: [8], 5: [1] });
    expect(rollMiningFind(15, rng)).toBe("2 Yellow Crystal");
    // Mining 15: count random(1) then random(2), colour random(30) then random(28) (every true line
    // draws), ore 95/125/225, find random(5).
    expect(rng.calls).toEqual([1, 2, 30, 28, 95, 125, 225, 5]);
  });

  test("bug fixed: ore odds improve as Mining rises, and never get worse at 97", () => {
    expect(orePool(0)).toBe(100);
    expect(orePool(9)).toBe(100);
    expect(orePool(10)).toBe(95);
    expect(orePool(55)).toBe(60);
    expect(orePool(96)).toBe(25);
    expect(orePool(97)).toBe(25);
    expect(orePool(100)).toBe(25);
    for (let s = 1; s <= 100; s++) {
      expect(orePool(s)).toBeLessThanOrEqual(orePool(s - 1));
    }
    // Iron, Steel (+30) and Star (+130) all roll at 97, from 25, 55 and 155.
    const rng = rngByN({ 5: [5, 5, 1] });
    expect(rollMiningFind(97, rng)).toMatch(/ Crystal$/);
    expect(rng.calls.slice(-4)).toEqual([25, 55, 155, 5]);
    expect(rollMiningFind(97, rngByN({ 25: [1], 5: [5, 5, 1] }))).toBe("Chunk of Iron");
  });

  test("Star overrides Steel overrides Iron", () => {
    const rng = rngByN({ 100: [1], 130: [1], 230: [1], 5: [1] });
    expect(rollMiningFind(1, rng)).toBe("Chunk of Star");
    expect(rollMiningFind(1, rngByN({ 100: [1], 130: [1], 5: [1] }))).toBe("Chunk of Steel");
  });

  test("bug fixed: Mining 0 finds crystals, ore and chunks", () => {
    const rng = rngByN({ 100: [1], 5: [1] });
    expect(rollMiningFind(0, rng)).toBe("Chunk of Iron");
    expect(rng.calls).toEqual([100, 130, 230, 5]);
    expect(rollMiningFind(0, rngByN({ 5: [1] }))).toBe("1 Blue Crystal");
    expect(rollYield("Mining", 0, rngByN({ 100: [1], 5: [1] }))).toBe("Chunk of Iron");
    expect(rollYield("Chunk of Ice", 5, rngByN({ 130: [1] }))).toBe("Chunk of Ice");
    expect(rollYield("Chunk of Fire", 5, rngByN({ 130: [1] }))).toBe("Chunk of Fire");
    expect(rollYield("Chunk of Fire", 0, rngByN({ 130: [1] }))).toBe("Chunk of Fire");
  });
});

describe("fishing", () => {
  test("bug fixed: W1, N1, D2 and I2 are water on either layer", () => {
    expect(["W1", "N1", "D2", "I2"].every(isFishingWater)).toBe(true);
    expect(FISHING_LAYERS).toEqual([1, 2]);
    expect(isFishingWater("G1")).toBe(false);
  });

  test("bug fixed: the splash lands on the faced water tile, whichever way the fisher faces", () => {
    // A fisher on tile (5, 5) has its point at (x·32 + 14, y·32 − 3); tile (x, y) covers stage
    // pixels x·32 − 2 … x·32 + 29 across and y·32 − 1 … y·32 + 30 down. The float meets the water
    // 31 px below the splash's point, and the ripples spread 22 px left and 21 px right of it.
    const me = { h: 5 * 32 + 14, v: 5 * 32 - 3 };
    const tileOf = (h: number, v: number) => [Math.floor((h + 2) / 32), Math.floor((v + 1) / 32)];
    for (const [facing, faced] of [
      ["N", [5, 4]],
      ["S", [5, 6]],
      ["E", [6, 5]],
      ["W", [4, 5]],
    ] as const) {
      const [dh, dv] = fishingOffset(facing);
      const at = { h: me.h + dh, v: me.v + dv };
      expect(`${facing} ${tileOf(at.h, at.v + 31)}`).toBe(`${facing} ${faced}`);
      // The tall float (frames 1-7, 11 to 34 px below the point) stays off the fisher's own tile.
      expect(`${facing} ${tileOf(at.h, at.v + 11)}`).toBe(`${facing} ${faced}`);
      expect(`${facing} ${tileOf(at.h, at.v + 34)}`).toBe(`${facing} ${faced}`);
      // Cast sideways, the ripples' near edge stays on the water: they reach the shore, not the grass.
      const [fx, fy] = faced;
      if (facing === "E" || facing === "W") {
        expect(`${facing} ${tileOf(at.h + (facing === "E" ? -22 : 21), at.v + 31)}`).toBe(
          `${facing} ${fx},${fy}`,
        );
      }
    }
  });

  test("one fish per skill range: a single fish in range is caught without a roll", () => {
    const noRoll: Rng = {
      random(n) {
        throw new Error(`rolled random(${n})`);
      },
    };
    const at = (skill: number) => pickCatch(skill, noRoll)?.fish;
    expect([at(0), at(14), at(15), at(39), at(40), at(60), at(79), at(80), at(100)]).toEqual([
      "Raw Fish",
      "Raw Fish",
      "Trout",
      "Trout",
      "Catfish",
      "Swordfish",
      "Swordfish",
      "Squid",
      "Squid",
    ]);
    expect(fishingTrains()).toEqual({ cast: true, catch: false });
  });

  test("a catch pool picks among the fish in range by weight", () => {
    const pool = [
      { fish: "Shrimp", from: 0, weight: 3, xp: 10 },
      { fish: "Trout", from: 20, weight: 1, xp: 50 },
      { fish: "Shark", from: 76, below: 90, weight: 2 },
    ];
    expect(catchesFor(10, pool).map((c) => c.fish)).toEqual(["Shrimp"]);
    expect(catchesFor(80, pool).map((c) => c.fish)).toEqual(["Shrimp", "Trout", "Shark"]);
    expect(catchesFor(90, pool).map((c) => c.fish)).toEqual(["Shrimp", "Trout"]);
    // random(6): 1-3 Shrimp, 4 Trout, 5-6 Shark.
    const picks = [1, 3, 4, 5, 6].map((r) => pickCatch(80, rngByN({ 6: [r] }), pool)?.fish);
    expect(picks).toEqual(["Shrimp", "Shrimp", "Trout", "Shark", "Shark"]);
    expect(catchShares(50, pool)).toEqual([
      { fish: "Shrimp", share: 0.75, xp: 10 },
      { fish: "Trout", share: 0.25, xp: 50 },
    ]);
    expect(pickCatch(50, rngByN(), [])).toBeNull();
  });

  test("a world can train Fishing on each catch, with the fish's own XP", () => {
    const d = structuredClone(classicData) as ContentData;
    const f = d.gather.gathering.fishing;
    if (!f) {
      throw new Error("Classic has fishing");
    }
    f.trains = { cast: false, catch: true };
    f.catches = [
      { fish: "Raw Fish", from: 0, weight: 1, xp: 10 },
      { fish: "Trout", from: 15, weight: 1 },
    ];
    installContent(buildContentStore(d));
    try {
      // A miss trains nothing.
      const miss = castLine(20, 5, rngByN());
      expect([miss.fish, miss.trainsCast, miss.trainsCatch]).toEqual([null, false, false]);
      // A catch trains, even the one that spends the tile's last allowance; Raw Fish gives 10 XP.
      const last = castLine(20, 1, rngByN({ 28: [1], 2: [1] }));
      expect(last).toEqual({
        fish: "Raw Fish",
        catchXp: 10,
        trainsCast: false,
        trainsCatch: true,
        antiMacro: 0,
      });
      // Trout names no XP of its own: the skill's own amount.
      expect(castLine(20, 5, rngByN({ 28: [1], 2: [2] })).catchXp).toBeUndefined();
      f.trains = { cast: true, catch: true };
      installContent(buildContentStore(d));
      const both = castLine(20, 5, rngByN({ 28: [1], 2: [2] }));
      expect([both.trainsCast, both.trainsCatch]).toEqual([true, true]);
    } finally {
      installContent(buildContentStore(classicData));
    }
  });

  test("bug fixed: Fishing 0 catches at the lowest skill's odds and can rise", () => {
    expect(fishCheck(0)).toBe(30);
    expect(fishCheck(1)).toBe(30);
    const rng = rngByN({ 30: [1], 16: [1] });
    expect(fish(0, 5, rng)).toEqual({ fish: "Raw Fish", gained: true, antiMacro: 4 });
    expect(rng.calls).toEqual([30, 16]);
  });

  test("bug fixed: only a catch spends the anti-macro counter; the Imp rolls every cast", () => {
    expect(fish(20, 5, rngByN({ 28: [1], 16: [1] }))).toEqual({
      fish: "Trout",
      gained: true,
      antiMacro: 4,
    });
    // No bite: the Imp still rolls while the count lasts, and a skill-up costs nothing.
    const rng = rngByN({ 16: [1] });
    expect(fish(20, 5, rng)).toEqual({ fish: null, gained: true, antiMacro: 5 });
    expect(rng.calls).toEqual([28, 16]); // FishCheck 28 at Fishing 11-20
    // At 0 nothing but the bite roll.
    const spent = rngByN({ 28: [1] });
    expect(fish(20, 0, spent)).toEqual({ fish: null, gained: false, antiMacro: 0 });
    expect(spent.calls).toEqual([28]);
  });

  test("design change: the allowance belongs to a tile; only another tile refills it", () => {
    const here = { mapId: "m", x: 5, y: 6, left: 0 };
    expect(fishingSpot(here, "m", 5, 6)).toBe(here);
    expect(fishingSpot(here, "m", 6, 6)).toEqual({ mapId: "m", x: 6, y: 6, left: 5 });
    expect(fishingSpot(here, "n", 5, 6)).toEqual({ mapId: "n", x: 5, y: 6, left: 5 });
    expect(fishingSpot(undefined, "m", 5, 6)).toEqual({ mapId: "m", x: 5, y: 6, left: 5 });
  });

  test("the last allowance goes to the catch, so no Imp roll follows", () => {
    const rng = rngByN({ 28: [1] });
    expect(fish(20, 1, rng)).toEqual({ fish: "Trout", gained: false, antiMacro: 0 });
    expect(rng.calls).toEqual([28]);
  });
});

describe("farming", () => {
  test("bug fixed: seeds plant only on SL; off the map nothing can be planted", () => {
    expect(seedTile("Seeds")).toBe("UL");
    expect(seedTile("Magic Seeds")).toBe("VL");
    expect(seedTile("Premium Seeds")).toBe("WL");
    expect(seedTile("Flower Seeds")).toBe("AM");
    expect(seedTile("Rose Seeds")).toBe("BM");
    expect(seedTile("Apple")).toBeNull();
    expect(canPlant("SL")).toBe(true);
    expect(canPlant("TL")).toBe(false);
    expect(canPlant("")).toBe(false);
    expect(canPlant("S")).toBe(false);
  });

  test("watering advances a seeded tile; anything else is wasted", () => {
    expect(wateredTile("UL")).toBe("XL");
    expect(wateredTile("BM")).toBe("DM");
    expect(wateredTile("SL")).toBeNull();
  });

  test("the sprinkle is sent on every swing not facing north", () => {
    expect(sprinkleOffset("N")).toBeNull();
    expect(sprinkleOffset("E")).toEqual([10, 25]);
    expect(sprinkleOffset("W")).toEqual([-15, 25]);
    expect(sprinkleOffset("S")).toEqual([-8, 35]);
  });
});

describe("regrowth", () => {
  const hooks = (layer2: string[], ground = false) => {
    const changes: string[] = [];
    let rows = layer2;
    const h: RegrowthHooks = {
      layer2: () => rows,
      hasGround: () => ground,
      setTile: (x, y, code) => {
        rows = withTile(rows, x, y, code) ?? rows;
        changes.push(`${x},${y}:${code}`);
      },
      produce: (x, y, item) => changes.push(`${x},${y}+${item}`),
    };
    return { h, changes };
  };

  test("a roll under 6 checks trees then rock, each sampling its own tile", () => {
    const l2 = withTile(withTile(grass, 3, 4, "P3") ?? [], 7, 8, "O8") ?? [];
    const { h, changes } = hooks(l2);
    const rng = rngByN({ 600: [5], 17: [3, 7, 1, 1], 12: [4, 8, 1, 1] });
    regrowthFrame(h, rng);
    expect(changes).toEqual(["3,4:S3", "7,8:B8"]);
  });

  test("CheckVeg makes at most one change: grown → seeded, seeded → soil", () => {
    const { h, changes } = hooks(withTile(grass, 2, 2, "XL") ?? []);
    // r = 2: trees, rock, ice, fire, holes, veg (all on (2, 2)), DoVeg.
    regrowthFrame(h, rngByN({ 600: [2], 17: Array(7).fill(2), 12: Array(7).fill(2) }));
    expect(changes).toEqual(["2,2:UL"]);
  });

  test("DoVeg leaves the plant grown and skips a tile with a ground item", () => {
    const l2 = withTile(grass, 2, 2, "ZL") ?? [];
    const free = hooks(l2);
    regrowthFrame(free.h, rngByN({ 600: [9], 17: [9, 2], 12: [9, 2] }));
    expect(free.changes).toEqual(["2,2+Watermelon"]);
    const taken = hooks(l2, true);
    regrowthFrame(taken.h, rngByN({ 600: [9], 17: [9, 2], 12: [9, 2] }));
    expect(taken.changes).toEqual([]);
  });

  test("a roll of 30 or more does nothing", () => {
    const rng = rngByN({ 600: [30] });
    const { h, changes } = hooks(grass);
    regrowthFrame(h, rng);
    expect(changes).toEqual([]);
    expect(rng.calls).toEqual([600]);
  });
});

describe("treasure", () => {
  test("BuildTreasureList keeps only its last pass", () => {
    const rng = rngByN({ 29: [...Array(69).fill(1), 14], 2: [...Array(69).fill(1), 2] });
    expect(buildTreasure(["x1y1", "x2y2"], rng)).toEqual({ map: "x2y2", item: "Steel Shield" });
    expect(buildTreasure([], rngByN())).toBeNull();
  });

  test("the original's lists", () => {
    // The 29 items and 21 maps of 1.6 are checked in packages/data/tests/content-baseline.test.ts.
    expect(TREASURE!.items.length).toBeGreaterThan(0);
    expect(TREASURE!.originalMaps.length).toBeGreaterThan(0);
    expect(TREASURE!.chance).toBe(5);
    expect(TREASURE!.text).toBe("*** You uncover some treasure in your digging!");
  });
});

describe("treasure rumours", () => {
  test('bug fixed: the keywords, including a line starting "the treasure"', () => {
    expect(asksAboutTreasure("Treasure please")).toBe(true);
    expect(asksAboutTreasure("heard any treasure lately")).toBe(true);
    expect(asksAboutTreasure("is there treasure anywhere")).toBe(true);
    expect(asksAboutTreasure("any rumors?")).toBe(true);
    expect(asksAboutTreasure("the treasure is mine")).toBe(true);
    expect(asksAboutTreasure("The Treasure please")).toBe(true);
    expect(asksAboutTreasure("the treasury")).toBe(false);
    expect(asksAboutTreasure("treasures")).toBe(false);
  });

  test("the two lines", () => {
    expect(rumourLine("Cril", "Port Town", 1)).toBe(
      'Cril says "Word has it that some treasure was buried near Port Town."',
    );
    expect(rumourLine("Vin", "Port Town", 2)).toBe(
      'Vin says "A man came in here earlier and said he heard some treasure was near Port Town."',
    );
  });
});

describe("skill gain", () => {
  test("the nine handlers' rolls and lines", () => {
    const rolls = Object.fromEntries(
      [
        "Lumberjacking",
        "Shoveling",
        "Farming",
        "Mining",
        "Fishing",
        "Cooking",
        "Blacksmithing",
        "Alchemy",
        "Carpentry",
      ].map((s) => {
        const on = content().classes.skills.find((r) => r.skill === s)?.progression?.on;
        const settings = on?.gather || on?.craft || undefined;
        return [s, settings && "roll" in settings ? settings.roll : undefined];
      }),
    );
    expect(rolls).toEqual({
      Lumberjacking: 12,
      Shoveling: 12,
      Farming: 12,
      Mining: 22,
      Fishing: 16,
      Cooking: 8,
      Blacksmithing: 9,
      Alchemy: 15,
      Carpentry: 9,
    });
  });

  test("bug fixed: a skill at 0 can rise; 100 is the cap", () => {
    for (const [skill, source] of [
      ["Lumberjacking", "gather"],
      ["Blacksmithing", "craft"],
      ["Alchemy", "craft"],
      ["Carpentry", "craft"],
      ["Fishing", "gather"],
    ] as const) {
      expect(gainAt(skill, source, 0, { random: () => 1 })).toBe(true);
    }
    const rng = rngByN({ 12: [1, 1] });
    expect(gainAt("Lumberjacking", "gather", 100, rng)).toBe(false);
    expect(rng.calls).toEqual([]);
    expect(gainAt("Lumberjacking", "gather", 99, rng)).toBe(true);
  });
});

describe("RuneScape-style harvesting", () => {
  const yew = () => {
    const tree = harvestNode("S3");
    if (!tree) {
      throw new Error("Classic has a tree on S3");
    }
    return {
      ...tree,
      tier: 2,
      odds: [
        { level: 60, percent: 10 },
        { level: 99, percent: 40 },
      ],
      tierBonus: 5,
      depletes: 8,
      respawn: 120,
    };
  };

  test("odds by level read in a straight line between points, flat past the ends", () => {
    const pts = [
      { level: 10, percent: 20 },
      { level: 50, percent: 60 },
      { level: 90, percent: 100 },
    ];
    expect(oddsAt(pts, 0)).toBeCloseTo(0.2);
    expect(oddsAt(pts, 10)).toBeCloseTo(0.2);
    expect(oddsAt(pts, 30)).toBeCloseTo(0.4);
    expect(oddsAt(pts, 70)).toBeCloseTo(0.8);
    expect(oddsAt(pts, 100)).toBe(1);
    expect(oddsAt([{ level: 5, percent: 0.5 }], 99)).toBeCloseTo(0.005);
    expect(oddsAt([], 50)).toBe(0);
  });

  test("a chance draws random(10000) in hundredths of a percent; sure and never draw nothing", () => {
    const rng = rngByN({ 10000: [50, 51] });
    expect(rollChance(0.005, rng)).toBe(true);
    expect(rollChance(0.005, rng)).toBe(false);
    expect(rng.calls).toEqual([10_000, 10_000]);
    const none = rngByN();
    expect(rollChance(1, none)).toBe(true);
    expect(rollChance(0, none)).toBe(false);
    expect(none.calls).toEqual([]);
  });

  test("a node with odds harvests by chance, better tools adding their tier bonus", () => {
    const node = yew();
    expect(nodeChance(node, 2, 60)).toBeCloseTo(0.1);
    expect(nodeChance(node, 2, 99)).toBeCloseTo(0.4);
    // Two tiers above the node's: ten points more.
    expect(nodeChance(node, 4, 60)).toBeCloseTo(0.2);
    expect(
      nodeChance(harvestNode("S3") as NonNullable<ReturnType<typeof harvestNode>>, 9, 99),
    ).toBeNull();
    const use = { can: "Chop" as const, tier: 2, counter: "Axe" };
    const counters = newGatherCounters();
    // 10% at 60: a roll of 1000 in 10000 harvests, 1001 does not; the hit counter is untouched.
    expect(swingHarvests(node, use, counters, 60, rngByN({ 10000: [1001] }))).toBe(false);
    expect(swingHarvests(node, use, counters, 60, rngByN({ 10000: [1000] }))).toBe(true);
    expect(Object.keys(counters)).toEqual([]);
  });

  test("a node without odds counts hits, as 1.6 did", () => {
    const tree = harvestNode("S3") as NonNullable<ReturnType<typeof harvestNode>>;
    const use = { can: "Chop" as const, tier: 1, counter: "Axe" };
    const counters = newGatherCounters();
    const rng = rngByN();
    let swings = 0;
    do {
      swings += 1;
    } while (!swingHarvests(tree, use, counters, 50, rng));
    expect(swings).toBe(hitsPerSuccess(classicData.gather.gathering.counterTable, 50));
    expect(rng.calls).toEqual([]);
  });

  test("a lasting node is used up 1 time in `depletes`; Classic's every time, with no dice", () => {
    expect(harvestUsesUp(yew(), rngByN({ 8: [2] }))).toBe(false);
    expect(harvestUsesUp(yew(), rngByN({ 8: [1] }))).toBe(true);
    const classic = rngByN();
    expect(
      harvestUsesUp(harvestNode("S3") as NonNullable<ReturnType<typeof harvestNode>>, classic),
    ).toBe(true);
    expect(classic.calls).toEqual([]);
  });

  test("a fish that names its tools bites only on them; others take any fishing tool", () => {
    const pool = [
      { fish: "Shrimp", from: 0, weight: 1, tools: ["Small Net"] },
      { fish: "Shark", from: 50, weight: 1, tools: ["Harpoon"] },
      { fish: "Trout", from: 20, weight: 1 },
    ];
    expect(catchesFor(60, pool, "Harpoon").map((c) => c.fish)).toEqual(["Shark", "Trout"]);
    expect(catchesFor(60, pool, "small net").map((c) => c.fish)).toEqual(["Shrimp", "Trout"]);
    expect(catchesFor(60, pool, "Fishing Pole").map((c) => c.fish)).toEqual(["Trout"]);
    // The page's preview, with no tool, shows every fish in range.
    expect(catchesFor(60, pool).map((c) => c.fish)).toEqual(["Shrimp", "Shark", "Trout"]);
    expect(pickCatch(10, rngByN(), pool, "Harpoon")).toBeNull();
  });

  test("Classic's nodes and fish have no odds, lasting, timers or tool limits", () => {
    for (const n of classicData.gather.harvest) {
      expect([n.odds, n.tierBonus, n.depletes, n.respawn]).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    }
    expect(classicData.gather.gathering.fishing?.catches.every((c) => c.tools === undefined)).toBe(
      true,
    );
  });
});

describe("long tile codes", () => {
  test("nodes, their ground, fishing water, seeds and produce match long codes exactly", () => {
    const d = structuredClone(classicData) as ContentData;
    const node = d.gather.harvest[0];
    if (!node || !d.gather.gathering?.fishing || !d.gather.gathering.farming) {
      throw new Error("Classic has a node, fishing and farming");
    }
    d.gather.harvest = [{ ...node, tile: "2367", under: ["1517"] }];
    d.gather.gathering.fishing.waterTiles = ["4401"];
    d.gather.gathering.farming.seedTest = "*7712*";
    installContent(buildContentStore(d));
    try {
      expect(harvestNodes("2367")).toHaveLength(1);
      expect(harvestNodes("23")).toHaveLength(0);
      expect(harvestNodes("236")).toHaveLength(0);
      const row = (code: string) => Array(17).fill(code).join(" ");
      const ground = (code: string) => Array.from({ length: 12 }, () => row(code));
      const n = harvestNodes("2367")[0] as (typeof d.gather.harvest)[number];
      expect(underOk(n, ground("1517"), 3, 3)).toBe(true);
      expect(underOk(n, ground("15"), 3, 3)).toBe(false);
      expect(underOk(n, ground("517"), 3, 3)).toBe(false);
      expect(isFishingWater("4401")).toBe(true);
      expect(isFishingWater("44")).toBe(false);
      expect(canPlant("7712")).toBe(true);
      expect(canPlant("77")).toBe(false);
      expect(canPlant("712")).toBe(false);
    } finally {
      installContent(buildContentStore(classicData as ContentData));
    }
  });
});
