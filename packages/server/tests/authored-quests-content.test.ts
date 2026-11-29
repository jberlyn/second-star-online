/**
 * Authored quests as content: drafted from the Quests page, the server gives new objectives their
 * permanent ids, the publish checks every name a quest uses (NPCs, monsters, items, skills,
 * classes, factions, counters, quests and maps) and the quest graph (a loop, a quest no one can be
 * offered), the row shows the quests that depend on it, and offerings make the shared effects.
 */
import { beforeEach, describe, expect, test } from "bun:test";

import type { AuthoredQuest } from "@secondstaronline/data";
import { RELEASE_PACK_DIRS } from "@secondstaronline/data/packs";
import { type ContentData, installContent, type ServerMsg } from "@secondstaronline/shared";

import { rowDetailOf } from "../src/content/page.ts";
import { type ContentActor, ContentService, withObjectiveIds } from "../src/content/service.ts";
import { authoredQuestProblems, referenceProblems } from "../src/content/validate.ts";
import { createGame, type Game } from "../src/game.ts";
import { setRole } from "../src/persistence/accounts.ts";
import { type Db, openDatabase } from "../src/persistence/database.ts";
import { migrate } from "../src/persistence/migrations.ts";
import type { Player } from "../src/systems/world/world.ts";
import { QUEST_CHAIN, SLIME_CULL, STICKY_SAMPLES, withQuestChain } from "./fixtures/quest-chain.ts";
import { NEVER_PUSH } from "./helpers/sim.ts";

let db: Db;
let service: ContentService;
let game: Game;
let sent: { to: string; msg: ServerMsg }[];
const wall = Date.UTC(2026, 10, 29, 12, 0, 0);
let t = 0;

beforeEach(() => {
  db = openDatabase();
  migrate(db);
  sent = [];
  t = 0;
  let live: Game | null = null;
  service = new ContentService({
    db,
    now: () => new Date(wall + t++).toISOString(),
    releasePacks: RELEASE_PACK_DIRS,
    onPublish: (store, restoring) => {
      installContent(store);
      live?.contentPublished(store.hash, restoring);
    },
    classesInUse: () => live?.classesInUse() ?? new Map(),
  });
  installContent(service.store());
  game = createGame({
    db,
    content: service,
    send: (to, msg) => sent.push({ to, msg }),
    isoNow: () => new Date(wall).toISOString(),
    rng: NEVER_PUSH,
    onFault: (where, err) => {
      throw new Error(`${where}: ${String(err)}`);
    },
  });
  live = game;
});

async function make(name: string) {
  await game.create(
    {
      t: "create",
      name,
      password: "pw",
      sex: 1,
      head: 1,
      classCode: 1,
      str: 11,
      sta: 11,
      int: 11,
      wis: 11,
      dex: 11,
    },
    "10.0.4.1",
  );
  const l = await game.login(name, "pw", "10.0.0.1");
  if (!l.ok) {
    throw new Error(l.text);
  }
  return l;
}

async function admin(): Promise<ContentActor> {
  const god = await make("God");
  setRole(db, god.accountId, "administrator", new Date(wall).toISOString());
  return { accountId: god.accountId, name: "God" };
}

function draftQuest(actor: ContentActor, q: unknown, key: string) {
  return service.draftSet(actor, { dataset: "authoredQuests", part: "quests", key }, "set", q);
}

/** Classic with `quests` laid over it. */
function withQuests(quests: AuthoredQuest[]): ContentData {
  const d = structuredClone(service.publishedContent()) as ContentData;
  d.authoredQuests = { quests };
  return d;
}

const messages = (d: ContentData) =>
  authoredQuestProblems(d).map((p) => `${p.where}: ${p.message}`);

