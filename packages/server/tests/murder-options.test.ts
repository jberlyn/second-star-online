/**
 * A world's murderer options (`social.json` `murder`): a murderer who dies loses a level, banks
 * refuse murderers, murderers glow red, and player kills are counted. Classic has none of them.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";
import {
  buildContentStore,
  type ContentData,
  DEFAULT_DEATH_DROPS,
  drawProfile,
  giveBio,
  highScorePoints,
  installContent,
  PARDON_EFFECT_LINE,
  planEffects,
  type ServerMsg,
} from "@secondstaronline/shared";

import { bankChat } from "../src/systems/economy/intents.ts";
import { checkDeath } from "../src/systems/progression/vitals.ts";
import { bioSource } from "../src/systems/social/bios.ts";
import { flagKiller, pardon } from "../src/systems/social/murder.ts";
import { makeEffects } from "../src/systems/world/effects.ts";
import { type Player, playerView, type Room } from "../src/systems/world/world.ts";
import { ARCHIVE_NPCS, player, rngByN, setup, testMap } from "./helpers/sim.ts";

type Murder = ContentData["social"]["murder"];

/** Installs Classic with `murder` changed. */
function withMurder(change: Partial<Murder>): void {
  const d = structuredClone(classicData) as ContentData;
  d.social.murder = { ...d.social.murder, ...change };
  installContent(buildContentStore(d));
}

afterEach(() => installContent(buildContentStore(classicData as ContentData)));

type Out = { to: string; msg: ServerMsg }[];
const chats = (out: Out, id: string) =>
  out.flatMap((o) => (o.to === id && o.msg.t === "chat" ? [o.msg.text] : []));

function scene() {
  const map = testMap("x5y5");
  const s = setup([map]);
  const bob = player("Bob", map, 5, 5);
  const ann = player("Ann", map, 6, 5);
  s.join(bob);
  s.join(ann);
  const room = s.world.rooms.get("x5y5") as Room;
  return { ...s, map, bob, ann, room };
}

/** Kills `p` at once, as the tick's death check does. */
function die(s: ReturnType<typeof scene>, p: Player) {
  p.char.vitals.hp = 0;
  const rng = rngByN();
  return checkDeath(s.room, p, rng, {
    item: { world: s.world, rng, now: 0 },
    rules: DEFAULT_DEATH_DROPS,
    everyDeath: false,
  });
}

describe("a murderer who dies loses a level (murder.levelLoss)", () => {
  const LINE = "Due to dying as a vile murderer, you have dropped a character level.";
  const levelled = (p: Player) => {
    Object.assign(p.char.vitals, { level: 5, hpMax: 40, spMax: 30, exp: 20, expNeeded: 600 });
  };

  test("Classic leaves it out: a murderer keeps their level", () => {
    const s = scene();
    levelled(s.bob);
    s.bob.char.wanted = true;
    const r = die(s, s.bob);
    expect(r.kind === "death" ? r.lines : null).toEqual([]);
    expect(s.bob.char.vitals.level).toBe(5);
    expect(s.bob.char.vitals.hpMax).toBe(40);
  });

  test("with it, a wanted character drops one level and what it gave, and is told", () => {
    withMurder({ levelLoss: { text: LINE } });
    const s = scene();
    levelled(s.bob);
    s.bob.char.wanted = true;
    const r = die(s, s.bob);
    expect(r.kind === "death" ? r.lines : null).toEqual([LINE]);
    const v = s.bob.char.vitals;
    expect(v.level).toBe(4);
    // Classic's row gives 1 HP and 1 SP a level.
    expect([v.hpMax, v.spMax]).toEqual([39, 29]);
    // The XP within the level is kept, short of what the lower level takes.
    expect(v.exp).toBe(Math.min(20, v.expNeeded - 1));
    expect(v.expNeeded).toBeGreaterThan(0);
  });

  test("only a murderer, never below level 1, and not in an arena or Lightning game", () => {
    withMurder({ levelLoss: { text: LINE } });
    const s = scene();
    levelled(s.bob);
    die(s, s.bob);
    expect(s.bob.char.vitals.level).toBe(5);
    s.ann.char.wanted = true;
    s.ann.char.vitals.level = 1;
    const r = die(s, s.ann);
    expect(r.kind === "death" ? r.lines : null).toEqual([]);
    expect(s.ann.char.vitals.level).toBe(1);
  });
});

