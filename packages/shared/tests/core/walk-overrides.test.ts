import { describe, expect, test } from "bun:test";

import { MAP_HEIGHT, MAP_WIDTH } from "../../src/constants.ts";
import { editorMapSchema } from "../../src/protocol/admin.ts";
import { blankMap, editorMapError } from "../../src/rules/admin/worldedit.ts";
import { TILE_DEFAULTS } from "../../src/rules/core/tiles.ts";
import {
  applyWalkOverrides,
  footWalkGrid,
  isWalkable,
  mapWalkGrid,
  WALK_OVERRIDES_MAX,
  type WalkOverride,
  walkOverridesError,
  withoutWalkOverrides,
  withWalkOverride,
} from "../../src/rules/core/walk.ts";
import { withTile } from "../../src/rules/crafting/gather.ts";

/** A grass map with water at (3, 2) on layer 1 and a tree at (5, 4) on layer 2. */
function layers(): [string[], string[]] {
  const l1 = Array.from({ length: MAP_HEIGHT }, () =>
    Array<string>(MAP_WIDTH).fill(TILE_DEFAULTS.ground).join(" "),
  );
  const l2 = Array.from({ length: MAP_HEIGHT }, () =>
    Array<string>(MAP_WIDTH).fill(TILE_DEFAULTS.empty).join(" "),
  );
  return [withTile(l1, 3, 2, "W1") as string[], withTile(l2, 5, 4, "S3") as string[]];
}

describe("per-map walkability overrides", () => {
  test("with no overrides the grid is the tile rules' grid", () => {
    const [l1, l2] = layers();
    expect(mapWalkGrid(l1, l2)).toEqual(footWalkGrid(l1, l2));
    expect(mapWalkGrid(l1, l2, [])).toEqual(footWalkGrid(l1, l2));
  });

  test("a walk override opens water and a wall; a block override closes grass", () => {
    const [l1, l2] = layers();
    const tiles = footWalkGrid(l1, l2);
    expect(isWalkable(tiles, 3, 2)).toBe(false);
    expect(isWalkable(tiles, 5, 4)).toBe(false);
    expect(isWalkable(tiles, 8, 8)).toBe(true);
    const grid = mapWalkGrid(l1, l2, [
      { x: 3, y: 2, walk: true },
      { x: 5, y: 4, walk: true },
      { x: 8, y: 8, walk: false },
    ]);
    expect(isWalkable(grid, 3, 2)).toBe(true);
    expect(isWalkable(grid, 5, 4)).toBe(true);
    expect(isWalkable(grid, 8, 8)).toBe(false);
    // Every other cell still follows its tiles.
    let differ = 0;
    for (let y = 1; y <= MAP_HEIGHT; y++) {
      for (let x = 1; x <= MAP_WIDTH; x++) {
        differ += isWalkable(grid, x, y) === isWalkable(tiles, x, y) ? 0 : 1;
      }
    }
    expect(differ).toBe(3);
  });

  test("an override beats the tiles after they change (gathering, a tile edit)", () => {
    const [l1, l2] = layers();
    const overrides: WalkOverride[] = [
      { x: 5, y: 4, walk: false },
      { x: 3, y: 2, walk: true },
    ];
    // The tree is cut down (layer 2 emptied) and grass painted over the water.
    const cut = withTile(l2, 5, 4, TILE_DEFAULTS.empty) as string[];
    const paved = withTile(l1, 3, 2, TILE_DEFAULTS.ground) as string[];
    const after = mapWalkGrid(paved, cut, overrides);
    expect(isWalkable(after, 5, 4)).toBe(false);
    expect(isWalkable(after, 3, 2)).toBe(true);
    // Water painted onto a forced-walkable grass cell keeps it walkable.
    const flooded = withTile(paved, 3, 2, "W1") as string[];
    expect(isWalkable(mapWalkGrid(flooded, cut, overrides), 3, 2)).toBe(true);
  });

  test("a changed walkable list (a publish) keeps the overrides on top", () => {
    const [l1, l2] = layers();
    const overrides: WalkOverride[] = [
      { x: 8, y: 8, walk: false },
      { x: 3, y: 2, walk: true },
    ];
    // A world whose walkable list holds nothing: every tile blocks, but the overrides stand.
    const grid = mapWalkGrid(l1, l2, overrides, "NOTHING\r");
    expect(isWalkable(grid, 3, 2)).toBe(true);
    expect(isWalkable(grid, 8, 8)).toBe(false);
    expect(isWalkable(grid, 9, 9)).toBe(false);
  });

  test("a cell that isn't a whole number is never applied", () => {
    const [l1, l2] = layers();
    const grid = applyWalkOverrides(footWalkGrid(l1, l2), [{ x: 1.5, y: 1, walk: false }]);
    expect(grid).toEqual(footWalkGrid(l1, l2));
    expect(Object.keys(grid[0] as boolean[])).toHaveLength(17);
  });

  test("the grid a caller passes in is not changed", () => {
    const [l1, l2] = layers();
    const before = footWalkGrid(l1, l2);
    const copy = structuredClone(before);
    mapWalkGrid(l1, l2, [{ x: 1, y: 1, walk: false }]);
    expect(before).toEqual(copy);
  });
});

