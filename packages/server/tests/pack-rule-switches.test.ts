/**
 * Pack-level rule switches through the game: a kill that drops every loot line that hits, each on
 * the death tile, and a kill that levels and heals. Classic (switches left out) is pinned too.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";
import { buildContentStore, type ContentData, installContent } from "@secondstaronline/shared";

import { pollAttack, setAttackHeld } from "../src/systems/combat/melee.ts";
import type { MonsterSlot } from "../src/systems/monsters/slots.ts";
import type { Room, WorldMap } from "../src/systems/world/world.ts";
import { player, rngByN, setup, testMap } from "./helpers/sim.ts";

function install(change: (d: ContentData) => void = () => {}) {
  const d = structuredClone(classicData) as ContentData;
  change(d);
  installContent(buildContentStore(d));
}

afterEach(() => install());

const liveIn = (map: WorldMap, slot: number, name: string, x: number, y: number, hp: number) => {
  const s = map.slots[slot - 1] as MonsterSlot;
  s.species = name;
  s.pause = 1_000_000;
  s.live = { name, hp, x, y, facing: "S", anim: 0, fromX: x, fromY: y, queue: [], hitCountb: 0 };
  return s;
};

/** Ann kills a 1 HP Slime east of her; returns the map's ground and Ann. */
function killSlime(queues: Record<number, number[]>) {
  const map = testMap("x1000y992");
  const rng = rngByN(queues);
  const { world, join } = setup([map], undefined, rng);
  const a = player("Ann", map, 5, 5);
  a.facing = "E";
  a.flicker = 0;
  a.char.stats.str = 20;
  join(a);
  liveIn(map, 1, "Slime", 6, 5, 1);
  a.timers.canAttack = true;
  setAttackHeld(a, true);
  const ev = pollAttack(world.rooms.get(map.name) as Room, a, { rng, now: 0, world });
  expect(ev.hits).toMatchObject([{ kill: true }]);
  return { ground: map.ground.filter((g) => g.kind === "loot"), ann: a, ev };
}

describe("monster loot rolls", () => {
  test("Classic: one line is picked, so a kill drops one item", () => {
    // random(4) = 3 picks "12 Gold:5"; random(5) = 1 drops it.
    const { ground } = killSlime({ 4: [3], 5: [1] });
    expect(ground.map((g) => g.item)).toEqual(["12 Gold"]);
  });
  test("every line: each hit drops, all on the death tile", () => {
    install((d) => {
      d.balance = {
        ...d.balance,
        drops: { ...(d.balance?.drops as object), lootRoll: "everyLine" },
      } as ContentData["balance"];
    });
    // Slime: 2 Gold 1 in 1, 3 Gold 1 in 1, 12 Gold 1 in 5, Leather Armor 1 in 60.
    const { ground } = killSlime({ 5: [1], 60: [1] });
    expect(ground.map((g) => g.item).sort()).toEqual([
      "12 Gold",
      "2 Gold",
      "3 Gold",
      "Leather Armor",
    ]);
    expect(new Set(ground.map((g) => `${g.x},${g.y}`))).toEqual(new Set(["6,5"]));
  });
});

describe("a kill that levels", () => {
  test("levelUpHeal full: the kill's level fills HP and SP; Classic leaves them", () => {
    for (const heal of [false, true]) {
      install((d) => {
        if (heal) {
          d.balance = {
            ...d.balance,
            levels: { ...(d.balance?.levels as object), levelUpHeal: "full" },
          } as ContentData["balance"];
        }
      });
      const map = testMap("x1000y992");
      const rng = rngByN({ 4: [4], 60: [2] });
      const { world, join } = setup([map], undefined, rng);
      const a = player("Ann", map, 5, 5);
      a.facing = "E";
      a.flicker = 0;
      a.char.stats.str = 20;
      const v = a.char.vitals;
      v.level = 1;
      v.exp = 29;
      v.expNeeded = 30;
      v.hp = 2;
      v.sp = 1;
      join(a);
      liveIn(map, 1, "Slime", 6, 5, 1);
      a.timers.canAttack = true;
      setAttackHeld(a, true);
      pollAttack(world.rooms.get(map.name) as Room, a, { rng, now: 0, world });
      expect(v.level).toBeGreaterThan(1);
      expect(v.hp === v.hpMax && v.sp === v.spMax).toBe(heal);
    }
  });
});
