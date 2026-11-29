/**
 * Bot script for authored quests on the real server, over the quest chain in
 * tests/fixtures/quest-chain.ts laid into the operator layer. Ann, an administrator, takes Slime
 * Cull from Jim and kills its three Slimes by a sword, a Fireball and an arrow (Bob, on the same
 * quest, is credited none of them), speaks to Kanta and turns it in to Missie with a pick. She takes
 * Slime Patrol, finishes it, is refused it again until 24 hours pass, then takes it again. Sticky
 * Samples gives a quest-only Slime Gel she cannot drop; she abandons it (the gel goes) and takes it
 * again. She mines, and an edit published mid-quest lowers the gel needed (the quest is ready at
 * once) and deletes Slime Patrol (cancelled, its record kept). She turns Sticky Samples in, takes
 * the mage's way and is refused the warrior's. A restart keeps her journal.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { classicData } from "@secondstaronline/data/classic";
import { NOTHING, type ServerMsg, tileLoc, withTile } from "@secondstaronline/shared";

import { setRole } from "../src/persistence/accounts.ts";
import { upsertContentRow } from "../src/persistence/content.ts";
import type { Db } from "../src/persistence/database.ts";
import { loadQuestLog } from "../src/persistence/quests.ts";
import type { Rng } from "../src/rng.ts";
import { placeMonster } from "../src/systems/monsters/spawn.ts";
import type { Player } from "../src/systems/world/world.ts";
import { questChainRows, STICKY_SAMPLES } from "../tests/fixtures/quest-chain.ts";
import {
  type Bot,
  chats,
  connectBot,
  face,
  idOf,
  make,
  settle,
  startTestServer,
  type TestServer,
} from "./harness.ts";

/** `random(n)` answers from `wins`, else n: no spawn, push, move or monster attack. */
const wins: Record<number, number> = {};
const rng: Rng = { random: (n) => (n >= 1 ? (wins[n] ?? n) : 0) };

const HOUR = 3_600_000;
let clockMs = Date.parse("2026-11-29T12:00:00.000Z");

const JIM = 1;
const MISSIE = 2;
const KANTA = 3;
const MONSTER = 4;

function layOperatorRows(db: Db) {
  for (const r of questChainRows(classicData)) {
    upsertContentRow(db, {
      dataset: r.dataset as never,
      part: r.part,
      key: r.key,
      op: "set",
      data: r.data,
      baseHash: null,
      baseData: null,
      updatedBy: "test",
      updatedAt: "2026-11-29T00:00:00.000Z",
    });
  }
  // A mining rock west of where Ann stands.
  const row = db.query("SELECT layer2 AS l FROM maps WHERE mx = 1000 AND my = 992").get() as {
    l: string;
  };
  const rows = withTile(JSON.parse(row.l) as string[], 4, 6, "B8");
  db.run("UPDATE maps SET layer2 = ? WHERE mx = 1000 AND my = 992", [JSON.stringify(rows)]);
}