describe("override validation", () => {
  test("cells off the 17 × 12 map are refused", () => {
    for (const [x, y] of [
      [0, 1],
      [18, 1],
      [1, 0],
      [1, 13],
      [1.5, 2],
    ] as const) {
      expect(walkOverridesError([{ x, y, walk: true }])).toContain("not on the map");
    }
    expect(walkOverridesError([{ x: 17, y: 12, walk: false }])).toBeNull();
    expect(walkOverridesError([{ x: 1, y: 1, walk: true }])).toBeNull();
  });

  test("a cell named twice is refused, whatever the two say", () => {
    expect(
      walkOverridesError([
        { x: 4, y: 4, walk: true },
        { x: 4, y: 4, walk: false },
      ]),
    ).toContain("two walkability overrides");
  });

  test("the editor's save check and the message schema refuse bad lists", () => {
    const m = blankMap(0, 0);
    expect(editorMapError({ ...m, walkOverrides: [{ x: 2, y: 3, walk: true }] }, () => true)).toBe(
      null,
    );
    expect(
      editorMapError(
        {
          ...m,
          walkOverrides: [
            { x: 2, y: 3, walk: true },
            { x: 2, y: 3, walk: true },
          ],
        },
        () => true,
      ),
    ).toContain("two walkability overrides");
    expect(
      editorMapSchema.safeParse({ ...m, walkOverrides: [{ x: 18, y: 3, walk: true }] }).success,
    ).toBe(false);
    expect(editorMapSchema.safeParse({ ...m, walkOverrides: [{ x: 2, y: 3 }] }).success).toBe(
      false,
    );
    expect(editorMapSchema.safeParse(m).success).toBe(true);
    const full: WalkOverride[] = [];
    for (let y = 1; y <= MAP_HEIGHT; y++) {
      for (let x = 1; x <= MAP_WIDTH; x++) {
        full.push({ x, y, walk: true });
      }
    }
    expect(full.length).toBe(WALK_OVERRIDES_MAX);
    expect(walkOverridesError(full)).toBeNull();
    expect(editorMapSchema.safeParse({ ...m, walkOverrides: full }).success).toBe(true);
  });
});

describe("override brushes", () => {
  test("block, walk and clear set and take away one cell, kept in row order", () => {
    let list = withWalkOverride(undefined, 5, 2, "block");
    list = withWalkOverride(list, 1, 2, "walk");
    list = withWalkOverride(list, 9, 1, "walk");
    expect(list).toEqual([
      { x: 9, y: 1, walk: true },
      { x: 1, y: 2, walk: true },
      { x: 5, y: 2, walk: false },
    ]);
    list = withWalkOverride(list, 5, 2, "walk");
    expect(list.filter((o) => o.x === 5 && o.y === 2)).toEqual([{ x: 5, y: 2, walk: true }]);
    list = withWalkOverride(list, 9, 1, "clear");
    expect(list).toEqual([
      { x: 1, y: 2, walk: true },
      { x: 5, y: 2, walk: true },
    ]);
    expect(withWalkOverride(list, 18, 1, "block")).toEqual(list);
    // Only whole-numbered cells: a fraction or NaN changes nothing.
    expect(withWalkOverride(list, 1.5, 2, "block")).toEqual(list);
    expect(withWalkOverride(list, Number.NaN, 2, "block")).toEqual(list);
  });

  test("a footprint's cells lose their overrides; the rest stay", () => {
    const list: WalkOverride[] = [
      { x: 2, y: 2, walk: true },
      { x: 3, y: 2, walk: false },
      { x: 7, y: 7, walk: false },
    ];
    expect(
      withoutWalkOverrides(list, [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 4, y: 2 },
      ]),
    ).toEqual([{ x: 7, y: 7, walk: false }]);
  });
});
