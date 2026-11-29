/**
 * Authored quests on the server: accepting only from the giver's open Bio window, the journal's
 * cap, progress from kills (and quest-only drops), gathering and speaking, the all-or-nothing
 * turn-in with a pick, its rewards (gold, XP, skill XP, a faction, a counter, a warp), abandoning
 * with quest items, the quest-bound item's refusals, a publish that edits quests mid-way, the
 * markers over NPCs, offerings on the shared effects, and the logs kept in the database.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";
import {
  buildContentStore,
  type ContentData,
  DEFAULT_DEATH_DROPS,
  installContent,
  NOTHING,
  newQuestLog,
  rollDeathDrop,
  type ServerMsg,
  startingCharacter,
} from "@secondstaronline/shared";

import { insertCharacter } from "../src/persistence/characters.ts";
import { openDatabase } from "../src/persistence/database.ts";
import { migrate } from "../src/persistence/migrations.ts";
import { loadQuestLog, saveQuestLog } from "../src/persistence/quests.ts";
import { npcSell, type ShopLedger } from "../src/systems/economy/shop.ts";
import { acceptTrade, offerTrade } from "../src/systems/economy/trade.ts";
import {
  crystalsIntent,
  dropIntent,
  giveIntent,
  type ItemCtx,
} from "../src/systems/inventory/items.ts";
import { clickNpc, closeBio } from "../src/systems/monsters/npc.ts";
import { placeMonster } from "../src/systems/monsters/spawn.ts";
import {
  bioRefresh,
  journalOut,
  journalTick,
  npcOpened,
  npcReopen,
  type QuestDeps,
  questAbandon,
  questAccept,
  questGather,
  questKill,
  questMarks,
  questOpen,
  questTurnIn,
  reconcileQuests,
} from "../src/systems/quests/quests.ts";
import { warp } from "../src/systems/world/tick.ts";
import type { Player, Room, World, WorldMap } from "../src/systems/world/world.ts";
import { QUEST_CHAIN, SLIME_CULL, STICKY_SAMPLES, withQuestChain } from "./fixtures/quest-chain.ts";
import { NO_CASINO, player, rngByN, setup, testMap } from "./helpers/sim.ts";

type Out = { to: string; msg: ServerMsg }[];
const chat = (out: Out) => out.flatMap((m) => (m.msg.t === "chat" ? [m.msg.text] : []));

const HOUR = 3_600_000;
const T0 = 1_800_000_000_000;

beforeEach(() => {
  installContent(buildContentStore(withQuestChain(classicData)));
});
afterEach(() => {
  installContent(buildContentStore(classicData));
});

/** Jim, Missie and Kanta stand in slots 1-3; Ann is at (5, 5). */
function scene() {
  const map = testMap("x1000y992");
  const other = testMap("x1001y992");
  const rng = rngByN();
  const { world, join } = setup([map, other], undefined, rng);
  const npcs = ["Jim", "Missie", "Kanta"];
  npcs.forEach((n, i) => {
    const s = map.slots[i];
    if (s) {
      s.species = n;
      s.live = placeMonster(n, 8 + i, 3, rng);
    }
  });
  const ann = player("Ann", map, 5, 5);
  join(ann);
  const room = world.rooms.get(map.name) as Room;
  const deps = (now = T0): QuestDeps => ({
    now,
    rng,
    loadMap: (n) => (n === map.name ? map : n === other.name ? other : null),
    casino: NO_CASINO,
  });
  /** Opens the Bio window of the NPC in slot `slot`, as a click does. */
  const open = (p: Player, slot: number, now = T0): Out => {
    closeBio(p);
    return npcOpened(world, p, clickNpc(room, p, slot, rng).out, now);
  };
  return { world, map, room, ann, rng, deps, open, join };
}

const give = (p: Player, slot: number, item: string, qty = 1) => {
  p.char.bag[slot - 1] = { item, qty };
};

/** Ann with Slime Cull met (3 Slimes, Kanta spoken to), ready to turn in. */
function cullReady(s: ReturnType<typeof scene>) {
  s.ann.quests.active.push({
    quest: "slime-cull",
    counts: { slimes: 3, kanta: 1 },
    startedAt: T0,
  });
}

