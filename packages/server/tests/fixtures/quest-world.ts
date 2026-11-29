/**
 * Lays the quest chain (`quest-chain.ts`) into a world database for a manual look in a browser:
 * the chain's operator rows, and Jim, Missie and Kanta standing on the start map with a Slime.
 * Run: `bun packages/server/tests/fixtures/quest-world.ts <db path>`, then start the server on it.
 */
import { classicData } from "@secondstaronline/data/classic";

import { upsertContentRow } from "../../src/persistence/content.ts";
import { openDatabase } from "../../src/persistence/database.ts";
import { findMapByCoords } from "../../src/persistence/maps.ts";
import { migrate } from "../../src/persistence/migrations.ts";
import { saveSlots } from "../../src/persistence/monsters.ts";
import { questChainRows } from "./quest-chain.ts";

const path = process.argv[2];
if (!path) {
  throw new Error("usage: quest-world.ts <db path>");
}
const db = openDatabase(path);
migrate(db);
const now = new Date().toISOString();
for (const r of questChainRows(classicData)) {
  upsertContentRow(db, {
    dataset: r.dataset as never,
    part: r.part,
    key: r.key,
    op: "set",
    data: r.data,
    baseHash: null,
    baseData: null,
    updatedBy: "quest-world",
    updatedAt: now,
  });
}
const map = findMapByCoords(db, 1000, 992);
if (!map) {
  throw new Error("no start map");
}
saveSlots(
  db,
  map.id,
  [
    { slot: 1, species: "Jim", live: { name: "Jim", hp: 50, x: 6, y: 5, facing: "S" } },
    { slot: 2, species: "Missie", live: { name: "Missie", hp: 50, x: 9, y: 5, facing: "S" } },
    { slot: 3, species: "Kanta", live: { name: "Kanta", hp: 50, x: 12, y: 5, facing: "S" } },
    { slot: 4, species: "Slime", live: { name: "Slime", hp: 1, x: 9, y: 9, facing: "S" } },
  ],
  now,
);
console.log(`quest world ready: ${path}`);
