/**
 * The content store's rows. A dataset's top-level field is either a keyed list (each entry is a
 * row, keyed by one field: an item by its name) or one row of its own (a "section": a text table,
 * a rule list). Packs supply rows; the operator layer changes, adds or removes them (removals are
 * markers); the merged store is the packs in install order with the operator rows on top. Pack
 * rows are never edited in place. Pure.
 */
import { createHash } from "node:crypto";

import {
  DATASET_SCHEMAS,
  EMPTY_ART,
  EMPTY_AUTHORED_QUESTS,
  EMPTY_EVENTS,
  OPTIONAL_DATASETS,
  partJsonSchema,
} from "@secondstaronline/data/schema";
import { type ContentData, DATASET_IDS, type DatasetId } from "@secondstaronline/shared";

/**
 * The keyed lists, by dataset and field, with the field that keys each entry. Keys compare
 * ignoring case (as 1.6 compared names). Every other top-level field is a section.
 */
export const KEYED_LISTS: Partial<Record<DatasetId, Record<string, string>>> = {
  items: { items: "name", definitions: "name" },
  monsters: { monsters: "name", definitions: "name" },
  spells: { spells: "name" },
  classes: { classes: "code", skills: "skill", startClasses: "code" },
  help: { topics: "file" },
  npcFiles: { files: "name" },
  houses: { deeds: "deed", vehicles: "name", types: "house" },
  social: { factions: "key" },
  art: {
    items: "name",
    paperdoll: "name",
    bodies: "name",
    fx: "name",
    tiles: "code",
    sounds: "name",
    screens: "name",
  },
  balance: { spellEffects: "effect" },
  events: { counters: "name", offerings: "name", perks: "name" },
  authoredQuests: { quests: "id" },
  craft: { recipeStations: "name", recipes: "name", masterworks: "item" },
};

/**
 * A dataset's top-level fields as its schema lists them, each with whether a world may leave it
 * out (an optional section: a casino game, the Assassin's Game). A pack that leaves one out still
 * offers it, so an operator can add it, and an operator can remove one a pack has.
 */
export function datasetParts(dataset: DatasetId): { part: string; optional: boolean }[] {
  const schema = DATASET_SCHEMAS[dataset] as unknown as {
    shape?: Record<string, { safeParse(v: unknown): { success: boolean } }>;
  };
  return Object.entries(schema.shape ?? {}).map(([part, field]) => ({
    part,
    optional: field.safeParse(undefined).success,
  }));
}

/** Whether a dataset has a top-level field `part`, and whether it is optional. */
export function partOf(dataset: DatasetId, part: string): { optional: boolean } | null {
  return datasetParts(dataset).find((p) => p.part === part) ?? null;
}

const rowSchemas = new Map<string, unknown>();

/**
 * One row's shape as JSON Schema (an entry of a keyed list, or the whole section), for the
 * Control Panel's forms: they draw a row's fields from it instead of showing its JSON. Null for a
 * part the dataset does not have.
 */
export function rowSchema(dataset: DatasetId, part: string): unknown {
  const id = `${dataset}/${part}`;
  if (rowSchemas.has(id)) {
    return rowSchemas.get(id);
  }
  const json = partJsonSchema(dataset, part);
  if (!json) {
    return null;
  }
  // A keyed list's row is one of its entries.
  const out =
    keyField(dataset, part) !== null && json.type === "array" ? (json.items ?? null) : json;
  rowSchemas.set(id, out);
  return out;
}

/** Datasets operators cannot change: the collision rects are built from the art. */
export const READ_ONLY_DATASETS: readonly DatasetId[] = ["rects"];

/** Where a row lives: a section (`key` null) or one entry of a keyed list. */
export interface RowRef {
  dataset: DatasetId;
  part: string;
  key: string | null;
}

/** A row and its value. */
export interface Row extends RowRef {
  value: unknown;
}

/** The field that keys `part`'s entries, or null when `part` is a section. */
export function keyField(dataset: DatasetId, part: string): string | null {
  return KEYED_LISTS[dataset]?.[part] ?? null;
}

/** A row's id for messages and logs: `items/items/Ale`, `casino/blackjack`. */
export function rowLabel(r: RowRef): string {
  return r.key === null ? `${r.dataset}/${r.part}` : `${r.dataset}/${r.part}/${r.key}`;
}

/**
 * A row as an operator reads it in a message: the entry's own name ("Assasin"), or, for a part
 * that is one row, the part in words ("Chat", "Starting vitals"). `rowLabel` is the path, for logs.
 */