describe("the Bio window and accepting", () => {
  test("a giver's window lists what it offers; accepting needs that window open", () => {
    const s = scene();
    // Not at Jim: refused, nothing taken.
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "That quest is not offered to you here.",
    ]);
    const out = s.open(s.ann, 1);
    const bio = out.find((o) => o.msg.t === "bio")?.msg;
    expect(bio).toMatchObject({
      t: "bio",
      name: "Jim",
      quests: [{ id: "slime-cull", name: "Slime Cull", state: "available" }],
    });
    expect(questOpen(s.world, s.ann, "slime-cull", T0)[0]?.msg).toMatchObject({
      t: "questText",
      state: "offer",
      text: SLIME_CULL.offer,
      quest: {
        objectives: [
          { text: "Kill Slime", have: 0, need: 3 },
          { text: "Speak to Kanta", have: 0, need: 1 },
        ],
        rewards: ["50 gold", "20 XP"],
        choose: ["Apple", "2 x Ale"],
      },
    });
    // Missie gives Sticky Samples only after Slime Cull: not listed, and refused with its line.
    s.open(s.ann, 2);
    expect(chat(questAccept(s.world, s.ann, "slime-gel", s.deps()))).toEqual([
      "Help Jim with his slimes first.",
    ]);
    s.open(s.ann, 1);
    const accepted = questAccept(s.world, s.ann, "slime-cull", s.deps());
    expect(chat(accepted)).toEqual(["Quest accepted: Slime Cull."]);
    expect(s.ann.quests.active.map((a) => a.quest)).toEqual(["slime-cull"]);
    expect(s.ann.questsDirty).toBe(true);
    // In hand: not offered again.
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "That quest is not offered to you here.",
    ]);
  });

  test("the journal holds the server's most; one more is refused", () => {
    const s = scene();
    s.world.questsActiveMax = 1;
    s.ann.quests.active.push({ quest: "slime-patrol", counts: {}, startedAt: T0 });
    s.open(s.ann, 1);
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "Your journal is full: you can have 1 quests at a time.",
    ]);
  });

  test("an NPC no Bio lines name still opens to list its quests, and speaking to it counts", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-cull", counts: {}, startedAt: T0 });
    const out = s.open(s.ann, 3); // Kanta
    expect(out.some((o) => o.msg.t === "bio")).toBe(true);
    expect(chat(out)).toEqual(["Slime Cull: spoke to Kanta."]);
    expect(s.ann.quests.active[0]?.counts).toEqual({ kanta: 1 });
  });
});

describe("the Quest window closing back to the Bio window", () => {
  test("while the Quest window shows, its NPC stays open: accepting holds, and closing brings the Bio back afresh", () => {
    const s = scene();
    s.open(s.ann, 1);
    questOpen(s.world, s.ann, "slime-cull", T0);
    // The client put the Bio window away for the Quest window; the server still has Jim open.
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "Quest accepted: Slime Cull.",
    ]);
    const back = npcReopen(s.world, s.ann, T0);
    expect(back.map((o) => o.msg.t)).toEqual(["bio"]);
    // Drawn afresh: Slime Cull, in hand and turned in to Missie, is no longer on Jim's list.
    expect(back[0]?.msg).toMatchObject({ t: "bio", name: "Jim" });
    expect(back[0]?.msg).not.toHaveProperty("quests");
    expect(s.ann.bio).toEqual({ slot: 1, npc: "Jim" });
    expect(s.ann.keyLock).toBe(true);
  });

  test("the NPC gone from its slot: nothing comes back, the session ends and accepting is refused", () => {
    const s = scene();
    s.open(s.ann, 1);
    const slot = s.map.slots[0];
    if (slot) {
      slot.live = null;
    }
    expect(npcReopen(s.world, s.ann, T0).map((o) => o.msg.t)).toEqual(["npcClosed"]);
    expect(s.ann.bio).toBeNull();
    expect(s.ann.keyLock).toBe(false);
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "That quest is not offered to you here.",
    ]);
  });

  test("no Bio window open: none opens, and the answer is npcClosed so a held window lets go", () => {
    const s = scene();
    expect(npcReopen(s.world, s.ann, T0).map((o) => o.msg.t)).toEqual(["npcClosed"]);
    expect(s.ann.bio).toBeNull();
    expect(s.ann.keyLock).toBe(false);
  });

  test("a shop open instead: no npcClosed, which would close the shop too", () => {
    const s = scene();
    s.ann.shop = { npc: "Jim", mode: "buy" };
    expect(npcReopen(s.world, s.ann, T0)).toEqual([]);
  });

  test("a return to the same map (a death's respawn, a warp) ends the NPC's session", () => {
    const s = scene();
    s.open(s.ann, 1);
    questOpen(s.world, s.ann, "slime-cull", T0);
    expect(s.ann.bio).toEqual({ slot: 1, npc: "Jim" });
    warp(s.world, s.ann, s.map, 5, 5, NO_CASINO, "respawn");
    s.ann.loading = 0;
    expect(s.ann.bio).toBeNull();
    // Closing the Quest window brings nothing back, and accepting is refused.
    expect(npcReopen(s.world, s.ann, T0).map((o) => o.msg.t)).toEqual(["npcClosed"]);
    expect(chat(questAccept(s.world, s.ann, "slime-cull", s.deps()))).toEqual([
      "That quest is not offered to you here.",
    ]);
  });
});