describe("authored quests on a running server", () => {
  const dbPath = join(tmpdir(), `sso-quests-${process.pid}-${Date.now()}.sqlite`);
  let server: TestServer;
  let ann: Bot;
  let bob: Bot;
  let seq = 0;

  const tick = async (n: number) => {
    await settle();
    for (let i = 0; i < n; i++) {
      // The clock moves with the sim, as the gateway's message allowance does.
      server.clock.advance(50);
      server.tickNow(1);
    }
    await settle();
  };
  const login = async (name: string): Promise<Bot> => {
    const bot = await connectBot(server.wsUrl);
    bot.send({ t: "login", name, password: "secret" });
    await bot.waitFor((m) => m.t === "snapshot");
    bot.send({ t: "mapReady" });
    await settle();
    return bot;
  };
  const player = (name: string) =>
    [...server.game.world.players.values()].find((p) => p.name === name) as Player;
  const room = () => server.game.world.rooms.get("x1000y992");
  /** Staging: a live monster of `name` in roster slot `slot` at (x, y), with `hp` hit points. */
  const stand = (slot: number, name: string, x: number, y: number, hp = 50) => {
    const s = room()?.map.slots[slot - 1];
    if (!s) {
      throw new Error("no slot");
    }
    s.species = name;
    s.live = { ...placeMonster(name, x, y, rng), hp };
    s.dirty = true;
  };
  /** Opens the Bio window of the NPC in `slot`, as a click on it does. */
  const open = async (bot: Bot, slot: number) => {
    server.clock.advance(100);
    bot.send({ t: "npcClose" });
    bot.send({ t: "npcClick", slot });
    await settle();
  };
  const bios = (bot: Bot) =>
    bot.inbox.flatMap((m) => (m.t === "bio" ? [m] : [])) as Extract<ServerMsg, { t: "bio" }>[];
  const lastText = (bot: Bot) =>
    bot.inbox.filter((m) => m.t === "questText").at(-1) as
      | Extract<ServerMsg, { t: "questText" }>
      | undefined;
  /** Holds the attack until `done` holds (a kill's or a gather's line) or `limit` ticks pass. */
  const attackUntil = async (bot: Bot, done: () => boolean, limit = 400) => {
    // An open Bio window holds the keys.
    bot.send({ t: "npcClose" });
    bot.send({ t: "attack", seq: ++seq, held: true });
    await settle();
    for (let i = 0; i < limit && !done(); i++) {
      server.clock.advance(50);
      server.tickNow(1);
      await settle(1);
    }
    bot.send({ t: "attack", seq: ++seq, held: false });
    await tick(1);
  };
  const bagOf = (name: string) =>
    player(name).char.bag.flatMap((l) => (l ? [`${l.item}-${l.qty}`] : []));
  const ask = async (bot: Bot, msg: Record<string, unknown>, t: string) => {
    const s = ++seq;
    bot.send({ ...msg, seq: s } as never);
    return (await bot.waitFor((m) => m.t === t && "seq" in m && m.seq === s, 30_000)) as Extract<
      ServerMsg,
      { t: "contentResult" }
    >;
  };

  beforeAll(async () => {
    server = startTestServer({
      rng,
      dbPath,
      isoNow: () => new Date(clockMs).toISOString(),
      prepare: layOperatorRows,
    });
    const bot = await connectBot(server.wsUrl);
    for (const name of ["Ann", "Bob"]) {
      bot.send(make(name, 1));
      await bot.waitFor((m) => m.t === "created");
      bot.clear();
    }
    bot.close();
    const db = server.db;
    const acc = db
      .query<{ account_id: string }, [string]>("SELECT account_id FROM characters WHERE name = ?")
      .get("Ann");
    setRole(db, acc?.account_id ?? "", "administrator", "2026-11-29T00:00:00.000Z");
    db.run("UPDATE characters SET x = 5, y = 6, sp = 500, sp_max = 500 WHERE name = 'Ann'");
    db.run("UPDATE characters SET x = 12, y = 10 WHERE name = 'Bob'");
    ann = await login("Ann");
    bob = await login("Bob");
    stand(JIM, "Jim", 14, 2);
    stand(MISSIE, "Missie", 15, 2);
    stand(KANTA, "Kanta", 16, 2);
    await tick(2);
  });
  afterAll(async () => {
    ann?.close();
    bob?.close();
    await server.stop();
    await Bun.file(dbPath).delete();
  });

  test("Jim's window lists Slime Cull for Ann, with its text; both Ann and Bob accept it", async () => {
    ann.clear();
    await open(ann, JIM);
    expect(bios(ann).at(-1)?.quests).toEqual([
      { id: "slime-cull", name: "Slime Cull", state: "available" },
    ]);
    ann.send({ t: "questOpen", quest: "slime-cull" });
    await settle();
    expect(lastText(ann)).toMatchObject({ npc: "Jim", state: "offer" });
    // Accepted only from the giver's own window: Missie's is refused.
    await open(ann, MISSIE);
    ann.send({ t: "questAccept", quest: "slime-cull" });
    await settle();
    expect(chats(ann)).toContain("That quest is not offered to you here.");
    await open(ann, JIM);
    ann.send({ t: "questAccept", quest: "slime-cull" });
    await open(bob, JIM);
    bob.send({ t: "questAccept", quest: "slime-cull" });
    await settle();
    expect(chats(ann)).toContain("Quest accepted: Slime Cull.");
    expect(chats(bob)).toContain("Quest accepted: Slime Cull.");
    ann.send({ t: "npcClose" });
    bob.send({ t: "npcClose" });
    await tick(1);
  });

  test("Ann's kills count by sword, Fireball and arrow; Bob, who struck none of them, is credited none", async () => {
    const credited = (n: number) => () => chats(ann).includes(`Slime Cull: Kill Slime ${n}/3`);
    // A sword: a Slime north of Ann, on its last hit point.
    ann.clear();
    bob.clear();
    const a = player("Ann");
    a.char.equip.weapon = "Long Sword";
    face(server, "Ann", "N");
    stand(MONSTER, "Slime", 5, 5, 0);
    await attackUntil(ann, credited(1));
    expect(chats(ann)).toContain("Slime Cull: Kill Slime 1/3");
    // A Fireball at a Slime two tiles east.
    stand(MONSTER, "Slime", 7, 6, 0);
    a.spell.book = ["Fireball"];
    a.char.bag[0] = { item: "Red Crystal", qty: 10 };
    a.invDirty = true;
    await tick(30);
    const at = tileLoc(7, 6);
    ann.send({ t: "cast", spell: "Fireball", x: at.h, y: at.v });
    for (let i = 0; i < 60 && !credited(2)(); i++) {
      await tick(1);
    }
    expect(chats(ann)).toContain("Slime Cull: Kill Slime 2/3");
    // An arrow at a Slime three tiles east.
    stand(MONSTER, "Slime", 8, 6, 0);
    a.char.equip.weapon = "Wooden Bow";
    a.char.equip.offHand = "Red Arrows";
    face(server, "Ann", "E");
    await attackUntil(ann, credited(3));
    expect(chats(ann)).toContain("Slime Cull: Kill Slime 3/3");
    expect(chats(bob).filter((l) => l.startsWith("Slime Cull"))).toEqual([]);
    expect(loadQuestLog(server.db, idOf(server.db, "Bob")).active).toEqual([
      expect.objectContaining({ quest: "slime-cull", counts: {} }),
    ]);
  });

  test("speaking to Kanta readies it; it is turned in to Missie, not Jim, with the pick", async () => {
    ann.clear();
    await open(ann, KANTA);
    expect(chats(ann)).toContain("Slime Cull: spoke to Kanta.");
    expect(chats(ann)).toContain("Slime Cull: every objective is done. Return to turn it in.");
    await tick(1);
    // The marker over Missie (slot 2) is the yellow "?".
    const marks = ann.inbox
      .flatMap((m) => (m.t === "delta" ? m.events : []))
      .filter((e) => e.e === "questMarks")
      .at(-1);
    expect(marks).toMatchObject({ marks: [null, "ready", null, null] });
    await open(ann, JIM);
    ann.send({ t: "questTurnIn", quest: "slime-cull", choice: 1 });
    await settle();
    expect(chats(ann)).toContain("You are no longer near anyone who takes that quest.");
    await open(ann, MISSIE);
    expect(bios(ann).at(-1)?.quests).toEqual([
      { id: "slime-cull", name: "Slime Cull", state: "ready" },
    ]);
    ann.send({ t: "questTurnIn", quest: "slime-cull" });
    await settle();
    expect(chats(ann)).toContain("Pick one of the rewards first.");
    const gold = player("Ann").char.gold;
    // A pick the window no longer shows is refused (the list changed since it was drawn).
    ann.send({ t: "questTurnIn", quest: "slime-cull", choice: 1, picked: "Apple" });
    await settle();
    expect(chats(ann)).toContain("The rewards have changed since you looked: pick again.");
    ann.send({ t: "questTurnIn", quest: "slime-cull", choice: 1, picked: "2 x Ale" });
    await settle();
    expect(chats(ann)).toContain("Quest complete: Slime Cull.");
    expect(chats(ann)).toContain("You receive 2 x Ale.");
    expect(player("Ann").char.gold).toBe(gold + 50);
    expect(lastText(ann)).toMatchObject({ state: "done", npc: "Missie" });
    // Saved with the bag in one go.
    const log = loadQuestLog(server.db, idOf(server.db, "Ann"));
    expect(log.done).toEqual([{ quest: "slime-cull", times: 1, lastAt: clockMs }]);
  });

  test("Slime Patrol repeats after its 24 hours, and not before", async () => {
    ann.clear();
    await open(ann, JIM);
    ann.send({ t: "questAccept", quest: "slime-patrol" });
    await settle();
    const a = player("Ann");
    a.char.equip.weapon = "Long Sword";
    a.char.equip.offHand = NOTHING;
    face(server, "Ann", "N");
    stand(MONSTER, "Slime", 5, 5, 0);
    await attackUntil(ann, () => chats(ann).includes("Slime Patrol: Kill Slime 1/1"));
    await open(ann, JIM);
    ann.send({ t: "questTurnIn", quest: "slime-patrol" });
    await settle();
    expect(chats(ann)).toContain("Quest complete: Slime Patrol.");
    clockMs += 23 * HOUR;
    await open(ann, JIM);
    expect(bios(ann).at(-1)?.quests ?? []).toEqual([]);
    ann.send({ t: "questAccept", quest: "slime-patrol" });
    await settle();
    expect(chats(ann).at(-1)).toBe("That quest is not offered to you here.");
    clockMs += HOUR;
    await open(ann, JIM);
    ann.send({ t: "questAccept", quest: "slime-patrol" });
    await settle();
    expect(chats(ann).at(-1)).toBe("Quest accepted: Slime Patrol.");
  });

  test("Sticky Samples' gel drops only for Ann, stays in her bag, and goes when she abandons", async () => {
    ann.clear();
    await open(ann, MISSIE);
    ann.send({ t: "questAccept", quest: "slime-gel" });
    await settle();
    stand(MONSTER, "Slime", 5, 5, 0);
    await attackUntil(ann, () => chats(ann).includes("You find Slime Gel."));
    expect(bagOf("Ann")).toContain("Slime Gel-1");
    const slot = player("Ann").char.bag.findIndex((l) => l?.item === "Slime Gel") + 1;
    ann.send({ t: "drop", slot });
    await settle();
    expect(chats(ann).at(-1)).toBe(
      "That is a quest item: it stays with you until the quest is done.",
    );
    expect(bagOf("Ann")).toContain("Slime Gel-1");
    ann.send({ t: "journalOpen" });
    await settle();
    expect(ann.inbox.filter((m) => m.t === "journal").at(-1)).toMatchObject({
      open: true,
      max: 25,
      quests: [
        { id: "slime-patrol" },
        { id: "slime-gel", objectives: [{ have: 1, need: 2 }, { have: 0 }] },
      ],
    });
    ann.send({ t: "questGiveUp", quest: "slime-gel" });
    await settle();
    expect(chats(ann)).toContain("Quest abandoned: Sticky Samples.");
    expect(chats(ann)).toContain("Taken from your bag: Slime Gel.");
    expect(bagOf("Ann").some((l) => l.startsWith("Slime Gel"))).toBe(false);
    // Taken again, from the start.
    await open(ann, MISSIE);
    ann.send({ t: "questAccept", quest: "slime-gel" });
    stand(MONSTER, "Slime", 5, 5, 0);
    await settle();
    await attackUntil(
      ann,
      () => chats(ann).filter((l) => l === "You find Slime Gel.").length === 2,
    );
    expect(bagOf("Ann")).toContain("Slime Gel-1");
  });

  test("a gather counts for Mining", async () => {
    ann.clear();
    const a = player("Ann");
    a.char.equip.weapon = "Mining Hammer";
    face(server, "Ann", "W");
    wins[12] = 1;
    await attackUntil(ann, () => chats(ann).includes("Sticky Samples: Mining 1/1"), 800);
    delete wins[12];
    expect(chats(ann)).toContain("Sticky Samples: Mining 1/1");
  });

  test("a publish mid-quest: the gel needed drops to 1, so it is ready at once; Slime Patrol is deleted and cancelled, its record kept", async () => {
    ann.clear();
    const edited = {
      ...STICKY_SAMPLES,
      objectives: STICKY_SAMPLES.objectives.map((o) => ("collect" in o ? { ...o, count: 1 } : o)),
    };
    const r1 = await ask(
      ann,
      {
        t: "contentDraft",
        dataset: "authoredQuests",
        part: "quests",
        key: "slime-gel",
        op: "set",
        data: edited,
      },
      "contentResult",
    );
    expect(r1.ok ? "ok" : r1.text).toBe("ok");
    const r2 = await ask(
      ann,
      {
        t: "contentDraft",
        dataset: "authoredQuests",
        part: "quests",
        key: "slime-patrol",
        op: "remove",
        data: null,
      },
      "contentResult",
    );
    expect(r2.ok ? "ok" : r2.text).toBe("ok");
    const overview = (await (async () => {
      const s = ++seq;
      ann.send({ t: "contentOverview", seq: s });
      return ann.waitFor((m) => m.t === "contentOverview" && m.seq === s);
    })()) as Extract<ServerMsg, { t: "contentOverview" }>;
    const done = await ask(
      ann,
      { t: "contentPublish", summary: "Less gel; no patrol", draftRev: overview.overview.draftRev },
      "contentResult",
    );
    expect(done.ok ? "ok" : `${done.text}: ${JSON.stringify(overview.overview.problems)}`).toBe(
      "ok",
    );
    await tick(1);
    expect(chats(ann)).toContain(
      "slime-patrol is no longer a quest. It has been taken from your journal.",
    );
    const log = loadQuestLog(server.db, idOf(server.db, "Ann"));
    expect(log.active.map((q) => q.quest)).toEqual(["slime-gel"]);
    expect(log.done.find((d) => d.quest === "slime-patrol")?.times).toBe(1);
    await open(ann, MISSIE);
    expect(bios(ann).at(-1)?.quests).toEqual([
      { id: "slime-gel", name: "Sticky Samples", state: "ready" },
    ]);
  });

  test("turned in: the gel is taken, the sword and the Mining XP given; the mage's way shuts the warrior's", async () => {
    ann.clear();
    ann.send({ t: "questTurnIn", quest: "slime-gel" });
    await settle();
    expect(chats(ann)).toContain("Taken from your bag: Slime Gel.");
    expect(chats(ann)).toContain("You receive Long Sword.");
    expect(bagOf("Ann").some((l) => l.startsWith("Slime Gel"))).toBe(false);
    await open(ann, KANTA);
    expect(
      bios(ann)
        .at(-1)
        ?.quests?.map((q) => q.id),
    ).toEqual(["mage-path", "warrior-path"]);
    ann.send({ t: "questAccept", quest: "mage-path" });
    await settle();
    ann.send({ t: "questTurnIn", quest: "mage-path" });
    await settle();
    expect(chats(ann)).toContain("Quest complete: The Mage's Way.");
    expect(player("Ann").char.faction.key).toBe("mage");
    ann.send({ t: "questAccept", quest: "warrior-path" });
    await settle();
    expect(chats(ann).at(-1)).toBe("You have chosen the mage's way.");
  });

  test("a restart keeps every record and the journal", async () => {
    ann.close();
    bob.close();
    await settle();
    await server.stop();
    server = startTestServer({ rng, dbPath, isoNow: () => new Date(clockMs).toISOString() });
    ann = await login("Ann");
    bob = await login("Bob");
    const log = server.game.world.players.size > 0 ? player("Ann").quests : null;
    expect(log?.done.map((d) => d.quest).sort()).toEqual([
      "mage-path",
      "slime-cull",
      "slime-gel",
      "slime-patrol",
    ]);
    expect(player("Bob").quests.active.map((a) => a.quest)).toEqual(["slime-cull"]);
  });
});