describe("drafting a quest", () => {
  test("a new objective gets a fresh random id, never a removed one's; an objective's id stays", async () => {
    const out = withObjectiveIds({
      id: "q",
      objectives: [
        { id: "", kill: "Slime", count: 1 },
        { id: "o1", kill: "Orc", count: 1 },
        { kill: "Wolf", count: 1 },
      ],
    }) as AuthoredQuest;
    const ids = out.objectives.map((o) => o.id);
    expect(ids[1]).toBe("o1");
    expect(ids[0]).toMatch(/^o-[0-9a-f]{10}$/);
    expect(ids[2]).toMatch(/^o-[0-9a-f]{10}$/);
    expect(new Set(ids).size).toBe(3);
    // Sol's case: objective o1 (done by a character) is removed and a new one added in the same
    // edit. The new one is not o1, so it does not inherit o1's count.
    const actor = await admin();
    expect(draftQuest(actor, { ...SLIME_CULL, requires: [] }, SLIME_CULL.id).ok).toBe(true);
    const r = draftQuest(
      actor,
      { ...SLIME_CULL, requires: [], objectives: [{ id: "", kill: "Orc", count: 2 }] },
      SLIME_CULL.id,
    );
    expect(r.ok ? "ok" : r.error).toBe("ok");
    const saved = service.draft().find((d) => d.dataset === "authoredQuests")
      ?.data as AuthoredQuest;
    expect(saved.objectives).toEqual([{ id: expect.stringMatching(/^o-/), kill: "Orc", count: 2 }]);
    expect(SLIME_CULL.objectives.map((o) => o.id)).not.toContain(saved.objectives[0]?.id);
  });

  test("a quest's id is lower-case words with dashes, and fixed once saved", async () => {
    const actor = await admin();
    const bad = draftQuest(actor, { ...SLIME_CULL, id: "Slime Cull" }, "Slime Cull");
    expect(bad.ok).toBe(false);
  });

  test("the row names the quests that depend on it", async () => {
    const actor = await admin();
    for (const q of QUEST_CHAIN) {
      expect(draftQuest(actor, { ...q, rewards: [], choose: undefined }, q.id).ok).toBe(true);
    }
    const detail = rowDetailOf(service, {
      dataset: "authoredQuests",
      part: "quests",
      key: "slime-gel",
    });
    expect(detail?.note).toBe(
      "Quests that depend on this one: The Mage's Way (mage-path) and The Warrior's Way (warrior-path) need it finished. Changing what it asks never affects characters already on those quests.",
    );
    expect(
      rowDetailOf(service, { dataset: "authoredQuests", part: "quests", key: "mage-path" })?.note,
    ).toBe(
      "Quests that depend on this one: The Warrior's Way (warrior-path) needs it not finished.",
    );
  });
});

describe("the publish checks", () => {
  test("every class, faction, counter and quest a quest names must exist, and skill XP goes to an XP skill", () => {
    const d = withQuests([
      {
        ...STICKY_SAMPLES,
        requires: [
          { questDone: "no-such-quest" },
          { classes: [999] },
          { faction: "pirates" },
          { counter: "Moons", atLeast: 1 },
        ],
        rewards: [{ faction: "ninjas" }, { counter: "Fire", add: 1 }, { skill: "Slash", xp: 5 }],
      },
    ]);
    expect(messages(d)).toEqual([
      "authoredQuests/quests/slime-gel: names the quest no-such-quest, which is not a quest: pick one from the Quests page",
      "authoredQuests/quests/slime-gel: needs class 999, which is not a class: pick from the Classes tab's list",
      "authoredQuests/quests/slime-gel: names the faction pirates, which is not a faction: pick one from the Community page's Factions tab",
      "authoredQuests/quests/slime-gel: names the counter Moons, which is not a counter: add it on the World Events page's Counters tab or pick one there",
      "authoredQuests/quests/slime-gel: names the faction ninjas, which is not a faction: pick one from the Community page's Factions tab",
      "authoredQuests/quests/slime-gel: gives Slash XP, but Slash levels by chance, so XP does nothing: give skill levels instead, or make it an XP skill on the Skills & Classes page",
    ]);
  });

  test("every NPC, monster, item and skill a quest names must exist", () => {
    const before = withQuests([]);
    const d = withQuests([
      {
        ...SLIME_CULL,
        giver: "Nobody",
        objectives: [
          { id: "a", kill: "Snark", count: 1 },
          { id: "b", collect: "Unobtainium", count: 1, drops: [{ monster: "Boojum", oneIn: 2 }] },
          { id: "c", speak: "Ghost Of Jim" },
          { id: "d", gather: "Juggling", count: 1 },
        ],
        rewards: [{ item: "Moon Cheese" }, { skill: "Whistling", xp: 5 }],
        choose: [{ item: "Apple" }, { item: "Sun Cheese" }],
      },
    ]);
    const said = referenceProblems(d, before)
      .map((p) => p.message)
      .join("\n");
    for (const name of [
      "Nobody",
      "Snark",
      "Unobtainium",
      "Boojum",
      "Ghost Of Jim",
      "Juggling",
      "Moon Cheese",
      "Whistling",
      "Sun Cheese",
    ]) {
      expect(said).toContain(name);
    }
  });

  test("a loop of prerequisites, and a quest needing X finished and X not finished, are errors", () => {
    const a = { ...SLIME_CULL, id: "a", requires: [{ questDone: "b" }] };
    const b = { ...SLIME_CULL, id: "b", requires: [{ questDone: "a" }] };
    const c = {
      ...SLIME_CULL,
      id: "c",
      requires: [{ questDone: "slime-cull" }, { questNotDone: "slime-cull" }],
    };
    expect(messages(withQuests([SLIME_CULL, a, b, c]))).toEqual([
      "authoredQuests/quests/a: needs itself finished first, round the loop a → b → a: no character can ever start it",
      "authoredQuests/quests/c: needs slime-cull finished and slime-cull not finished: no character can ever be offered it",
    ]);
    // The fixture's exclusive branches are fine: each shuts the other.
    expect(messages(withQuestChain(service.publishedContent()))).toEqual([]);
  });

  test("a quest no one can reach is refused: an unclickable NPC, two factions, an impossible gather or counter range", () => {
    const d = withQuests([
      {
        ...SLIME_CULL,
        giver: "Web",
        requires: [
          { faction: "mage" },
          { faction: "warrior" },
          { counter: "Fire", atLeast: 60, atMost: 40 },
          { counter: "Fire", atLeast: 500 },
        ],
        objectives: [
          { id: "a", gather: "Slash", count: 1 },
          { id: "b", gather: "Mining", count: 1, tile: "S3" },
          { id: "c", speak: "Pig" },
        ],
      },
    ]);
    const said = messages(d);
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: is given by Web, whom no player can click to open its window: pick another NPC",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: is spoken to Pig, whom no player can click to open its window: pick another NPC",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: needs membership of mage and warrior at once, and a character is in one faction: no character can ever be offered it",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: needs Fire between 60 and 40, which it can never be (it stays between 0 and 100)",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: needs Fire between 500 and anything, which it can never be (it stays between 0 and 100)",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: asks to gather with Slash, which no gathering spot trains: it can never be met",
    );
    expect(said).toContain(
      "authoredQuests/quests/slime-cull: asks to gather with Mining on tile S3, where no Mining spot is: it can never be met",
    );
  });

  test("a warp to a map the world does not have refuses the publish", async () => {
    const actor = await admin();
    expect(
      draftQuest(
        actor,
        {
          ...SLIME_CULL,
          requires: [],
          rewards: [{ warp: "x77y77", x: 1, y: 1 }],
          choose: undefined,
        },
        SLIME_CULL.id,
      ).ok,
    ).toBe(true);
    const done = service.publish(actor, service.draftRev(), "Nowhere", game.contentWorld);
    expect(done.ok).toBe(false);
    expect(service.check().map((p) => p.message)).toContain(
      "warps to x77y77, which is not a map of this world",
    );
  });
});