describe("progress", () => {
  test("a kill credits its killer's kill objectives; a quest-only drop goes into the killer's bag while it is needed", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-cull", counts: { kanta: 1 }, startedAt: T0 });
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    const out = questKill(s.world, s.ann, "Slime", s.rng);
    expect(chat(out)).toEqual(["Slime Cull: Kill Slime 1/3", "You find Slime Gel."]);
    questKill(s.world, s.ann, "Slime", s.rng);
    const third = questKill(s.world, s.ann, "Slime", s.rng);
    // Two gels held: no more drop. Slime Cull is ready.
    expect(chat(third)).toEqual([
      "Slime Cull: Kill Slime 3/3",
      "Slime Cull: every objective is done. Return to turn it in.",
    ]);
    expect(s.ann.char.bag[0]).toEqual({ item: "Slime Gel", qty: 2 });
    // A player not on the quest gets no drop and no credit.
    const bob = player("Bob", s.map, 6, 6);
    s.join(bob);
    expect(questKill(s.world, bob, "Slime", s.rng)).toEqual([]);
    expect(bob.char.bag.every((l) => l === null)).toBe(true);
  });

  test("a gather counts for the node's skill", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    expect(chat(questGather(s.world, s.ann, "Fishing", "W1"))).toEqual([]);
    expect(chat(questGather(s.world, s.ann, "mining", "R1"))).toEqual([
      "Sticky Samples: Mining 1/1",
    ]);
  });
});

