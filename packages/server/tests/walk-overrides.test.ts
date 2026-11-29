/**
 * Per-map walkability overrides on the server: a cell forced walkable or blocked on foot whatever
 * its tiles say. Players and monsters walk by them; a boat keeps the tile rules. They are saved
 * with the map, outlast tile changes, travel to the client in the map view, and a house built over
 * them clears its footprint's.
 */
import { beforeEach, describe, expect, test } from "bun:test";

import {
  blocksPlayer,
  type ContentMapsView,
  footWalkGrid,
  type ServerMsg,
  type WalkOverride,
} from "@secondstaronline/shared";

import { pointProblem } from "../src/content/contract.ts";
import { createGame, type Game } from "../src/game.ts";
import { setRole } from "../src/persistence/accounts.ts";
import { type Db, openDatabase } from "../src/persistence/database.ts";
import { findMapByCoords, saveMap, saveMapWalkOverrides } from "../src/persistence/maps.ts";
import { migrate } from "../src/persistence/migrations.ts";
import { editorView } from "../src/systems/admin/worldedit.ts";
import { demolish } from "../src/systems/housing/houses.ts";
import { actionIntent, type ItemCtx, useIntent } from "../src/systems/inventory/items.ts";
import { nextStep } from "../src/systems/monsters/ai.ts";
import { type MonsterSlot, species } from "../src/systems/monsters/slots.ts";
import { refusesTile } from "../src/systems/monsters/spawn.ts";
import { setHeld, walkWorld } from "../src/systems/movement/movement.ts";
import { crossMapEdge } from "../src/systems/world/tick.ts";
import {
  mapView,
  type Player,
  type Room,
  refreshWalk,
  setTile,
  toWorldMap,
  type WorldMap,
} from "../src/systems/world/world.ts";
import { prepareScenarioMap } from "./helpers/scenario-map.ts";
import { NEVER_PUSH, player, rngByN, setup, testMap } from "./helpers/sim.ts";

/**
 * Grass (G1) west of column 8 and sea (W1) from column 8 east, with a tree (S3) at (6, 3) and
 * (7, 4). Forced walkable: the water at (8, 5) and the tree at (6, 3). Forced blocked: the grass at
 * (4, 5). The tree at (7, 4) is forced walkable too (land a boat must still not sail onto).
 */
const OVERRIDES: WalkOverride[] = [
  { x: 6, y: 3, walk: true },
  { x: 7, y: 4, walk: true },
  { x: 4, y: 5, walk: false },
  { x: 8, y: 5, walk: true },
];

function coast(overrides: WalkOverride[] = OVERRIDES): WorldMap {
  const base = testMap(
    "x1000y992",
    [
      [6, 3],
      [7, 4],
    ],
    (x) => (x >= 8 ? "W1" : "G1"),
  );
  base.walkOverrides = overrides.map((o) => ({ ...o }));
  refreshWalk(base);
  return base;
}

function live(map: WorldMap, n: number, name: string, x: number, y: number) {
  const s = map.slots[n - 1] as MonsterSlot;
  s.species ??= name;
  s.live = {
    name,
    hp: species(name)?.hp ?? 1,
    x,
    y,
    facing: "S",
    anim: 0,
    fromX: x,
    fromY: y,
    queue: [],
    hitCountb: 0,
  };
  return s;
}

function scene(map = coast()) {
  const rng = rngByN();
  const { world, join, run } = setup([map], undefined, rng);
  const ann = player("Ann", map, 7, 5);
  ann.flicker = 0;
  join(ann);
  const room = world.rooms.get(map.name) as Room;
  const ctx = (): ItemCtx => ({ world, rng, now: 1_000_000 });
  return { map, world, room, ann, run, ctx };
}

/** Holds `dir` until one step starts (or long enough that none will), then lets go. */
function step(s: ReturnType<typeof scene>, p: Player, dir: "U" | "D" | "L" | "R") {
  const from = `${p.x},${p.y}`;
  setHeld(p, dir, false);
  for (let i = 0; i < 30 && `${p.x},${p.y}` === from; i++) {
    s.run(1);
  }
  setHeld(p, null, false);
  s.run(20);
}

