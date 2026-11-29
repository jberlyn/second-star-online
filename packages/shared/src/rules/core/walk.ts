/**
 * Tile walkability on foot — the walkable whitelist (the tile data's
 * `blockedListX` list).
 *
 * Ported from `RenderMap`:
 * - The walkable list is the blocked-list field, a CR-separated list of the codes that may be
 *   walked on. 1.6 tested it with `contains`; here a code must be on the list exactly (case
 *   ignored), so tile codes may be longer than 2 characters without a long code's substrings
 *   counting (`2367` never walks because `23` does). With every walkable code 2 characters, as
 *   in 1.6 and Classic, the two tests agree on every 2-character code and on every longer one
 *   (`contains` never found a code of 3 or more characters, which would span a CR). They differ
 *   only on a 1-character code, which no Classic map or catalogue has.
 * - Layer 1, on foot (no vehicle): blocked unless the walkable list contains the tile.
 *   Water W1 N1 D2 I2 V2 only skips the red debug overlay; it still blocks.
 * - Layer 2, on foot (no boat or airship flag): the same test. The do-not-block list
 *   (M5 Q5 … Q7) only changes the overlay; both branches block alike.
 *
 * The `airshipBlock` grid is `airshipWalkGrid`; each vehicle's own is `vehicleWalkGrid`
 * (rules/vehicles/rows.ts, issue #44). Not yet ported (later
 * slices): the minute-dependent skull swap 9C-9F → Sk11-Sk24, and the monster and sea-creature
 * grids.
 */

import { MAP_HEIGHT, MAP_WIDTH } from "../../constants.ts";
import { onContent } from "../../content/store.ts";
import { lingoWord } from "./lingo.ts";
import { tileCodes, tileHas } from "./tiles.ts";

/**
 * The blocked-list field text (`WALK_WHITELIST`): one code per line, CR-terminated, as in the cast
 * member.
 */
export let WALK_WHITELIST: string;
onContent((c) => {
  WALK_WHITELIST = `${c.tiles.walkable.map((t) => t.code).join("\r")}\r`;
});

let lastList: string | undefined;
let lastCodes = new Set<string>();

/** The walkable list's codes, lower case (the last list's set is kept). */
function walkableCodes(whitelist: string): ReadonlySet<string> {
  if (whitelist !== lastList) {
    lastList = whitelist;
    lastCodes = new Set(
      whitelist
        .split("\r")
        .filter((c) => c !== "")
        .map((c) => c.toLowerCase()),
    );
  }
  return lastCodes;
}

/**
 * Whether the walkable list has the tile, exactly and ignoring case. A missing word (EMPTY) is
 * walkable, as Lingo's `contains` found EMPTY in every list.
 */
export function isWhitelisted(code: string, whitelist: string = WALK_WHITELIST): boolean {
  return code === "" || walkableCodes(whitelist).has(code.toLowerCase());
}

/** On foot, a tile blocks when its layer-1 or layer-2 code is not on the whitelist. */
export function footBlocked(
  layer1Code: string,
  layer2Code: string,
  whitelist: string = WALK_WHITELIST,
): boolean {
  return !isWhitelisted(layer1Code, whitelist) || !isWhitelisted(layer2Code, whitelist);
}

/**
 * Walk grid for a player on foot. `layer1` and `layer2` are the 12 map rows, each a line of
 * space-separated tile codes. Returns `grid[y-1][x-1] === true` when (x, y) is walkable.
 */
export function footWalkGrid(
  layer1: readonly string[],
  layer2: readonly string[],
  whitelist: string = WALK_WHITELIST,
): boolean[][] {
  const grid: boolean[][] = [];
  for (let y = 1; y <= MAP_HEIGHT; y++) {
    const row: boolean[] = [];
    const line1 = layer1[y - 1] ?? "";
    const line2 = layer2[y - 1] ?? "";
    for (let x = 1; x <= MAP_WIDTH; x++) {
      row.push(!footBlocked(lingoWord(line1, x), lingoWord(line2, x), whitelist));
    }
    grid.push(row);
  }
  return grid;
}

/** Off-screen is not "walkable" here: edge crossing is handled by the edge-wrap rule. */
export function isWalkable(grid: readonly (readonly boolean[])[], x: number, y: number): boolean {
  return grid[y - 1]?.[x - 1] === true;
}

/**
 * Layer-2 codes that block an Airship (the airship flag set): D8 I8 E8 J8 K8 L8, matched
 * ignoring case.
 */
export let AIRSHIP_BLOCK: readonly string[];
onContent(() => {
  AIRSHIP_BLOCK = tileCodes("airshipBlock");
});

/**
 * The `airshipBlock` grid: blocked only where the map data row, layer 2, holds one of
 * `AIRSHIP_BLOCK`. Water, walls and trees do not stop it. Classic's Airship crosses exactly this
 * grid, and a cannon shot stops where it is blocked. Same shape as `footWalkGrid`.
 */
