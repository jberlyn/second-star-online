/**
 * Per-map walkability overrides: the server and the client's movement prediction build their walk
 * grid with the one shared rule (`mapWalkGrid`), so on a map with both kinds of override they agree
 * on every cell and on every step, with no correction.
 */
import { expect, test } from "bun:test";

import {
  applyDelta,
  applySnapshot,
  applyYou,
  clientTick,
  createModel,
  type Intent,
} from "../packages/client/src/model.ts";
import { scheduleStep } from "../packages/server/src/systems/movement/movement.ts";
import {
  mapView,
  playerView,
  refreshWalk,
  selfState,
  setTile,
} from "../packages/server/src/systems/world/world.ts";
import { player, setup, testMap } from "../packages/server/tests/helpers/sim.ts";
import type { Dir, ServerMsg, WalkOverride } from "../packages/shared/src/index.ts";

/**
 * Grass west of column 8, water from column 8 east, a tree at (6, 3). Forced walkable: the water at
 * (8, 6) and the tree. Forced blocked: the grass at (5, 6).
 */
const OVERRIDES: WalkOverride[] = [
  { x: 6, y: 3, walk: true },
  { x: 5, y: 6, walk: false },
  { x: 8, y: 6, walk: true },
];

function harness() {
  const map = testMap("x1000y992", [[6, 3]], (x) => (x >= 8 ? "W1" : "G1"));
  map.walkOverrides = OVERRIDES.map((o) => ({ ...o }));
  refreshWalk(map);
  const p = player("me", map, 7, 6);
  p.flicker = 0;
  const sim = setup([map]);
  sim.join(p);
  const m = createModel();
  applySnapshot(m, {
    map: mapView(map),
    you: playerView(p),
    self: selfState(p),
    players: [],
    monsters: [],
  });
  m.loading = false;
  const intent: Intent = { held: null, turn: false, pending: null };
  let seq = 0;
  /** Holds `dir` for `ticks` ticks, server and client each tick, every reply applied. */
  const hold = (dir: Dir | null, ticks: number) => {
    intent.held = dir;
    for (let t = 0; t < ticks; t++) {
      clientTick(m, intent, (step) => {
        seq += 1;
        scheduleStep(p, { t: "step", seq, ...step });
        return seq;
      });
      for (const { msg } of sim.run()) {
        apply(msg);
      }
    }
  };
  const replies: ServerMsg[] = [];
  const apply = (msg: ServerMsg) => {
    replies.push(msg);
    if (msg.t === "you") {
      applyYou(m, msg.self);
    } else if (msg.t === "delta") {
      applyDelta(m, msg.events);
    }
  };
  return { map, p, m, sim, hold, replies };
}

test("the client's walk grid is the server's on a map with both kinds of override", () => {
  const h = harness();
  expect(h.m.walk).toEqual(h.map.walk);
  expect(h.m.walk[6 - 1]?.[8 - 1]).toBe(true);
  expect(h.m.walk[6 - 1]?.[5 - 1]).toBe(false);
  expect(h.m.walk[3 - 1]?.[6 - 1]).toBe(true);
  // A tile change keeps them agreeing: the overrides outlast it on both sides.
  const ev = setTile(h.sim.world, h.map, 1, 8, 6, "G1");
  const blocked = setTile(h.sim.world, h.map, 1, 5, 6, "W1");
  applyDelta(
    h.m,
    [ev, blocked].filter((e) => e !== null),
  );
  expect(h.m.walk).toEqual(h.map.walk);
});

test("server and client agree step by step: onto forced water, stopped by forced grass", () => {
  const h = harness();
  // East onto the forced-walkable water, then on into plain water (blocked).
  h.hold("R", 40);
  h.hold(null, 20);
  expect([h.p.x, h.p.y]).toEqual([8, 6]);
  expect(h.m.self).toMatchObject({ x: h.p.x, y: h.p.y, n: h.p.n });
  // West to (6, 6), then into the forced-blocked grass at (5, 6).
  h.hold("L", 60);
  h.hold(null, 20);
  expect([h.p.x, h.p.y]).toEqual([6, 6]);
  expect(h.m.self).toMatchObject({ x: h.p.x, y: h.p.y, n: h.p.n });
  // North through the forced-walkable tree at (6, 3) to the top row (no map lies north). Without
  // the override the tree would stop them at (6, 4).
  h.hold("U", 60);
  h.hold(null, 20);
  expect([h.p.x, h.p.y]).toEqual([6, 1]);
  expect(h.m.self).toMatchObject({ x: h.p.x, y: h.p.y, n: h.p.n, stepFrames: 0 });
  expect(h.m.self?.predicted.size).toBe(0);
  // The server never had to refuse a predicted step.
  expect(h.p.moveRejected).toBeUndefined();
  expect(h.replies.some((r) => r.t === "you" && r.self.moveRejected !== undefined)).toBe(false);
});
