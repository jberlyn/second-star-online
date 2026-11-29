import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { classicData } from "@secondstaronline/data/classic";

import { tileHas } from "../../src/rules/core/tiles.ts";
import {
  airshipWalkGrid,
  footBlocked,
  footWalkGrid,
  isWhitelisted,
} from "../../src/rules/core/walk.ts";
import { type VehicleRow, vehicleRow, vehicleWalkGrid } from "../../src/rules/vehicles/rows.ts";

const layer = z.array(z.string().refine((row) => row.trim().split(/\s+/).length === 17)).length(12);
const grid = z.array(z.string().regex(/^[.#]{17}$/)).length(12);
const fixture = z
  .array(
    z.strictObject({
      id: z.string().regex(/^case-\d{2}$/),
      layers: z.strictObject({ "1": layer, "2": layer }),
      walk: z.strictObject({ playerOnFoot: grid, playerAirship: grid }),
    }),
  )
  .length(27)
  .refine((cases) => new Set(cases.map((item) => item.id)).size === cases.length);
const maps = fixture.parse(
  JSON.parse(readFileSync(join(import.meta.dir, "../fixtures/walk-grids.json"), "utf8")),
);

test("walk fixture rejects malformed grids and duplicate cases", () => {
  const malformed = structuredClone(maps);
  malformed[0]!.walk.playerOnFoot[0] = ".";
  expect(fixture.safeParse(malformed).success).toBe(false);
  const duplicate = structuredClone(maps);
  duplicate[1]!.id = duplicate[0]!.id;
  expect(fixture.safeParse(duplicate).success).toBe(false);
});

describe("on-foot walkable whitelist", () => {
  test("G1 grass is walkable, W1 water is not", () => {
    expect(footBlocked("G1", "G3")).toBe(false);
    expect(footBlocked("W1", "G3")).toBe(true);
  });

  test("a layer-2 code off the whitelist blocks, even on the original's do-not-block list", () => {
    expect(isWhitelisted("S3")).toBe(false); // tree
    expect(footBlocked("G1", "S3")).toBe(true);
    for (const overlayOnly of ["M5", "Q5", "R5", "G6", "Q7"]) {
      expect(footBlocked("G1", overlayOnly)).toBe(!isWhitelisted(overlayOnly));
    }
  });

  test("`contains` is case-insensitive and a missing word (EMPTY) is walkable", () => {
    expect(isWhitelisted("g1")).toBe(true);
    expect(isWhitelisted("")).toBe(true);
    expect(isWhitelisted("Sk11")).toBe(false); // swapped skull names never match
  });

  test("codes match exactly: a long code never walks because a 2-character one does", () => {
    const list = "23\r67\r2367\rG1\r";
    expect(isWhitelisted("2367", list)).toBe(true);
    expect(isWhitelisted("23", list)).toBe(true);
    // Substrings and superstrings of listed codes are not on the list.
    expect(isWhitelisted("236", list)).toBe(false);
    expect(isWhitelisted("367", list)).toBe(false);
    expect(isWhitelisted("2", list)).toBe(false);
    expect(isWhitelisted("G1X", list)).toBe(false);
    // Across a line break of the list is no code either.
    expect(isWhitelisted("3\r6", list)).toBe(false);
    expect(isWhitelisted("", list)).toBe(true);
    const longOnly = "1517\r";
    expect(isWhitelisted("15", longOnly)).toBe(false);
    expect(isWhitelisted("17", longOnly)).toBe(false);
    expect(isWhitelisted("1517", longOnly)).toBe(true);
  });

  test("a map of 3- and 4-character codes walks by its walkable list", () => {
    const row = (codes: string[]) => codes.join(" ");
    const l1 = Array.from({ length: 12 }, () =>
      row(Array.from({ length: 17 }, (_, i) => (i === 0 ? "272" : "2367"))),
    );
    const l2 = Array.from({ length: 12 }, () =>
      row(Array.from({ length: 17 }, (_, i) => (i === 16 ? "1517" : "15"))),
    );
    const grid = footWalkGrid(l1, l2, "2367\r15\r");
    expect(grid[0]?.[0]).toBe(false); // 272 is not listed
    expect(grid[0]?.[1]).toBe(true); // 2367 over 15
    expect(grid[0]?.[16]).toBe(false); // 1517 is not 15
  });

  test("Classic's walkable codes are all 2 characters, so exact matching is 1.6's `contains`", () => {
    const list = `${classicData.tiles.walkable.map((t) => t.code).join("\r")}\r`;
    const contains = (code: string) => list.toLowerCase().includes(code.toLowerCase());
    for (const t of classicData.tiles.catalogue) {
      expect(isWhitelisted(t.code), t.code).toBe(contains(t.code));
      expect(isWhitelisted(t.code.toLowerCase()), t.code).toBe(contains(t.code));
    }
  });

  test(`reproduces the recorded foot grids for all ${maps.length} original maps`, () => {
    expect(maps.length).toBe(27);
    for (const map of maps) {
      const grid = footWalkGrid(map.layers["1"], map.layers["2"]);
      const drawn = grid.map((row) => row.map((ok) => (ok ? "." : "#")).join(""));
      expect({ id: map.id, grid: drawn }).toEqual({ id: map.id, grid: map.walk.playerOnFoot });
    }
  });
});

describe("Airship walk grid", () => {
  test(`airshipWalkGrid reproduces the recorded airship grids for all ${maps.length} original maps`, () => {
    for (const map of maps) {
      const grid = airshipWalkGrid(map.layers["2"]);
      const drawn = grid.map((row) => row.map((ok) => (ok ? "." : "#")).join(""));
      expect({ id: map.id, grid: drawn }).toEqual({ id: map.id, grid: map.walk.playerAirship });
    }
  });

  test("only layer-2 D8 I8 E8 J8 K8 L8 block, case ignored", () => {
    const row = `${["d8", "G1", "J8", "W1"].join(" ")} ${Array(13).fill("G1").join(" ")}`;
    const grid = airshipWalkGrid([row]);
    expect(grid[0]?.slice(0, 4)).toEqual([false, true, false, true]);
  });
});

describe("Classic's vehicle rows cross what the engine's kinds did (issue #44)", () => {
  const draw = (g: boolean[][]) => g.map((row) => row.map((ok) => (ok ? "." : "#")).join(""));
  test(`the Airship row's grid is the recorded airship grid on all ${maps.length} original maps`, () => {
    const airship = vehicleRow("Airship") as VehicleRow;
    for (const map of maps) {
      expect({
        id: map.id,
        grid: draw(vehicleWalkGrid(airship, map.layers["1"], map.layers["2"])),
      }).toEqual({
        id: map.id,
        grid: map.walk.playerAirship,
      });
    }
  });
  test("the Boat and Battleship rows cross layer-1 sea only, whatever layer 2 holds", () => {
    for (const name of ["Boat", "Battleship"]) {
      const row = vehicleRow(name) as VehicleRow;
      for (const map of maps) {
        const was = map.layers["1"].map((line) =>
          line
            .trim()
            .split(/\s+/)
            .map((c) => (tileHas(c, "sea") ? "." : "#"))
            .join(""),
        );
        expect({
          id: map.id,
          grid: draw(vehicleWalkGrid(row, map.layers["1"], map.layers["2"])),
        }).toEqual({
          id: map.id,
          grid: was,
        });
      }
    }
  });
});