describe("turning in", () => {
  test("at the turn-in NPC only, with a pick; gold, XP, the picked item, and the record", () => {
    const s = scene();
    cullReady(s);
    s.open(s.ann, 1); // Jim gave it, Missie takes it back
    expect(chat(questTurnIn(s.world, s.ann, "slime-cull", 0, s.deps()))).toEqual([
      "You are no longer near anyone who takes that quest.",
    ]);
    const listed = s.open(s.ann, 2).find((o) => o.msg.t === "bio")?.msg;
    expect(listed).toMatchObject({ quests: [{ id: "slime-cull", state: "ready" }] });
    expect(chat(questTurnIn(s.world, s.ann, "slime-cull", null, s.deps()))).toEqual([
      "Pick one of the rewards first.",
    ]);
    const gold = s.ann.char.gold;
    const exp = s.ann.char.vitals.exp;
    const out = questTurnIn(s.world, s.ann, "slime-cull", 1, s.deps(), "2 x Ale");
    expect(chat(out)).toEqual([
      "Quest complete: Slime Cull.",
      "You receive 50 gold.",
      "You receive 2 x Ale.",
      "You gain 20 experience.",
    ]);
    expect(out[0]?.msg).toMatchObject({ t: "questText", state: "done", text: SLIME_CULL.done });
    expect(s.ann.char.gold).toBe(gold + 50);
    expect(s.ann.char.vitals.exp).toBe(exp + 20);
    expect(s.ann.char.bag[0]).toEqual({ item: "Ale", qty: 2 });
    expect(s.ann.quests).toEqual({
      active: [],
      done: [{ quest: "slime-cull", times: 1, lastAt: T0 }],
    });
  });

  test("all or nothing: no room for the reward changes nothing, and the quest stays ready", () => {
    const s = scene();
    s.ann.quests.done.push({ quest: "slime-cull", times: 1, lastAt: T0 });
    s.ann.quests.active.push({ quest: "slime-gel", counts: { ore: 1 }, startedAt: T0 });
    give(s.ann, 1, "Slime Gel", 2);
    for (let i = 2; i <= 15; i++) {
      give(s.ann, i, `Rock ${i}`);
    }
    // The gel's line empties as the gel goes, so the sword fits: make the gel 3 so it stays.
    give(s.ann, 1, "Slime Gel", 3);
    s.open(s.ann, 2);
    const before = structuredClone(s.ann.char.bag);
    expect(chat(questTurnIn(s.world, s.ann, "slime-gel", null, s.deps()))).toEqual([
      "You have no room in your bag for the reward.",
    ]);
    expect(s.ann.char.bag).toEqual(before);
    expect(s.ann.quests.active.map((a) => a.quest)).toEqual(["slime-gel"]);
    // Room made: it goes through, taking the two gels and giving the sword and the Mining XP.
    give(s.ann, 1, "Slime Gel", 2);
    const out = questTurnIn(s.world, s.ann, "slime-gel", null, s.deps());
    expect(chat(out)).toContain("Taken from your bag: 2 x Slime Gel.");
    expect(chat(out)).toContain("You receive Long Sword.");
    expect(s.ann.char.bag[0]).toEqual({ item: "Long Sword", qty: 1 });
    expect(s.ann.char.skillXp?.[35]).toBeGreaterThan(0);
  });

  test("an exclusive branch: one taken shuts the other, with its refusal", () => {
    const s = scene();
    s.ann.quests.done.push(
      { quest: "slime-cull", times: 1, lastAt: T0 },
      { quest: "slime-gel", times: 1, lastAt: T0 },
    );
    s.open(s.ann, 3);
    expect(chat(questAccept(s.world, s.ann, "mage-path", s.deps()))).toEqual([
      "Quest accepted: The Mage's Way.",
      "The Mage's Way: every objective is done. Return to turn it in.",
    ]);
    // Both may be in hand at once (only finishing counts as chosen)...
    expect(chat(questAccept(s.world, s.ann, "warrior-path", s.deps()))[0]).toBe(
      "Quest accepted: The Warrior's Way.",
    );
    const fire = s.world.counters.Fire ?? 25;
    const out = questTurnIn(s.world, s.ann, "mage-path", null, s.deps());
    expect(chat(out)[0]).toBe("Quest complete: The Mage's Way.");
    expect(s.ann.char.faction.key).toBe("mage");
    expect(s.world.counters.Fire).toBe(fire + 1);
    expect(s.world.countersDirty).toBe(true);
    // ...but once one is finished the other is shut: its turn-in checks again, and so does a new
    // accept.
    s.open(s.ann, 3);
    expect(chat(questTurnIn(s.world, s.ann, "warrior-path", null, s.deps()))).toEqual([
      "You have chosen the mage's way.",
    ]);
    expect(s.ann.char.faction.key).toBe("mage");
    questAbandon(s.world, s.ann, "warrior-path");
    expect(chat(questAccept(s.world, s.ann, "warrior-path", s.deps()))).toEqual([
      "You have chosen the mage's way.",
    ]);
  });

  test("a warp reward moves the character last", () => {
    const s = scene();
    s.ann.quests.done.push(
      { quest: "slime-cull", times: 1, lastAt: T0 },
      { quest: "slime-gel", times: 1, lastAt: T0 },
    );
    s.ann.quests.active.push({ quest: "warrior-path", counts: {}, startedAt: T0 });
    s.open(s.ann, 3);
    questTurnIn(s.world, s.ann, "warrior-path", null, s.deps());
    expect([s.ann.map.name, s.ann.x, s.ann.y]).toEqual(["x1000y992", 2, 2]);
    expect(s.ann.char.faction.key).toBe("warrior");
  });

  test("a cooldown repeat comes back after its hours, and counts its times", () => {
    const s = scene();
    s.ann.quests.done.push({ quest: "slime-cull", times: 1, lastAt: T0 });
    s.ann.quests.active.push({ quest: "slime-patrol", counts: { patrol: 1 }, startedAt: T0 });
    s.open(s.ann, 1);
    questTurnIn(s.world, s.ann, "slime-patrol", null, s.deps(T0));
    s.open(s.ann, 1, T0 + 23 * HOUR);
    expect(chat(questAccept(s.world, s.ann, "slime-patrol", s.deps(T0 + 23 * HOUR)))).toEqual([
      "That quest is not offered to you here.",
    ]);
    s.open(s.ann, 1, T0 + 24 * HOUR);
    expect(chat(questAccept(s.world, s.ann, "slime-patrol", s.deps(T0 + 24 * HOUR)))).toEqual([
      "Quest accepted: Slime Patrol.",
    ]);
    s.ann.quests.active[0] = { quest: "slime-patrol", counts: { patrol: 1 }, startedAt: T0 };
    questTurnIn(s.world, s.ann, "slime-patrol", null, s.deps(T0 + 25 * HOUR));
    expect(s.ann.quests.done.find((d) => d.quest === "slime-patrol")).toEqual({
      quest: "slime-patrol",
      times: 2,
      lastAt: T0 + 25 * HOUR,
    });
  });
});