export function airshipWalkGrid(layer2: readonly string[]): boolean[][] {
  const grid: boolean[][] = [];
  for (let y = 1; y <= MAP_HEIGHT; y++) {
    const row: boolean[] = [];
    const line = layer2[y - 1] ?? "";
    for (let x = 1; x <= MAP_WIDTH; x++) {
      const code = lingoWord(line, x);
      row.push(!tileHas(code, "airshipBlock"));
    }
    grid.push(row);
  }
  return grid;
}

/**
 * A per-map walkability override: the cell (x, y) is walkable on foot (`walk: true`) or blocked
 * (`walk: false`) whatever its tile codes say. A cell with no override follows the tile rules. A
 * map stores only its overridden cells. Overrides apply to movement on foot (players and monsters,
 * and the points a player is put on); vehicles and what flies (spells, arrows, cannon shot) keep
 * their tile rules.
 */
export interface WalkOverride {
  x: number;
  y: number;
  walk: boolean;
}

/** What a walkability brush does to a cell: force it blocked, force it walkable, or clear it. */
export type WalkBrush = "block" | "walk" | "clear";

/**
 * `grid` with `overrides` applied: a new grid, `grid` unchanged. An override off the map is
 * ignored (a saved list never holds one: `walkOverridesError`).
 */
export function applyWalkOverrides(
  grid: readonly (readonly boolean[])[],
  overrides: readonly WalkOverride[] | undefined,
): boolean[][] {
  const out = grid.map((row) => [...row]);
  for (const o of overrides ?? []) {
    const row = Number.isInteger(o.y) ? out[o.y - 1] : undefined;
    if (row && Number.isInteger(o.x) && o.x >= 1 && o.x <= MAP_WIDTH) {
      row[o.x - 1] = o.walk;
    }
  }
  return out;
}

/**
 * The grid a walker actually walks on: the on-foot tile rules (`footWalkGrid`) with the map's
 * overrides on top. The server and the client's movement prediction both build their walk grid
 * with this, so they never disagree. Placed items that block (doors, platforms) are checked on top
 * of it, as before.
 */
export function mapWalkGrid(
  layer1: readonly string[],
  layer2: readonly string[],
  overrides?: readonly WalkOverride[],
  whitelist: string = WALK_WHITELIST,
): boolean[][] {
  const grid = footWalkGrid(layer1, layer2, whitelist);
  return overrides && overrides.length > 0 ? applyWalkOverrides(grid, overrides) : grid;
}

/** The most overrides a map holds: one per cell. */
export const WALK_OVERRIDES_MAX = MAP_WIDTH * MAP_HEIGHT;

/**
 * Why an override list cannot be saved, or null: every cell must be on the map (1-17 across, 1-12
 * down, whole numbers) and named once.
 */
export function walkOverridesError(list: readonly WalkOverride[]): string | null {
  if (list.length > WALK_OVERRIDES_MAX) {
    return `At most ${WALK_OVERRIDES_MAX} walkability overrides.`;
  }
  const seen = new Set<number>();
  for (const o of list) {
    if (!onMap(o.x, o.y)) {
      return `A walkability override at (${o.x}, ${o.y}) is not on the map.`;
    }
    if (typeof o.walk !== "boolean") {
      return `The walkability override at (${o.x}, ${o.y}) is neither walk nor block.`;
    }
    const key = o.y * 100 + o.x;
    if (seen.has(key)) {
      return `(${o.x}, ${o.y}) has two walkability overrides.`;
    }
    seen.add(key);
  }
  return null;
}

/** The override list in its saved order (row by row, left to right), copied. */
export function sortWalkOverrides(list: readonly WalkOverride[]): WalkOverride[] {
  return list.map((o) => ({ x: o.x, y: o.y, walk: o.walk })).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Whether (x, y) is a whole-numbered cell of the 17 × 12 map. */
export function onMap(x: number, y: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 1 &&
    x <= MAP_WIDTH &&
    y >= 1 &&
    y <= MAP_HEIGHT
  );
}

/** The override at (x, y), or undefined. */
export function walkOverrideAt(
  list: readonly WalkOverride[] | undefined,
  x: number,
  y: number,
): WalkOverride | undefined {
  return list?.find((o) => o.x === x && o.y === y);
}

/**
 * `list` with one cell brushed: `block` and `walk` set its override, `clear` takes it away (back to
 * the tile rule). Returns a new sorted list; a cell off the map changes nothing.
 */
export function withWalkOverride(
  list: readonly WalkOverride[] | undefined,
  x: number,
  y: number,
  brush: WalkBrush,
): WalkOverride[] {
  if (!onMap(x, y)) {
    return sortWalkOverrides(list ?? []);
  }
  const rest = (list ?? []).filter((o) => !(o.x === x && o.y === y));
  return sortWalkOverrides(brush === "clear" ? rest : [...rest, { x, y, walk: brush === "walk" }]);
}

/**
 * `list` without the overrides on `cells` (a house or guild hall's footprint, whose walls and doors
 * then behave as their tiles say).
 */
export function withoutWalkOverrides(
  list: readonly WalkOverride[],
  cells: readonly { x: number; y: number }[],
): WalkOverride[] {
  const drop = new Set(cells.map((c) => c.y * 100 + c.x));
  return list.filter((o) => !drop.has(o.y * 100 + o.x)).map((o) => ({ ...o }));
}