describe("murderers cannot use the bank (murder.bankRefused)", () => {
  const REFUSAL = "You can not use the bank while being a vile murderer.";
  /** A living banker in slot 3. */
  const bankScene = () => {
    const map = testMap("x1000y992");
    const slot = map.slots[2];
    if (!slot) {
      throw new Error("slot");
    }
    slot.species = "Andero";
    slot.live = {
      name: "Andero",
      hp: 0,
      x: 3,
      y: 3,
      facing: "S",
      anim: 0,
      fromX: 3,
      fromY: 3,
      queue: [],
      hitCountb: 0,
    };
    const p = player("Al", map, 6, 4);
    p.char.gold = 100;
    p.char.wanted = true;
    return p;
  };

  test("Classic leaves it out: a murderer banks", () => {
    const p = bankScene();
    expect(chats(bankChat(ARCHIVE_NPCS, p, "/deposit 40"), "Al")).toEqual([
      "You deposit 40 gold. You now have 40 gold in the bank.",
    ]);
  });

  test("with it, a murderer is refused every bank command and nothing moves", () => {
    withMurder({ bankRefused: { text: REFUSAL } });
    const p = bankScene();
    for (const cmd of ["/balance", "/deposit 40", "/withdraw 1"]) {
      expect(chats(bankChat(ARCHIVE_NPCS, p, cmd), "Al")).toEqual([REFUSAL]);
    }
    expect([p.char.gold, p.char.bank]).toEqual([100, null]);
    p.char.wanted = false;
    expect(chats(bankChat(ARCHIVE_NPCS, p, "/deposit 40"), "Al")).toEqual([
      "You deposit 40 gold. You now have 40 gold in the bank.",
    ]);
  });
});

const murdererEvents = (out: Out, id: string) =>
  out.flatMap((o) =>
    o.to === id && o.msg.t === "delta" ? o.msg.events.filter((e) => e.e === "murderer") : [],
  );

describe("murderers glow red (murder.glow)", () => {
  test("Classic leaves it out: no glow is sent", () => {
    const s = scene();
    s.bob.char.wanted = true;
    expect(murdererEvents(s.run(1), "Ann")).toEqual([]);
    expect(playerView(s.bob).murderer).toBeUndefined();
  });

  test("with it, the map is told when a player is flagged and when pardoned, at once", () => {
    withMurder({ glow: true });
    const s = scene();
    s.run(1);
    expect(playerView(s.bob).murderer).toBeUndefined();
    s.bob.char.wanted = true;
    expect(playerView(s.bob).murderer).toBe(true);
    const on = s.run(1);
    expect(murdererEvents(on, "Ann")).toEqual([{ e: "murderer", id: "Bob", on: true }]);
    // The murderer sees their own glow too.
    expect(murdererEvents(on, "Bob")).toEqual([{ e: "murderer", id: "Bob", on: true }]);
    expect(murdererEvents(s.run(1), "Ann")).toEqual([]);
    pardon(s.bob, "Staff");
    expect(murdererEvents(s.run(1), "Ann")).toEqual([{ e: "murderer", id: "Bob", on: false }]);
    expect(playerView(s.bob).murderer).toBeUndefined();
  });

  test("a murderer logging in glows from the snapshot: no repeat on the first tick, and a pardon before it is sent", () => {
    withMurder({ glow: true });
    const login = () => {
      const map = testMap("x5y5");
      const s = setup([map]);
      const ann = player("Ann", map, 6, 5);
      s.join(ann);
      const bob = player("Bob", map, 5, 5);
      bob.char.wanted = true;
      s.join(bob);
      return { ...s, bob };
    };
    // The arrival showed the glow already: the first tick repeats nothing.
    const s = login();
    expect(murdererEvents(s.run(1), "Ann")).toEqual([]);
    // Pardoned before any tick ran: the glow-off still goes out.
    const t = login();
    pardon(t.bob, "Staff");
    expect(murdererEvents(t.run(1), "Ann")).toEqual([{ e: "murderer", id: "Bob", on: false }]);
  });
});