describe("quest items", () => {
  test("a quest-bound item is not dropped, given or traded; abandoning takes it and the progress", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: { ore: 1 }, startedAt: T0 });
    give(s.ann, 1, "Slime Gel", 2);
    give(s.ann, 2, "Apple");
    const ctx: ItemCtx = { world: s.world, rng: s.rng, now: T0 };
    expect(chat(dropIntent(ctx, s.room, s.ann, 1))).toEqual([
      "That is a quest item: it stays with you until the quest is done.",
    ]);
    expect(chat(giveIntent(ctx, s.room, s.ann, 1))).toEqual([
      "That is a quest item: it stays with you until the quest is done.",
    ]);
    expect(s.ann.char.bag[0]).toEqual({ item: "Slime Gel", qty: 2 });
    const bob = player("Bob", s.map, 5, 6);
    s.join(bob);
    s.world.trades.set("t1", {
      id: "t1",
      a: s.ann.id,
      b: bob.id,
      aOffer: null,
      bOffer: null,
      aAccepted: false,
      bAccepted: false,
    } as never);
    s.ann.trade = "t1";
    offerTrade(s.world, s.ann, {
      t: "tradeOffer",
      gold: 0,
      items: [
        { slot: 1, qty: 2 },
        { slot: 2, qty: 1 },
      ],
    });
    expect(
      (s.world.trades.get("t1") as unknown as { aOffer: { items: unknown[] } }).aOffer.items,
    ).toEqual([{ slot: 2, item: "Apple", qty: 1 }]);
    const out = questAbandon(s.world, s.ann, "slime-gel");
    expect(chat(out)).toEqual([
      "Quest abandoned: Sticky Samples.",
      "Taken from your bag: 2 x Slime Gel.",
    ]);
    expect(s.ann.char.bag[0]).toBeNull();
    expect(s.ann.char.bag[1]).toEqual({ item: "Apple", qty: 1 });
    expect(s.ann.quests.active).toEqual([]);
  });
});