describe("offerings on the shared vocabulary", () => {
  test("an offering checks a level and gives an item and XP; with no room in the bag it is refused whole", async () => {
    const actor = await admin();
    const r = service.draftSet(
      actor,
      { dataset: "events", part: "offerings", key: "Apple for a pie" },
      "set",
      {
        name: "Apple for a pie",
        item: "Apple",
        onto: "Fountain",
        checks: [{ level: 2, refusal: "The fountain ignores beginners." }],
        changes: [{ item: "Ale" }, { xp: 7 }],
        message: "The {onto} returns an Ale.",
      },
    );
    expect(r.ok ? "ok" : r.error).toBe("ok");
    const done = service.publish(actor, service.draftRev(), "A pie fountain", game.contentWorld);
    expect(done.ok ? "ok" : done.error).toBe("ok");
    const ann = await make("Ann");
    game.enter(ann.characterId, false, "10.0.0.7");
    game.intent(ann.characterId, { t: "mapReady" });
    const a = game.world.players.get(ann.characterId) as Player;
    a.facing = "E";
    a.map.ground.push({
      id: "f",
      item: "Fountain",
      x: a.x + 1,
      y: a.y,
      kind: "admin",
      expiresAt: null,
    });
    a.char.bag.fill(null);
    a.char.bag[0] = { item: "Apple", qty: 1 };
    const said = () =>
      sent
        .splice(0)
        .flatMap((m) => (m.to === ann.characterId && m.msg.t === "chat" ? [m.msg.text] : []));
    sent.length = 0;
    a.char.vitals.level = 1;
    game.intent(ann.characterId, { t: "drop", slot: 1 });
    expect(said()).toEqual(["The fountain ignores beginners."]);
    a.char.vitals.level = 2;
    const exp = a.char.vitals.exp;
    game.intent(ann.characterId, { t: "drop", slot: 1 });
    expect(said()).toEqual([
      "You receive Ale.",
      "You gain 7 experience.",
      "The Fountain returns an Ale.",
    ]);
    expect(a.char.bag[0]).toEqual({ item: "Ale", qty: 1 });
    expect(a.char.vitals.exp).toBe(exp + 7);
    // Saved with the bag it took the apple from, not left for the next periodic save (Sol's and
    // Neon's review).
    expect(
      (db.query("SELECT exp FROM characters WHERE id = ?").get(ann.characterId) as { exp: number })
        .exp,
    ).toBe(exp + 7);
    // A full bag (the apple's line stays, as a stack of 2): nothing happens and the apple stays.
    a.char.bag[0] = { item: "Apple", qty: 2 };
    for (let i = 1; i < 15; i++) {
      a.char.bag[i] = { item: `Rock ${i}`, qty: 1 };
    }
    game.intent(ann.characterId, { t: "drop", slot: 1 });
    expect(said()).toEqual(["You have no room in your bag for the reward."]);
    expect(a.char.bag[0]).toEqual({ item: "Apple", qty: 2 });
  });
});