describe("on foot (end to end)", () => {
  test("a player walks onto forced-walkable water and a forced-walkable tree", () => {
    const s = scene();
    step(s, s.ann, "R");
    expect([s.ann.x, s.ann.y]).toEqual([8, 5]);
    // The water beyond has no override: it still blocks.
    step(s, s.ann, "R");
    expect([s.ann.x, s.ann.y]).toEqual([8, 5]);
    // The tree at (6, 3), from (6, 4).
    s.ann.x = 6;
    s.ann.y = 4;
    step(s, s.ann, "U");
    expect([s.ann.x, s.ann.y]).toEqual([6, 3]);
  });

  test("a player is stopped by forced-blocked grass", () => {
    const s = scene();
    s.ann.x = 5;
    s.ann.y = 5;
    step(s, s.ann, "L");
    expect([s.ann.x, s.ann.y]).toEqual([5, 5]);
    // The same map with no overrides: the grass is open again and the water closed.
    const plain = scene(coast([]));
    plain.ann.x = 5;
    step(plain, plain.ann, "L");
    expect([plain.ann.x, plain.ann.y]).toEqual([4, 5]);
    plain.ann.x = 7;
    step(plain, plain.ann, "R");
    expect([plain.ann.x, plain.ann.y]).toEqual([7, 5]);
  });

  test("a monster respects both: it steps onto forced water and not onto forced-blocked grass", () => {
    const map = coast();
    const slime = live(map, 1, "Slime", 7, 5).live as NonNullable<MonsterSlot["live"]>;
    const ctx = { players: [] as Player[], rng: rngByN() };
    slime.queue = ["R"];
    nextStep(map, map.slots[0] as MonsterSlot, ctx);
    expect([slime.x, slime.y]).toEqual([8, 5]);
    // On to (9, 5): plain water, skipped; it goes down instead (onto (8, 6), water: skipped too),
    // so it stays.
    slime.anim = 0;
    slime.queue = ["R", "D"];
    nextStep(map, map.slots[0] as MonsterSlot, ctx);
    expect([slime.x, slime.y]).toEqual([8, 5]);
    const orc = live(map, 2, "Slime", 5, 5).live as NonNullable<MonsterSlot["live"]>;
    orc.queue = ["L", "D"]; // L onto the forced-blocked grass: skipped
    nextStep(map, map.slots[1] as MonsterSlot, ctx);
    expect([orc.x, orc.y]).toEqual([5, 6]);
  });

  test("spawning and placement refuse forced-blocked grass and take forced-walkable water", () => {
    const map = coast();
    expect(refusesTile(map, "Slime", 4, 5)).toBe(true);
    expect(refusesTile(map, "Slime", 8, 5)).toBe(false);
    expect(refusesTile(map, "Slime", 9, 5)).toBe(true);
    expect(refusesTile(map, "Slime", 5, 5)).toBe(false);
  });

  test("a boat still can't sail onto forced-walkable land, and forced-walkable water stays sea", () => {
    const s = scene();
    s.ann.x = 7;
    s.ann.y = 6;
    s.ann.facing = "E";
    s.ann.char.bag[0] = { item: "Boat Deed", qty: 1 };
    useIntent(s.ctx(), s.room, s.ann, 1);
    s.ann.itemPause = 0;
    actionIntent(s.ctx(), s.room, s.ann);
    expect([s.ann.vehicle, s.ann.x, s.ann.y]).toEqual(["Boat", 8, 6]);
    const w = walkWorld(s.room, s.ann);
    // The forced-walkable tree at (7, 4) and plain grass are land: a boat never goes there.
    expect(w.walkable(7, 4)).toBe(false);
    expect(w.walkable(7, 6)).toBe(false);
    // Water sails as before, the forced-walkable water included.
    expect(w.walkable(8, 5)).toBe(true);
    expect(w.walkable(9, 6)).toBe(true);
    step(s, s.ann, "U");
    expect([s.ann.x, s.ann.y]).toEqual([8, 5]);
    step(s, s.ann, "U");
    expect([s.ann.x, s.ann.y]).toEqual([8, 4]);
    step(s, s.ann, "L");
    expect([s.ann.x, s.ann.y]).toEqual([8, 4]);
  });

  test("an override outlasts a tile change, and the airship grid ignores overrides", () => {
    const map = coast();
    const { world } = setup([map]);
    // The tree at (7, 4) is cut down and grass painted over the forced-walkable water.
    setTile(world, map, 2, 7, 4, "G3");
    setTile(world, map, 1, 8, 5, "G1");
    setTile(world, map, 1, 4, 5, "W1");
    expect(map.walk[4 - 1]?.[7 - 1]).toBe(true);
    expect(map.walk[5 - 1]?.[8 - 1]).toBe(true);
    // Blocked grass with water painted on it is still blocked; water painted over it is too.
    expect(map.walk[5 - 1]?.[4 - 1]).toBe(false);
    setTile(world, map, 1, 4, 5, "G1");
    expect(map.walk[5 - 1]?.[4 - 1]).toBe(false);
    // Overrides are on-foot only: the airship grid is the tiles' alone. A forced-blocked cell
    // stays open to an airship, and an airship-blocking tile (D8) forced walkable stays shut.
    expect(map.walk[5 - 1]?.[4 - 1]).toBe(false);
    expect(map.walkAir[5 - 1]?.[4 - 1]).toBe(true);
    setTile(world, map, 2, 6, 3, "D8");
    expect(map.walk[3 - 1]?.[6 - 1]).toBe(true);
    expect(map.walkAir[3 - 1]?.[6 - 1]).toBe(false);
  });

  test("an edge crossing lands by the overrides on foot, and by the tiles aboard a boat", () => {
    const cross = (overrides: WalkOverride[], vehicle: "Boat" | null, toY: number) => {
      const west = coast([]);
      // East of the edge: water from column 1, grass from column 5.
      const east = testMap("x1001y992", [], (x) => (x < 5 ? "W1" : "G1"));
      east.walkOverrides = overrides;
      refreshWalk(east);
      const { world, join, deps } = setup([west, east]);
      const p = player("Ann", west, 17, toY);
      join(p);
      p.vehicle = vehicle;
      crossMapEdge(world, deps, {
        player: p,
        outcome: { kind: "edge", facing: "E", toX: 1, toY, dmx: 1, dmy: 0 },
      });
      return p.map.name;
    };
    // On foot: plain water refuses, forced-walkable water takes them.
    expect(cross([], null, 5)).toBe("x1000y992");
    expect(cross([{ x: 1, y: 5, walk: true }], null, 5)).toBe("x1001y992");
    // A boat still crosses onto water a block override covers: it keeps to the tiles.
    expect(cross([{ x: 1, y: 6, walk: false }], "Boat", 6)).toBe("x1001y992");
  });

  test("a blocking item still blocks a forced-walkable cell", () => {
    const s = scene();
    expect(blocksPlayer("Windmill", { level: 1, skills: [] })).toBe(true);
    s.map.ground.push({ id: "w", item: "Windmill", x: 8, y: 5, kind: "admin", expiresAt: null });
    step(s, s.ann, "R");
    expect([s.ann.x, s.ann.y]).toEqual([7, 5]);
  });

  test("a map loads its overrides in row order, so the World page compares them as saved", () => {
    const base = coast([]);
    const m = toWorldMap({
      id: base.id,
      name: base.name,
      title: "",
      layers: base.layers,
      walkOverrides: [
        { x: 9, y: 7, walk: false },
        { x: 2, y: 1, walk: true },
      ],
    });
    expect(editorView(m, 1000, 992).walkOverrides).toEqual([
      { x: 2, y: 1, walk: true },
      { x: 9, y: 7, walk: false },
    ]);
  });

  test("the map view carries the overrides to the client; a map with none names none", () => {
    expect(mapView(coast()).walkOverrides).toEqual([
      { x: 6, y: 3, walk: true },
      { x: 7, y: 4, walk: true },
      { x: 4, y: 5, walk: false },
      { x: 8, y: 5, walk: true },
    ]);
    expect("walkOverrides" in mapView(coast([]))).toBe(false);
  });

  test("the content contract's points use the overrides", () => {
    const m = coast();
    const peek = () => ({ layers: m.layers, ground: [], walkOverrides: m.walkOverrides });
    expect(pointProblem({ map: "x1000y992", x: 8, y: 5 }, peek)).toBeNull();
    expect(pointProblem({ map: "x1000y992", x: 4, y: 5 }, peek)).toContain("not a walkable tile");
    expect(
      pointProblem({ map: "x1000y992", x: 4, y: 5 }, () => ({ layers: m.layers, ground: [] })),
    ).toBeNull();
  });
});