describe("review fixes (Sol and Neon)", () => {
  test("a quest item never leaves by a death drop, a shop sale or the crystal dialog", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    const bag = s.ann.char.bag;
    bag.fill(null);
    bag[0] = { item: "Slime Gel", qty: 1 };
    // Death: everyone drops, and the only line is the quest item: nothing drops.
    expect(
      rollDeathDrop(
        { bag, gold: 0, level: 50, wanted: true, killedByPlayer: true, inVehicle: false },
        { ...DEFAULT_DEATH_DROPS, who: "everyone", kind: "items" },
        { random: () => 1 },
      ),
    ).toEqual({ kind: "none" });
    // A shopkeeper that buys it refuses it.
    const shop: ShopLedger = {
      npc: "Jim",
      gold: 1000,
      dirty: false,
      lines: [{ line: 1, kind: "BUY", item: "Slime Gel", price: 5, stock: null }],
    };
    expect(npcSell(shop, 1, 1, { gold: 0, bag })).toEqual({
      ok: false,
      text: "That is a quest item: it stays with you until the quest is done.",
    });
    expect(bag[0]).toEqual({ item: "Slime Gel", qty: 1 });
  });

  test("a quest-bound crystal stays out of the crystal dialog; a trade with an item made a quest item since it was offered does not settle", () => {
    const d = withQuestChain(classicData);
    d.items.definitions = [
      ...(d.items.definitions ?? []),
      { name: "Blue Crystal", questBound: true },
    ];
    installContent(buildContentStore(d));
    const s = scene();
    give(s.ann, 1, "Blue Crystal", 3);
    const ctx: ItemCtx = { world: s.world, rng: s.rng, now: T0 };
    expect(chat(crystalsIntent(ctx, s.room, s.ann, 1, 1, "drop"))).toEqual([
      "That is a quest item: it stays with you until the quest is done.",
    ]);
    expect(s.ann.char.bag[0]).toEqual({ item: "Blue Crystal", qty: 3 });
    const bob = player("Bob", s.map, 5, 6);
    s.join(bob);
    s.world.trades.set("t1", {
      id: "t1",
      a: s.ann.id,
      b: bob.id,
      aOffer: { gold: 0, items: [{ slot: 1, item: "Blue Crystal", qty: 1 }] },
      bOffer: { gold: 0, items: [] },
      aAccepted: false,
      bAccepted: true,
    } as never);
    s.ann.trade = "t1";
    bob.trade = "t1";
    expect(chat(acceptTrade(s.world, s.ann))).toContain(
      "That is a quest item: it stays with you until the quest is done.",
    );
    expect(s.world.trades.has("t1")).toBe(false);
    expect(s.ann.char.bag[0]).toEqual({ item: "Blue Crystal", qty: 3 });
    expect(bob.char.bag.every((l) => l === null)).toBe(true);
  });

  test("an equipped quest item goes when its quest is abandoned", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    s.ann.char.equip.ring = "Slime Gel";
    expect(chat(questAbandon(s.world, s.ann, "slime-gel"))).toContain(
      "Taken from your bag: Slime Gel.",
    );
    expect(s.ann.char.equip.ring).toBe(NOTHING);
  });

  test("a quest deleted by a publish takes its orphaned quest items with it", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    give(s.ann, 1, "Slime Gel", 2);
    give(s.ann, 2, "Apple");
    installContent(
      buildContentStore(withQuestChain(classicData, [SLIME_CULL, ...QUEST_CHAIN.slice(2)])),
    );
    // The fixture's mage and warrior paths need slime-gel: content without it would not publish,
    // but the log follows whatever store is installed.
    const out = chat(reconcileQuests(s.world, s.ann));
    expect(out).toContain("slime-gel is no longer a quest. It has been taken from your journal.");
    expect(out).toContain("Taken from your bag: 2 x Slime Gel.");
    expect(s.ann.char.bag[1]).toEqual({ item: "Apple", qty: 1 });
  });

  test("the jail holds a prisoner: a turn-in whose reward is a journey is refused there", () => {
    const s = scene();
    s.world.jail = { map: "x1000y992", x: 4, y: 4 };
    s.ann.quests.done.push(
      { quest: "slime-cull", times: 1, lastAt: T0 },
      { quest: "slime-gel", times: 1, lastAt: T0 },
    );
    s.ann.quests.active.push({ quest: "warrior-path", counts: {}, startedAt: T0 });
    s.open(s.ann, 3);
    expect(chat(questTurnIn(s.world, s.ann, "warrior-path", null, s.deps()))).toEqual([
      "You cannot be sent anywhere from the jail.",
    ]);
    expect(s.ann.quests.active.map((a) => a.quest)).toEqual(["warrior-path"]);
    expect(s.ann.char.faction.key).toBeNull();
  });

  test("a warp reward ends the Bio window's session; a dead player talks to nobody", () => {
    const s = scene();
    s.ann.quests.done.push(
      { quest: "slime-cull", times: 1, lastAt: T0 },
      { quest: "slime-gel", times: 1, lastAt: T0 },
    );
    s.ann.quests.active.push({ quest: "warrior-path", counts: {}, startedAt: T0 });
    s.open(s.ann, 3);
    s.ann.deadLock = 10;
    expect(chat(questTurnIn(s.world, s.ann, "warrior-path", null, s.deps()))).toEqual([
      "You are no longer near anyone who takes that quest.",
    ]);
    s.ann.deadLock = 0;
    questTurnIn(s.world, s.ann, "warrior-path", null, s.deps());
    expect(s.ann.bio).toBeNull();
  });

  test("a carried container a quest takes must be empty", () => {
    const box = {
      ...SLIME_CULL,
      id: "box",
      objectives: [{ id: "c", collect: "Crate", count: 1 }],
      choose: undefined,
    };
    installContent(buildContentStore(withQuestChain(classicData, [box])));
    const s = scene();
    s.ann.quests.active.push({ quest: "box", counts: {}, startedAt: T0 });
    give(s.ann, 1, "Crate#7", 1);
    s.world.containers.set("Crate#7", ["Apple"]);
    s.open(s.ann, 2);
    expect(chat(questTurnIn(s.world, s.ann, "box", null, s.deps()))).toEqual([
      "Empty the Crate first: the quest takes it.",
    ]);
    expect(s.ann.char.bag[0]).toEqual({ item: "Crate#7", qty: 1 });
    s.world.containers.set("Crate#7", []);
    expect(chat(questTurnIn(s.world, s.ann, "box", null, s.deps()))).toContain(
      "Quest complete: Slime Cull.",
    );
  });

  test("accepting a quest announces only the quests it makes ready", () => {
    const s = scene();
    s.ann.quests.done.push({ quest: "slime-cull", times: 1, lastAt: T0 });
    s.ann.quests.active.push({ quest: "slime-gel", counts: { ore: 1 }, startedAt: T0 });
    give(s.ann, 1, "Slime Gel", 2);
    s.open(s.ann, 1);
    expect(chat(questAccept(s.world, s.ann, "slime-patrol", s.deps()))).toEqual([
      "Quest accepted: Slime Patrol.",
    ]);
  });

  test("the open journal follows the bag and a publish on its own; the Bio list after a publish", () => {
    const s = scene();
    s.ann.quests.active.push({ quest: "slime-gel", counts: {}, startedAt: T0 });
    journalOut(s.world, s.ann, true);
    expect(journalTick(s.world, s.ann)).toEqual([]);
    give(s.ann, 1, "Slime Gel", 1);
    const out = journalTick(s.world, s.ann);
    expect(out[0]?.msg).toMatchObject({
      t: "journal",
      quests: [{ objectives: [{ have: 1, need: 2 }, { have: 0 }] }],
    });
    expect(journalTick(s.world, s.ann)).toEqual([]);
    s.open(s.ann, 2);
    expect(bioRefresh(s.world, s.ann, T0)[0]?.msg).toMatchObject({
      t: "npcQuests",
      npc: "Missie",
    });
  });

  test("a turn-in with an item reward at an exchange's turn-in NPC saves XP with the bag (offerings)", () => {
    const s = scene();
    s.ann.quests.done.push({ quest: "slime-cull", times: 1, lastAt: T0 });
    s.ann.quests.active.push({ quest: "slime-gel", counts: { ore: 1 }, startedAt: T0 });
    give(s.ann, 1, "Slime Gel", 2);
    s.open(s.ann, 2);
    questTurnIn(s.world, s.ann, "slime-gel", null, s.deps());
    // Skill XP is an effect the progress save writes: the handler is told to save it.
    expect(s.ann.progressSaveDue).toBe(true);
  });
});

