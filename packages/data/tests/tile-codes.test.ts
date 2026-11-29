/**
 * Tile codes may be 1 to 8 characters (letters, digits and punctuation other than `,` and `*`)
 * wherever content names a tile: the walkable list, art rows, gathering rows, quest objectives and
 * seeded map rows.
 */
import { describe, expect, test } from "bun:test";

import { artTileSchema } from "../schema/art.ts";
import { harvestNodeSchema } from "../schema/gather.ts";
import { seedMapDataSchema } from "../schema/seed-map.ts";
import { TILE_CODE_MAX, tileCodeSchema, tilesDataSchema } from "../schema/tiles.ts";
import { classicData } from "../src/classic.ts";

const HASH = "a".repeat(64);

describe("tile codes", () => {
  test("1 to 8 characters, Classic's punctuation included; no space, comma, star or 9th", () => {
    for (const ok of ["7", "G1", "-A", ")X", "(J", "272", "2367", "CHURCH", "ABCD1234"]) {
      expect(tileCodeSchema.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ["", "A B", "A,B", "*SL", "123456789", "é1"]) {
      expect(tileCodeSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(TILE_CODE_MAX).toBe(8);
  });

  test("every Classic tile code is one", () => {
    for (const t of classicData.tiles.catalogue) {
      expect(tileCodeSchema.safeParse(t.code).success, t.code).toBe(true);
    }
  });

  test("the walkable list and the catalogue take long codes", () => {
    const d = structuredClone(classicData.tiles);
    d.catalogue.push({ code: "2367", name: "Marble floor" }, { code: "1517" });
    d.walkable.push({ code: "2367" });
    expect(tilesDataSchema.safeParse(d).success).toBe(true);
    d.walkable.push({ code: "123456789" });
    expect(tilesDataSchema.safeParse(d).success).toBe(false);
  });

  test("an art row takes a long code", () => {
    expect(artTileSchema.safeParse({ code: "2367", file: HASH }).success).toBe(true);
    expect(artTileSchema.safeParse({ code: "123456789", file: HASH }).success).toBe(false);
  });

  test("a gathering node takes long codes", () => {
    const node = classicData.gather.harvest[0];
    const long = { ...node, tile: "2367", becomes: "1517", under: ["272"] };
    expect(harvestNodeSchema.safeParse(long).success).toBe(true);
    expect(harvestNodeSchema.safeParse({ ...long, tile: "A B" }).success).toBe(false);
  });

  test("a seeded map's rows take long codes", () => {
    const row = Array.from({ length: 17 }, (_, i) => (i % 2 === 0 ? "2367" : "15")).join(" ");
    const layer = Array.from({ length: 12 }, () => row);
    const map = { title: "Long codes", layers: [layer, layer, layer, layer] };
    expect(seedMapDataSchema.safeParse(map).success).toBe(true);
    const short = { ...map, layers: [[...layer.slice(0, 11), "2367 15"], layer, layer, layer] };
    expect(seedMapDataSchema.safeParse(short).success).toBe(false);
  });
});