describe("saved with the map", () => {
  let db: Db;
  beforeEach(() => {
    db = openDatabase();
    migrate(db);
  });

  test("a map without overrides reads none; saved ones read back in row order", () => {
    const before = findMapByCoords(db, 1000, 992);
    expect(before?.walkOverrides).toEqual([]);
    const rec = before as NonNullable<typeof before>;
    saveMap(db, { ...rec, walkOverrides: [...OVERRIDES] }, "2026-11-29T00:00:00.000Z");
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([
      { x: 6, y: 3, walk: true },
      { x: 7, y: 4, walk: true },
      { x: 4, y: 5, walk: false },
      { x: 8, y: 5, walk: true },
    ]);
    saveMapWalkOverrides(db, rec.id, [{ x: 1, y: 1, walk: false }], "2026-11-29T00:00:00.000Z");
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([{ x: 1, y: 1, walk: false }]);
    // A save that names none clears them.
    saveMap(db, rec, "2026-11-29T00:00:00.000Z");
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([]);
  });

  test("a damaged list loads what it can: off-map cells and repeats are dropped", () => {
    const rec = findMapByCoords(db, 1000, 992) as NonNullable<ReturnType<typeof findMapByCoords>>;
    db.query("UPDATE maps SET walk_overrides = ? WHERE id = ?").run(
      JSON.stringify([
        { x: 2, y: 2, walk: true },
        { x: 2, y: 2, walk: false },
        { x: 30, y: 2, walk: true },
        { x: 3, y: 2, walk: "yes" },
      ]),
      rec.id,
    );
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([{ x: 2, y: 2, walk: true }]);
    db.query("UPDATE maps SET walk_overrides = 'not json' WHERE id = ?").run(rec.id);
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([]);
  });
});