describe("a publish mid-quest", () => {
  test("progress follows the objectives by id; a deleted quest is cancelled and its records stay", () => {
    const s = scene();
    s.ann.quests.active.push({
      quest: "slime-cull",
      counts: { slimes: 2, kanta: 1 },
      startedAt: T0,
    });
    s.ann.quests.active.push({ quest: "slime-patrol", counts: {}, startedAt: T0 });
    s.ann.quests.done.push({ quest: "slime-patrol", times: 3, lastAt: T0 });
    const edited = {
      ...SLIME_CULL,
      objectives: [
        { id: "slimes", kill: "Slime", count: 1 },
        { id: "orcs", kill: "Orc", count: 2 },
      ],
    };
    installContent(
      buildContentStore(
        withQuestChain(classicData, [edited, STICKY_SAMPLES, ...QUEST_CHAIN.slice(2, 4)]),
      ),
    );
    expect(chat(reconcileQuests(s.world, s.ann))).toEqual([
      "slime-patrol is no longer a quest. It has been taken from your journal.",
    ]);
    expect(s.ann.quests.active).toEqual([
      { quest: "slime-cull", counts: { slimes: 1 }, startedAt: T0 },
    ]);
    expect(s.ann.quests.done).toEqual([{ quest: "slime-patrol", times: 3, lastAt: T0 }]);
  });
});