export function rowName(r: RowRef): string {
  if (r.key !== null) {
    return r.key;
  }
  const words = r.part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Whether two refs name the same row (keys ignore case). */
export function sameRow(a: RowRef, b: RowRef): boolean {
  return (
    a.dataset === b.dataset &&
    a.part === b.part &&
    (a.key === null
      ? b.key === null
      : b.key !== null && a.key.toLowerCase() === b.key.toLowerCase())
  );
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) {
    return `[${v.map(canonical).join(",")}]`;
  }
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/**
 * A row's hash: the first 16 hex characters of the SHA-256 of its JSON with keys sorted (the
 * content baseline's fingerprint), so the same row hashes the same in every pack version.
 */
export function rowHash(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex").slice(0, 16);
}

/** Every row of a set of datasets, in order. */
export function rowsOf(data: Partial<ContentData>): Row[] {
  const out: Row[] = [];
  for (const dataset of DATASET_IDS) {
    const d = data[dataset] as Record<string, unknown> | undefined;
    if (!d) {
      continue;
    }
    for (const [part, value] of Object.entries(d)) {
      const field = keyField(dataset, part);
      if (field && Array.isArray(value)) {
        for (const entry of value) {
          out.push({
            dataset,
            part,
            key: String((entry as Record<string, unknown>)[field]),
            value: entry,
          });
        }
      } else {
        out.push({ dataset, part, key: null, value });
      }
    }
  }
  return out;
}

/** The value of one row in a set of datasets, or undefined when it has none. */
export function rowValue(data: Partial<ContentData>, ref: RowRef): unknown {
  const d = data[ref.dataset] as Record<string, unknown> | undefined;
  const part = d?.[ref.part];
  if (ref.key === null) {
    return part;
  }
  const field = keyField(ref.dataset, ref.part);
  if (!field || !Array.isArray(part)) {
    return undefined;
  }
  const k = ref.key.toLowerCase();
  return part.find((e) => String((e as Record<string, unknown>)[field]).toLowerCase() === k);
}

/** One change a layer makes to a row. */
export interface LayerRow extends RowRef {
  op: "set" | "remove";
  /** The row's JSON for `set`. */
  data: unknown;
}

/**
 * Applies changes to a set of datasets, returning new datasets (touched fields are copied, the
 * rest shared). A `set` of a keyed entry replaces it where it stands, or appends it when new;
 * a `remove` drops it; a `set` of a section replaces the field, and a `remove` of an optional
 * section leaves it out.
 */
export function applyRows<T extends Partial<ContentData>>(base: T, rows: readonly LayerRow[]): T {
  const out = { ...base } as Record<string, Record<string, unknown>>;
  const copied = new Set<string>();
  for (const r of rows) {
    const d = out[r.dataset];
    if (!d) {
      continue;
    }
    if (!copied.has(r.dataset)) {
      out[r.dataset] = { ...d };
      copied.add(r.dataset);
    }
    const ds = out[r.dataset] as Record<string, unknown>;
    if (r.key === null) {
      if (r.op === "set") {
        ds[r.part] = r.data;
      } else if (r.op === "remove") {
        // An optional section taken out (the schema refuses any other).
        delete ds[r.part];
      }
      continue;
    }
    const field = keyField(r.dataset, r.part);
    const list = Array.isArray(ds[r.part]) ? [...(ds[r.part] as unknown[])] : [];
    const k = r.key.toLowerCase();
    const at = list.findIndex(
      (e) => String((e as Record<string, unknown>)[field ?? ""]).toLowerCase() === k,
    );
    if (r.op === "remove") {
      if (at >= 0) {
        list.splice(at, 1);
      }
    } else if (at >= 0) {
      list[at] = r.data;
    } else {
      list.push(r.data);
    }
    ds[r.part] = list;
  }
  return out as T;
}

/**
 * Merges packs in install order: the first pack that has a dataset supplies it whole; each later
 * pack's rows replace the earlier ones with the same key (or the whole section) and add new
 * keys at the end, and then its removals (an exported pack's, issue #34) drop rows of the packs
 * under it. `removals` is aligned with `packs`.
 */
export function mergePacks(
  packs: readonly Partial<ContentData>[],
  removals: readonly (readonly RowRef[])[] = [],
): Partial<ContentData> {
  let merged: Partial<ContentData> = {};
  for (const [i, pack] of packs.entries()) {
    const firstTime: Partial<ContentData> = {};
    const later: LayerRow[] = [];
    for (const dataset of DATASET_IDS) {
      if (!pack[dataset]) {
        continue;
      }
      if (!merged[dataset]) {
        (firstTime as Record<string, unknown>)[dataset] = pack[dataset];
      } else {
        for (const r of rowsOf({ [dataset]: pack[dataset] })) {
          later.push({ ...r, op: "set", data: r.value });
        }
      }
    }
    for (const r of removals[i] ?? []) {
      later.push({ ...r, op: "remove", data: null });
    }
    merged = applyRows({ ...merged, ...firstTime }, later);
  }
  return merged;
}

/** The datasets every store needs; a merge missing one cannot be installed. */
export function missingDatasets(data: Partial<ContentData>): DatasetId[] {
  return DATASET_IDS.filter(
    (d) => data[d] === undefined && !(OPTIONAL_DATASETS as readonly string[]).includes(d),
  );
}

/** The packs' merge with every dataset a pack may leave out filled in empty. */
export function withOptionalDatasets(data: Partial<ContentData>): Partial<ContentData> {
  return {
    ...data,
    art: data.art ?? structuredClone(EMPTY_ART),
    // A world's balance may leave out every part: the store plays the engine's defaults.
    balance: data.balance ?? {},
    // A world without events has no counters, offerings or counter perks.
    events: data.events ?? structuredClone(EMPTY_EVENTS),
    // Classic and Minimal ship no authored quests.
    authoredQuests: data.authoredQuests ?? structuredClone(EMPTY_AUTHORED_QUESTS),
  };
}