describe("the World page saves and loads overrides", () => {
  let db: Db;
  const sent: { to: string; msg: ServerMsg }[] = [];
  const NOW = "2026-11-29T00:00:00.000Z";
  beforeEach(() => {
    db = openDatabase();
    migrate(db);
    sent.length = 0;
  });
  const answer = (seq: number) => {
    const m = sent.find((o) => o.msg.t === "contentMaps" && o.msg.seq === seq)?.msg;
    if (m?.t !== "contentMaps") {
      throw new Error(`no answer ${seq}`);
    }
    return m as { view: ContentMapsView; result?: { ok: boolean; text: string } };
  };
  async function make(game: Game, name: string, admin = false) {
    await game.create({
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
    });
    const l = await game.login(name, "pw", "10.0.0.1");
    if (!l.ok) {
      throw new Error(l.text);
    }
    if (admin) {
      setRole(db, l.accountId, "administrator", NOW);
    }
    game.enter(l.characterId, false, "10.0.0.1");
    return l;
  }

  test("a save applies them live (walk grid and everyone's map), versions them, and a restore takes them back", async () => {
    const game = createGame({
      db,
      send: (to, msg) => sent.push({ to, msg }),
      isoNow: () => NOW,
      rng: NEVER_PUSH,
    });
    const al = await make(game, "Al", true);
    const bob = await make(game, "Bob");
    game.intent(bob.characterId, { t: "mapReady" });
    game.intent(al.characterId, { t: "controlPanelOpen" });
    game.intent(al.characterId, { t: "contentMaps", seq: 1, mx: 1000, my: 992 });
    const open = answer(1).view.map as NonNullable<ContentMapsView["map"]>;
    expect(open.map.walkOverrides).toBeUndefined();
    const live = game.world.players.get(bob.characterId)?.map as WorldMap;
    // Pick a walkable cell to block and a blocked one to open.
    let openCell: { x: number; y: number } | null = null;
    let shutCell: { x: number; y: number } | null = null;
    for (let y = 1; y <= 12 && !(openCell && shutCell); y++) {
      for (let x = 1; x <= 17; x++) {
        if (live.walk[y - 1]?.[x - 1] && !openCell) {
          openCell = { x, y };
        } else if (!live.walk[y - 1]?.[x - 1] && !shutCell) {
          shutCell = { x, y };
        }
      }
    }
    if (!openCell || !shutCell) {
      throw new Error("the start map needs a walkable and a blocked cell");
    }
    const overrides = [
      { ...openCell, walk: false },
      { ...shutCell, walk: true },
    ];
    sent.length = 0;
    game.intent(al.characterId, {
      t: "contentMapSave",
      seq: 2,
      map: { ...open.map, walkOverrides: overrides },
      expect: open.revision,
    });
    const saved = answer(2);
    expect(saved.result?.ok).toBe(true);
    const sorted = [...overrides].sort((a, b) => a.y - b.y || a.x - b.x);
    expect(saved.view.map?.map.walkOverrides).toEqual(sorted);
    expect(live.walk[openCell.y - 1]?.[openCell.x - 1]).toBe(false);
    expect(live.walk[shutCell.y - 1]?.[shutCell.x - 1]).toBe(true);
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual(sorted);
    // Bob, on the map, is sent it again with the overrides.
    const snap = sent.find((o) => o.to === bob.characterId && o.msg.t === "snapshot")?.msg;
    expect(snap?.t === "snapshot" ? snap.map.walkOverrides : null).toEqual(sorted);
    // A duplicate cell is refused, and nothing changes.
    game.intent(al.characterId, {
      t: "contentMapSave",
      seq: 3,
      map: {
        ...(saved.view.map?.map as typeof open.map),
        walkOverrides: [...sorted, { ...openCell, walk: true }],
      },
      expect: saved.view.map?.revision ?? null,
    });
    expect(answer(3).result).toEqual({ ok: false, text: expect.stringContaining("two") });
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual(sorted);
    // The version saved over had none: restoring it takes them away.
    game.intent(al.characterId, {
      t: "contentMapRestore",
      seq: 4,
      mx: 1000,
      my: 992,
      version: saved.view.map?.versions[0]?.id as string,
      expect: saved.view.map?.revision ?? null,
    });
    expect(answer(4).result?.ok).toBe(true);
    expect(answer(4).view.map?.map.walkOverrides).toBeUndefined();
    expect(live.walk[openCell.y - 1]?.[openCell.x - 1]).toBe(true);
    // ...and restoring the version with them brings them back.
    game.intent(al.characterId, {
      t: "contentMapRestore",
      seq: 5,
      mx: 1000,
      my: 992,
      version: answer(4).view.map?.versions[0]?.id as string,
      expect: answer(4).view.map?.revision ?? null,
    });
    expect(answer(5).view.map?.map.walkOverrides).toEqual(sorted);
  });
});