describe("markers", () => {
  test("a yellow ! where a quest is offered, a grey ? where one in hand is turned in, a yellow ? when it is ready", () => {
    const s = scene();
    expect(questMarks(s.world, s.ann, s.room, T0)).toEqual({
      e: "questMarks",
      marks: ["available", null, null, null],
    });
    // Unchanged: nothing more is sent.
    expect(questMarks(s.world, s.ann, s.room, T0)).toBeNull();
    s.ann.quests.active.push({ quest: "slime-cull", counts: { slimes: 3 }, startedAt: T0 });
    expect(questMarks(s.world, s.ann, s.room, T0)?.marks).toEqual([null, "active", null, null]);
    s.ann.quests.active[0] = {
      quest: "slime-cull",
      counts: { slimes: 3, kanta: 1 },
      startedAt: T0,
    };
    expect(questMarks(s.world, s.ann, s.room, T0)?.marks).toEqual([null, "ready", null, null]);
  });

  test("a world with no authored quests sends no markers", () => {
    installContent(buildContentStore(classicData));
    const s = scene();
    expect(questMarks(s.world, s.ann, s.room, T0)).toBeNull();
  });
});

describe("the database", () => {
  test("a log is saved and read back, records included", () => {
    const db = openDatabase();
    migrate(db);
    const map = db.query("SELECT id FROM maps LIMIT 1").get() as { id: string };
    db.run(
      "INSERT INTO accounts (id, username, password_hash, created_at, updated_at) VALUES ('a1', 'a', 'x', 'now', 'now')",
    );
    const id = insertCharacter(db, {
      accountId: "a1",
      start: startingCharacter({
        name: "Ann",
        sex: 1,
        head: 1,
        classCode: 1,
        str: 1,
        sta: 1,
        int: 1,
        wis: 1,
        dex: 1,
      }),
      position: { mapId: map.id, x: 5, y: 5, facing: "N" },
      now: "now",
    });
    const log = newQuestLog();
    log.active.push({ quest: "slime-cull", counts: { slimes: 2 }, startedAt: T0 });
    log.done.push({ quest: "slime-patrol", times: 2, lastAt: T0 + 5 });
    saveQuestLog(db, id, log);
    expect(loadQuestLog(db, id)).toEqual(log);
    saveQuestLog(db, id, newQuestLog());
    expect(loadQuestLog(db, id)).toEqual(newQuestLog());
  });
});

// The scene's world type, for helpers above.
export type { World, WorldMap };