describe("player kills are counted (murder.pvpKills)", () => {
  const WORDS = { stats: "PvP Kills", bio: "PvP Kills: {N}" };
  /** Ann kills `victim` as the death lock's end judges it. */
  const killedByAnn = (s: ReturnType<typeof scene>, victim: Player) => {
    victim.lastToHitId = s.ann.id;
    victim.lastToHitMe = s.ann.name;
    return flagKiller(s.world, victim);
  };

  test("Classic leaves it out: nothing is counted or sent", () => {
    const s = scene();
    killedByAnn(s, s.bob);
    expect(s.ann.char.wanted).toBe(true);
    expect(s.ann.char.pvpKills).toBeUndefined();
    const sheets = s.run(1).flatMap((o) => (o.msg.t === "sheet" ? [o.msg] : []));
    expect(sheets.some((m) => "pvpKills" in m)).toBe(false);
  });

  test("each kill that flags the killer counts, even one already wanted; a murderer's death does not", () => {
    withMurder({ pvpKills: WORDS });
    const s = scene();
    killedByAnn(s, s.bob);
    expect(s.ann.char.pvpKills).toBe(1);
    killedByAnn(s, s.bob);
    expect(s.ann.char.pvpKills).toBe(2);
    // Killing someone wanted is free: no flag, no count.
    s.bob.char.wanted = true;
    killedByAnn(s, s.bob);
    expect(s.ann.char.pvpKills).toBe(2);
    // A death no player is credited with counts nothing.
    s.ann.lastToHitId = null;
    expect(flagKiller(s.world, s.ann).killer).toBeNull();
    const sheet = s.run(1).find((o) => o.to === "Ann" && o.msg.t === "sheet")?.msg;
    expect(sheet && "pvpKills" in sheet ? sheet.pvpKills : null).toBe(2);
  });

  test("the Bio shows the count after the score, and the score adds it only when asked", () => {
    withMurder({ pvpKills: WORDS });
    const s = scene();
    s.bob.char.pvpKills = 3;
    const bio = drawProfile(giveBio(bioSource(s.world, s.bob)), "Ann").bio;
    const at = bio.findIndex((l) => l.startsWith("Score: "));
    expect(bio[at + 1]).toBe("PvP Kills: 3");
    const v = s.bob.char.vitals;
    const plain = highScorePoints(s.bob.char.skills, v.hpMax, v.spMax, 3);
    withMurder({ pvpKills: { ...WORDS, score: true } });
    expect(highScorePoints(s.bob.char.skills, v.hpMax, v.spMax, 3)).toBe(plain + 3);
    expect(drawProfile(giveBio(bioSource(s.world, s.bob)), "Ann").bio).toContain(
      `Score: ${plain + 3}`,
    );
  });

  test("Classic's Bio has no count line", () => {
    const s = scene();
    const before = drawProfile(giveBio(bioSource(s.world, s.bob)), "Ann").bio;
    s.bob.char.pvpKills = 3;
    expect(drawProfile(giveBio(bioSource(s.world, s.bob)), "Ann").bio).toEqual(before);
    expect(giveBio(bioSource(s.world, s.bob))).toHaveLength(11);
  });
});

describe("the pardon effect", () => {
  const plan = (effects: Parameters<typeof planEffects>[0], p: Player) => {
    const r = planEffects(effects, { bag: p.char.bag, gold: p.char.gold }, {}, rngByN());
    if (!r.ok) {
      throw new Error("plan");
    }
    return r.plan;
  };

  test("clears the murder flag as /pardon does, says its line and is saved; jail stays", () => {
    const s = scene();
    s.bob.char.wanted = true;
    s.bob.jailUntil = 123;
    const line = "*** All your sins have been forgiven and you are no longer a vile murderer.";
    const out = makeEffects(s.world, s.bob, plan([{ pardon: true, text: line }], s.bob));
    expect(s.bob.char.wanted).toBe(false);
    expect(s.bob.jailUntil).toBe(123);
    expect(s.bob.progressSaveDue).toBe(true);
    expect(chats(out, "Bob")).toEqual([line]);
  });

  test("its own line when it gives none, said whether or not they were wanted", () => {
    const s = scene();
    const out = makeEffects(s.world, s.bob, plan([{ pardon: true }], s.bob));
    expect(chats(out, "Bob")).toEqual([PARDON_EFFECT_LINE]);
    expect(s.bob.char.wanted).toBe(false);
  });

  test("where murderers glow, the glow goes with the next tick", () => {
    withMurder({ glow: true });
    const s = scene();
    s.bob.char.wanted = true;
    s.run(1);
    makeEffects(s.world, s.bob, plan([{ pardon: true }], s.bob));
    expect(murdererEvents(s.run(1), "Ann")).toEqual([{ e: "murderer", id: "Bob", on: false }]);
  });
});