describe("a house built over overrides", () => {
  let db: Db;
  const NOW = "2026-11-05T00:00:00.000Z";
  const ROW_8R = Array.from({ length: 17 }, () => "8R").join(" ");
  beforeEach(() => {
    db = openDatabase();
    migrate(db);
    prepareScenarioMap(db);
    db.run("UPDATE maps SET layer1 = ?", [
      JSON.stringify(Array.from({ length: 12 }, () => ROW_8R)),
    ]);
  });

  /** Bob builds `deed` hovered at (10, 4) (footprint x 9-11, y 3-5) over `overrides`. */
  async function build(deed: string, overrides: WalkOverride[]) {
    const rec = findMapByCoords(db, 1000, 992) as NonNullable<ReturnType<typeof findMapByCoords>>;
    saveMapWalkOverrides(db, rec.id, overrides, NOW);
    const sent: { to: string; msg: ServerMsg }[] = [];
    const g = createGame({
      db,
      send: (to, msg) => sent.push({ to, msg }),
      isoNow: () => NOW,
      rng: rngByN(),
      minute: () => 0,
    });
    await g.create({
      t: "create",
      name: "Bob",
      password: "pw",
      sex: 1,
      head: 1,
      classCode: 1,
      str: 11,
      sta: 11,
      int: 11,
      wis: 11,
      dex: 11,
    });
    const l = await g.login("Bob", "pw");
    if (!l.ok) {
      throw new Error(l.text);
    }
    const id = l.characterId;
    g.enter(id, false);
    g.intent(id, { t: "mapReady" });
    const p = g.world.players.get(id) as Player;
    p.char.bag[2] = { item: deed, qty: 1 };
    const before = p.map.walk.map((r) => [...r]);
    g.intent(id, { t: "use", slot: 3 });
    g.intent(id, { t: "placeHouse", slot: 3, x: 10, y: 4 });
    expect(findMapByCoords(db, 1000, 992, 1)).not.toBeNull();
    return { p, id, sent, before, g };
  }

  test("clears the overrides in its footprint for good; the rest stay", async () => {
    // A Small House's door and exit are inside its footprint.
    const inside = [
      { x: 9, y: 3, walk: false },
      { x: 10, y: 5, walk: false },
      { x: 11, y: 4, walk: true },
    ];
    const outside = [{ x: 2, y: 9, walk: false }];
    const { p, id, sent, before, g } = await build("Small House Deed", [...inside, ...outside]);
    expect(before[5 - 1]?.[10 - 1]).toBe(false);
    expect(p.map.walkOverrides).toEqual(outside);
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual(outside);
    // The house's walls block and its exit tile opens, as their tiles say.
    const tiles = footWalkGrid(p.map.layers[0], p.map.layers[1]);
    for (const c of inside) {
      expect(p.map.walk[c.y - 1]?.[c.x - 1]).toBe(tiles[c.y - 1]?.[c.x - 1] as boolean);
    }
    // The snapshot sent with the house says so too.
    const snaps = sent.filter((o) => o.to === id && o.msg.t === "snapshot");
    const last = snaps[snaps.length - 1]?.msg;
    expect(last?.t === "snapshot" ? last.map.walkOverrides : null).toEqual(outside);
    // Demolishing the house does not bring the cleared overrides back.
    demolish(g.world, "xH11000yH1992", (n) => g.world.rooms.get(n)?.map ?? null);
    expect(p.map.walkOverrides).toEqual(outside);
    const bare = footWalkGrid(p.map.layers[0], p.map.layers[1]);
    for (const c of inside) {
      expect(p.map.walk[c.y - 1]?.[c.x - 1]).toBe(bare[c.y - 1]?.[c.x - 1] as boolean);
    }
  });

  test("a fixture outside the footprint (a Small Shop's Street Lamp) keeps the override under it", async () => {
    // The lamp stands at (9, 6), one row below the footprint; the corners are just inside it.
    const lamp = { x: 9, y: 6, walk: true };
    const { p } = await build("Small Shop Deed", [
      { x: 9, y: 3, walk: true },
      { x: 11, y: 5, walk: true },
      lamp,
    ]);
    expect(p.map.ground.some((g) => g.item === "Street Lamp" && g.x === 9 && g.y === 6)).toBe(true);
    expect(p.map.walkOverrides).toEqual([lamp]);
    expect(findMapByCoords(db, 1000, 992)?.walkOverrides).toEqual([lamp]);
  });
});
