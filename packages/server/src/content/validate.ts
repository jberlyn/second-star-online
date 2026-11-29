/**
 * The checks a merged store passes before it is published: every dataset against its schema,
 * then the key and name rules, then cross-references. Cross-references are compared with the
 * published store, so only a reference the change breaks (or adds broken) is reported: the
 * Classic pack has references 1.6 never resolved ("scroll" in the quests), and those stay as they
 * were. Pure.
 */
import type { Condition, Effect } from "@secondstaronline/data";
import { DATASET_SCHEMAS, FORMULA_MAX, formulaRange } from "@secondstaronline/data/schema";
import {
  ARROW_COLOURS,
  aliasCycles,
  behaviourName,
  behaviourTest,
  buildContentStore,
  type ContentData,
  compileDefinitions,
  DATASET_IDS,
  type DatasetId,
  deedVehicle,
  definesBehaviours,
  FLAG_LAYER,
  isEngineFixture,
  lastMatch,
  lingoContains,
  lingoEq,
  npcLootItemOk,
  npcShopItemOk,
  questGraphProblems,
  resolveMonster,
  ruleMatches,
  type TileFlag,
} from "@secondstaronline/shared";

import { type RowRef, rowLabel } from "./rows.ts";

/** One problem, with where it is (`items/items/Ale`, or a dataset and a schema path). */
export interface ContentProblem {
  where: string;
  message: string;
}

/** Each dataset against its schema. */
export function schemaProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  for (const id of DATASET_IDS) {
    const parsed = DATASET_SCHEMAS[id].safeParse(data[id]);
    if (!parsed.success) {
      for (const issue of parsed.error.issues.slice(0, 20)) {
        const path = issue.path.map(String);
        // A definition is named by its key, not its place in the list, so the refusal names the
        // item or monster and the field (`monsters/definitions/Slime/skillCap`).
        if (path[0] === "definitions" && /^\d+$/.test(path[1] ?? "")) {
          const entry = (data[id] as { definitions?: { name?: unknown }[] }).definitions?.[
            Number(path[1])
          ];
          if (typeof entry?.name === "string") {
            path[1] = entry.name;
          }
        }
        out.push({ where: [id, ...path].join("/"), message: issue.message });
      }
    }
  }
  return out;
}

/**
 * The forms a stored name uses to carry state, which a new key may not use: a `#` (a container's
 * id, `Bag#12`), a leading count (`15 Gold`) and a `+N` ending (an upgrade).
 */
export function badKeyForm(key: string): string | null {
  if (key.trim() !== key || key === "") {
    return "a key may not be empty or start or end with a space";
  }
  if (key.includes("#")) {
    return "a key may not contain #";
  }
  if (/^\d+\s/.test(key)) {
    return "a key may not start with a number and a space";
  }
  if (/\+\d+$/.test(key)) {
    return "a key may not end with +N";
  }
  return null;
}

interface Named {
  name: string;
  display?: string;
}

/**
 * The name rules for one list: display names are unique ignoring case, and a display name may
 * not be another entry's key. New keys (not in `packKeys`) may not use the stateful forms.
 */
export function nameProblems(
  label: string,
  rows: readonly Named[],
  packKeys: ReadonlySet<string>,
): ContentProblem[] {
  const out: ContentProblem[] = [];
  const keys = new Map<string, string>();
  for (const r of rows) {
    keys.set(r.name.toLowerCase(), r.name);
    if (!packKeys.has(r.name.toLowerCase())) {
      const bad = badKeyForm(r.name);
      if (bad) {
        out.push({ where: `${label}/${r.name}`, message: bad });
      }
    }
  }
  const shown = new Map<string, string>();
  for (const r of rows) {
    const display = (r.display ?? r.name).toLowerCase();
    const other = shown.get(display);
    if (other !== undefined) {
      out.push({
        where: `${label}/${r.name}`,
        message: `its name "${r.display ?? r.name}" is already used by ${other}`,
      });
    }
    shown.set(display, r.name);
    const keyOwner = keys.get(display);
    if (r.display && keyOwner !== undefined && keyOwner.toLowerCase() !== r.name.toLowerCase()) {
      out.push({
        where: `${label}/${r.name}`,
        message: `its name "${r.display}" is the key of ${keyOwner}`,
      });
    }
  }
  return out;
}

/**
 * Whether `name` is one of the item data's map fixtures (`items.fixtures`), or a door's other form
 * (`Open Wooden Door` for `Wooden Door`, and back).
 */
export function isFixtureName(data: Pick<ContentData, "items">, name: string): boolean {
  const forms = [name, `Open ${name}`, name.replace(/^open\s+/i, "")];
  return data.items.fixtures.some((f) => forms.some((n) => lingoEq(f, n)));
}

/** The key rules over a merged store. */
export function keyProblems(
  data: ContentData,
  packKeys: {
    items: ReadonlySet<string>;
    monsters: ReadonlySet<string>;
    npcFiles: ReadonlySet<string>;
  },
): ContentProblem[] {
  return [
    ...nameProblems("items/items", data.items.items, packKeys.items),
    // The engine builds and reads its fixtures' names itself (shared fixtures.ts): an item named
    // like one would be taken for it.
    ...data.items.items
      .filter((i) => !packKeys.items.has(i.name.toLowerCase()) && isEngineFixture(i.name))
      .map((i) => ({
        where: `items/items/${i.name}`,
        message:
          "a key may not be an engine fixture's name (Exit, Exit2, Sign 1-3, Street Lamp, or an owner's Door, Mailbox, Board, Vault or vehicle)",
      })),
    // A map fixture (a door, a chest, a platform) is read by the same name tables as an item: a new
    // item named like one, or like a door's other form, would change the fixtures on every map.
    ...data.items.items
      .filter((i) => !packKeys.items.has(i.name.toLowerCase()) && isFixtureName(data, i.name))
      .map((i) => ({
        where: `items/items/${i.name}`,
        message: `a key may not be a map fixture's name: ${i.name} is one (or a door's other form)`,
      })),
    ...nameProblems("monsters/monsters", data.monsters.monsters, packKeys.monsters),
    ...newMonsterKeyProblems(data, packKeys.monsters),
    ...data.npcFiles.files
      .filter((f) => !packKeys.npcFiles.has(f.name.toLowerCase()))
      .flatMap((f) => {
        const bad = badKeyForm(f.name);
        return bad ? [{ where: `npcFiles/files/${f.name}`, message: bad }] : [];
      }),
  ];
}

/**
 * A new species' key (issue #31) must not be taken for something else the game names: an item (its
 * key or display name), an engine or map fixture, an NPC on an editor's NPC list, or a faction.
 */
function newMonsterKeyProblems(
  data: ContentData,
  packMonsters: ReadonlySet<string>,
): ContentProblem[] {
  const items = new Set(
    data.items.items.flatMap((i) => [i.name, i.display ?? i.name]).map((n) => n.toLowerCase()),
  );
  const npcs = new Set(
    [
      ...data.monsters.editorLists.worldEditor.npcs,
      ...data.monsters.editorLists.npcEditor.npcs,
    ].map((n) => n.toLowerCase()),
  );
  const factions = new Set(data.social.factions.map((f) => f.key.toLowerCase()));
  const out: ContentProblem[] = [];
  for (const m of data.monsters.monsters) {
    const k = m.name.toLowerCase();
    if (packMonsters.has(k)) {
      continue;
    }
    const why = items.has(k)
      ? "an item's name"
      : isEngineFixture(m.name) || isFixtureName(data, m.name)
        ? "a fixture's name (a door, a sign, an exit…)"
        : npcs.has(k)
          ? "an NPC's name (on an editor's NPC list)"
          : factions.has(k)
            ? "a faction's name"
            : null;
    if (why) {
      out.push({
        where: `monsters/monsters/${m.name}`,
        message: `a new monster's key may not be ${why}: ${m.name} is one`,
      });
    }
  }
  return out;
}

/**
 * The monster rules a schema cannot see alone (issue #31, decision 10): a trap holds its victim
 * where it stands, so it must be immobile, and it is one tile on land (no 3×2 footprint, no sea).
 * Checked against what the monster plays (its record and its compiled rules).
 */
export function monsterProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  // The monster spells: an NPC file names one by its tag, so two may not share one, and each step
  // of the ladder is a `random(n)` the cast rolls, so it is at least 1.
  const tags = new Set<string>();
  data.monsters.casting.spells.forEach((sp, i) => {
    const at = `monsters/casting/spells/${i}`;
    if (tags.has(sp.tag.toLowerCase())) {
      out.push({ where: `${at}/tag`, message: `two monster spells are tagged ${sp.tag}` });
    }
    tags.add(sp.tag.toLowerCase());
    if (sp.ladder.some((n) => n < 1)) {
      out.push({ where: `${at}/ladder`, message: "each step of the ladder is at least 1" });
    }
  });
  const traps = data.monsters.monsters.filter((m) => m.flags?.trap === true);
  if (traps.length === 0) {
    return out;
  }
  const compiled = compileDefinitions(data);
  for (const m of traps) {
    const at = `monsters/monsters/${m.name}`;
    if (m.flags?.immobile !== true) {
      out.push({ where: `${at}/flags/trap`, message: "a trap must be immobile too" });
    }
    const hits = new Map(resolveMonster(m.name, compiled).map((h) => [h.key, h]));
    const defined = (data.monsters.definitions ?? []).some((d) => lingoEq(d.name, m.name));
    for (const [field, label] of [
      ["sea", "a sea creature"],
      ["footprint", "3×2 wide"],
    ] as const) {
      if ((hits.get(`monsters rules.${field}`)?.deciding.length ?? 0) > 0) {
        out.push({
          where: defined ? `monsters/definitions/${m.name}/${field}` : `${at}/flags/trap`,
          message: `a trap cannot be ${label}`,
        });
      }
    }
  }
  return out;
}

/**
 * The skill rules. Characters save each skill under its key, so skills may be added, removed or
 * reordered (a removed skill's saved values wait for it to return). The rules find a skill by its
 * key with case and spaces ignored ("Martial Arts" is MartialArts), so two skills may not share
 * that spelling (one would hide the other), and a published skill's key keeps its exact spelling.
 */
export function skillProblems(next: ContentData, published?: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  // Characters' rows are saved under the exact key, so a live skill keeps its spelling: a key
  // written another way would leave two rows for one skill.
  const live = new Map((published?.classes.skills ?? []).map((s) => [skillNorm(s.skill), s.skill]));
  for (const s of next.classes.skills) {
    const was = live.get(skillNorm(s.skill));
    if (was !== undefined && was !== s.skill) {
      out.push({
        where: `classes/skills/${s.skill}`,
        message: `a skill's key cannot be spelled another way (it is ${was})`,
      });
    }
  }
  const spelled = new Map<string, string>();
  for (const s of next.classes.skills) {
    if (skillNorm(s.skill) === "") {
      out.push({ where: `classes/skills/${s.skill}`, message: "a skill's key needs a letter" });
      continue;
    }
    const other = spelled.get(skillNorm(s.skill));
    if (other !== undefined) {
      out.push({
        where: `classes/skills/${s.skill}`,
        message: `its name reads the same as ${other} (case and spaces are ignored)`,
      });
    }
    spelled.set(skillNorm(s.skill), s.skill);
  }
  return out;
}

/**
 * The progression rules a schema cannot see alone: a harvest node that `gains` trains a skill that
 * rises from gathering (its own `gather` settings, or the world default for its model, not turned
 * off, and for the `chance` model with a roll).
 */
export function progressionProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const p = data.classes.progression;
  const rows = new Map(data.classes.skills.map((s) => [skillNorm(s.skill), s]));
  data.gather.harvest.forEach((n, i) => {
    const row = rows.get(skillNorm(n.skill));
    // A node naming no skill is a broken reference, told on its own.
    if (!n.gains || !row) {
      return;
    }
    const prog = row.progression;
    const own = prog?.on?.gather;
    const base = prog?.model === "xp" ? p.defaults.xp.gather : p.defaults.chance.gather;
    const merged = own === false ? undefined : { ...(base || {}), ...(own || {}) };
    // An `xp` skill needs an amount: its own or the default's, or the node's.
    const trains =
      own !== false &&
      (own !== undefined || base) &&
      merged !== undefined &&
      (prog?.model === "xp" ? "xp" in merged || n.xp !== undefined : "roll" in merged);
    if (!trains) {
      out.push({
        where: `gather/harvest/${n.tile}`,
        message: `gains, but ${n.skill} does not rise from gathering (give it a gather progression)`,
      });
    }
  });
  // A teaching item's formulas, as a progression's are checked: known names, and an amount that
  // can reach 1. They read the reader's stats and skills, never damage or a tool.
  const skills = new Set(data.classes.skills.map((s) => skillNorm(s.skill)));
  // The rows a definition's skill book becomes are checked as the table's are.
  const books = [
    ...data.itemRules.use.skillBooks.map((b) => ({
      b,
      at: `itemRules/use/skillBooks/${b.pattern}`,
    })),
    ...(data.items.definitions ?? []).flatMap((d) =>
      d.use?.skillBook
        ? [{ b: d.use.skillBook, at: `items/definitions/${d.name}/use/skillBook` }]
        : [],
    ),
  ];
  books.forEach(({ b, at }) => {
    for (const key of ["points", "xp"] as const) {
      const f = b[key];
      if (f === undefined) {
        continue;
      }
      const { range, problems } = formulaRange(f, {
        skills,
        tables: p.tables,
        damage: false,
        curve: false,
      });
      const where = `${at}/${key}`;
      for (const q of problems) {
        out.push({ where, message: q.message });
      }
      if (problems.length === 0 && (range.hi < 1 || range.hi > FORMULA_MAX)) {
        out.push({
          where,
          message: `gives ${range.lo} to ${range.hi}: it must be able to give 1, and at most ${FORMULA_MAX}`,
        });
      }
    }
  });
  return out;
}

/** A step into a row's JSON: a field name or a list index. */
export type JsonPath = (string | number)[];

/** The kinds of name a reference holds. */
export type ReferenceKind =
  | "item"
  | "monster"
  /** An NPC a quest names: shown where an NPC is used, and flagged for review, never checked. */
  | "npc"
  | "itemOrFixture"
  /**
   * Part of an item's name, matched with "contains" (a tool any "Fishing" item or "Axe" counts as):
   * it resolves while some live item's name contains it. It names no one item, so a removal's
   * cleanup never touches it.
   */
  | "itemPattern"
  /**
   * The item an item definition is for (issue #30): any catalogue item, a retired one too (its
   * copies still play by it). The definition goes with the item when it is removed.
   */
  | "definedItem"
  /**
   * The monster a monster definition is for (issue #31): a species, a name on an editor list, or an
   * NPC file's. The definition goes with the species when it is removed.
   */
  | "definedMonster"
  | "skill"
  | "shopItem"
  | "lootItem"
  /** A vehicle a deed builds (issue #44): a `houses.vehicles` row. */
  | "vehicle";

/** One reference from a row to a name another list must hold. */
export interface Reference {
  /** The row's label (`craft/stations`, `npcFiles/files/Fish`). */
  where: string;
  /** The row that holds it. */
  row: RowRef;
  /**
   * Where the name sits in the row's JSON. For an NPC file line it is `["text", <line index>]`
   * (the line's item field holds the name).
   */
  path: JsonPath;
  kind: ReferenceKind;
  name: string;
  /**
   * What a cleanup removes to drop the reference (issue #28): the path of the list entry that holds
   * it (a recipe, a shop line), `[]` for the whole row (a deed), or null when nothing can go
   * without breaking the row (a station's one tool, a roll table's entry): replace it instead.
   */
  drop: JsonPath | null;
  /** The reference is an NPC file line's item (`SEL|`, `BUY|`, `INV|`). */
  npcLine?: boolean;
  /**
   * The name is built from the row rather than written in it whole (a mining colour makes
   * `<colour> Crystal`; the Assassin's prizes are one colon-separated line): a cleanup neither
   * removes nor replaces it, and the operator edits the row.
   */
  fixed?: boolean;
}

/** Every checked reference in a store. */
export function referencesOf(data: ContentData): Reference[] {
  const out: Reference[] = [];
  /** A ground name that is a pile of this content's currency, `300 Gold`. */
  const currency = data.bindings.currency.item;
  const currencyPile = (name: string) => {
    const t = name.trim();
    return currency !== undefined && /^\d+ /.test(t) && lingoEq(t.replace(/^\d+ /, ""), currency);
  };
  const section = (dataset: DatasetId, part: string): RowRef => ({ dataset, part, key: null });
  const add = (
    row: RowRef,
    path: JsonPath,
    kind: ReferenceKind,
    name: string,
    drop: JsonPath | null,
    npcLine = false,
    fixed = false,
  ) =>
    out.push({
      where: rowLabel(row),
      row,
      path,
      kind,
      name,
      drop,
      ...(npcLine ? { npcLine: true } : {}),
      ...(fixed ? { fixed: true } : {}),
    });
  /**
   * The items and skills conditions and effects name (the shared vocabulary): a condition or an
   * effect whose name is gone goes with it, or is replaced when `droppable` is false.
   */
  const vocabularyRefs = (
    row: RowRef,
    conds: readonly Condition[] | undefined,
    effects: readonly Effect[],
    effectsAt: string,
    droppable: boolean,
  ) => {
    const at = (field: string, i: number): JsonPath => [field, i];
    const conditionsAt = row.dataset === "events" ? "checks" : "requires";
    (conds ?? []).forEach((c, i) => {
      if ("skill" in c) {
        add(row, [...at(conditionsAt, i), "skill"], "skill", c.skill, at(conditionsAt, i));
      }
    });
    effects.forEach((e, i) => {
      const drop = droppable ? at(effectsAt, i) : null;
      if ("item" in e) {
        add(row, [...at(effectsAt, i), "item"], "item", e.item, drop);
      } else if ("skill" in e) {
        add(row, [...at(effectsAt, i), "skill"], "skill", e.skill, drop);
      }
    });
  };
  // World events (issue #3): an offering's item and the placed item it is dropped onto. Either
  // gone, the offering goes with it.
  for (const o of data.events.offerings) {
    const row: RowRef = { dataset: "events", part: "offerings", key: o.name };
    add(row, ["item"], "item", o.item, []);
    add(row, ["onto"], "itemOrFixture", o.onto, []);
    vocabularyRefs(row, o.checks, o.changes ?? [], "changes", true);
  }
  // Authored quests: the NPCs who give and take each one back (gone, the quest goes), and the
  // monsters, items and skills its objectives, prerequisites and rewards name (gone, that entry
  // goes; a pick-one reward is replaced instead, as the group needs two).
  for (const q of data.authoredQuests?.quests ?? []) {
    const row: RowRef = { dataset: "authoredQuests", part: "quests", key: q.id };
    add(row, ["giver"], "monster", q.giver, []);
    if (q.turnIn !== undefined) {
      add(row, ["turnIn"], "monster", q.turnIn, []);
    }
    q.objectives.forEach((o, i) => {
      const at: JsonPath = ["objectives", i];
      if ("kill" in o) {
        add(row, [...at, "kill"], "monster", o.kill, at);
      } else if ("collect" in o) {
        add(row, [...at, "collect"], "item", o.collect, at);
        (o.drops ?? []).forEach((d, j) => {
          add(row, [...at, "drops", j, "monster"], "monster", d.monster, [...at, "drops", j]);
        });
      } else if ("speak" in o) {
        add(row, [...at, "speak"], "monster", o.speak, at);
      } else {
        add(row, [...at, "gather"], "skill", o.gather, at);
      }
    });
    vocabularyRefs(row, q.requires, q.rewards ?? [], "rewards", true);
    vocabularyRefs(row, undefined, q.choose ?? [], "choose", false);
  }
  const editorItems = section("items", "editorItems");
  data.items.editorItems.forEach((n, i) => {
    add(editorItems, [i], "itemOrFixture", n, [i]);
  });
  const whitelist = section("items", "playerShopWhitelist");
  data.items.playerShopWhitelist.forEach((n, i) => {
    add(whitelist, [i], "item", n, [i]);
  });
  const lists = data.monsters.editorLists;
  const editorLists = section("monsters", "editorLists");
  for (const editor of ["worldEditor", "npcEditor"] as const) {
    for (const list of ["monsters", "npcs"] as const) {
      lists[editor][list].forEach((n, i) => {
        add(editorLists, [editor, list, i], "monster", n, [editor, list, i]);
      });
    }
  }
  // The quests a new world starts with: a line that names a removed item goes (the world pads the
  // list to 40), but its NPC is for the operator to look at.
  const current = section("quests", "current");
  data.quests.current.forEach((q, i) => {
    add(current, [i, "wants"], "item", q.wants, [i]);
    add(current, [i, "reward"], "item", q.reward, [i]);
    if (q.npc.trim() !== "") {
      add(current, [i, "npc"], "npc", q.npc.trim(), null);
    }
  });
  // A finished quest rolls its next one from the pools, trimmed (shared quests.ts `findNewQuest`).
  // Each entry answers one roll, so an entry is replaced, never dropped.
  const pools = section("quests", "pools");
  data.quests.pools.wanted.forEach((w, i) => {
    add(pools, ["wanted", i, "item"], "item", w.item.trim(), null);
  });
  data.quests.pools.rewards.forEach((r, i) => {
    add(pools, ["rewards", i, "item"], "item", r.item.trim(), null);
  });
  data.quests.pools.npcs.forEach((p, i) => {
    if (p.npc) {
      add(pools, ["npcs", i, "npc"], "npc", p.npc, null);
    }
  });
  // What the crafting stations take, use and make. A recipe that takes or makes the item goes as a
  // whole; a station's own fixture and its one tool can only be replaced.
  const st = data.craft.stations;
  const stations = section("craft", "stations");
  const craft = (path: JsonPath, n: string, drop: JsonPath | null) =>
    add(stations, path, "item", n, drop);
  const station = (path: JsonPath, n: string, drop: JsonPath | null) =>
    add(stations, path, "itemOrFixture", n, drop);
  const smith = st.smith;
  if (smith) {
    station(["smith", "station"], smith.station, null);
    craft(["smith", "tool"], smith.tool, null);
    craft(["smith", "chunkDefault"], smith.chunkDefault, null);
    smith.chunks.forEach((c, i) => {
      craft(["smith", "chunks", i, "item"], c.item, ["smith", "chunks", i]);
      craft(["smith", "chunks", i, "chunk"], c.chunk, ["smith", "chunks", i]);
    });
    smith.repairs.forEach((r, i) => {
      craft(["smith", "repairs", i, "input"], r.input, ["smith", "repairs", i]);
      craft(["smith", "repairs", i, "output"], r.output, ["smith", "repairs", i]);
    });
    smith.masterwork.forEach((m, i) => {
      craft(["smith", "masterwork", i, "item"], m.item, ["smith", "masterwork", i]);
      m.outcomes.forEach((o, j) => {
        craft(["smith", "masterwork", i, "outcomes", j, "result"], o.result, [
          "smith",
          "masterwork",
          i,
        ]);
      });
    });
  }
  const cook = st.cook;
  if (cook) {
    station(["cook", "doubles"], cook.doubles, null);
    cook.stations.forEach((n, i) => {
      station(["cook", "stations", i], n, ["cook", "stations", i]);
    });
    cook.recipes.forEach((r, i) => {
      for (const f of ["input", "output", "burned"] as const) {
        const v = r[f];
        if (v !== undefined) {
          craft(["cook", "recipes", i, f], v, ["cook", "recipes", i]);
        }
      }
    });
  }
  const mix = st.mix;
  if (mix) {
    station(["mix", "station"], mix.station, null);
    mix.sands.forEach((m, i) => {
      for (const f of ["sand", "potion", "crystal"] as const) {
        craft(["mix", "sands", i, f], m[f], ["mix", "sands", i]);
      }
    });
  }
  const build = st.build;
  if (build) {
    station(["build", "station"], build.station, null);
    craft(["build", "tool"], build.tool, null);
    build.bands.forEach((b, i) => {
      b.results.forEach((r, j) => {
        // Each result answers a roll, so it is replaced, never dropped.
        craft(["build", "bands", i, "results", j, "item"], r.item, null);
      });
    });
    build.recipes?.forEach((r, i) => {
      for (const f of ["input", "output"] as const) {
        craft(["build", "recipes", i, f], r[f], ["build", "recipes", i]);
      }
    });
  }
  const cauldron = st.cauldron;
  if (cauldron) {
    cauldron.recipes.forEach((r, i) => {
      r.requires.forEach((n, j) => {
        craft(["cauldron", "recipes", i, "requires", j], n, ["cauldron", "recipes", i]);
      });
      craft(["cauldron", "recipes", i, "result"], r.result, ["cauldron", "recipes", i]);
    });
  }
  // Recipe stations and recipes (issue #45): a station's fixtures, openers and tools, and a
  // recipe's materials, outputs and book. A recipe that takes or makes the item goes as a whole.
  for (const rs of data.craft.recipeStations ?? []) {
    const row: RowRef = { dataset: "craft", part: "recipeStations", key: rs.name };
    rs.at?.forEach((n, i) => {
      add(row, ["at", i], "itemOrFixture", n, ["at", i]);
    });
    rs.opens?.forEach((n, i) => {
      add(row, ["opens", i], "item", n, ["opens", i]);
    });
    rs.tools?.forEach((t, i) => {
      add(row, ["tools", i, "item"], "item", t.item, ["tools", i]);
    });
  }
  for (const r of data.craft.recipes ?? []) {
    const row: RowRef = { dataset: "craft", part: "recipes", key: r.name };
    r.materials.forEach((m, i) => {
      add(row, ["materials", i, "item"], "item", m.item, []);
    });
    r.keeps?.forEach((m, i) => {
      add(row, ["keeps", i, "item"], "item", m.item, []);
    });
    add(row, ["output", "item"], "item", r.output.item, []);
    if (r.failure) {
      add(row, ["failure", "item"], "item", r.failure.item, ["failure"]);
    }
    if (r.book !== undefined) {
      add(row, ["book"], "item", r.book, []);
    }
  }
  // Masterworks: the row goes with its item, a result with its own item (the row with its last).
  for (const m of data.craft.masterworks ?? []) {
    const row: RowRef = { dataset: "craft", part: "masterworks", key: m.item };
    add(row, ["item"], "item", m.item, []);
    m.results.forEach((r, i) => {
      add(row, ["results", i, "item"], "item", r.item, m.results.length > 1 ? ["results", i] : []);
    });
  }
  // What gathering takes and gives. A roll band's fish and the one-of tools are replaced, not
  // dropped.
  const g = data.gather.gathering;
  const gathering = section("gather", "gathering");
  const gather = (path: JsonPath, n: string, drop: JsonPath | null) =>
    add(gathering, path, "item", n, drop);
  // The ore list is a fixed three, read by position.
  g.mining?.ore.items.forEach((n, i) => {
    gather(["mining", "ore", "items", i], n, null);
  });
  // A harvest node's tools (dropped from its list, or the node goes with its only one) and what its
  // yield tables drop (replaced, never dropped: a table holds one item).
  const harvest = section("gather", "harvest");
  data.gather.harvest.forEach((n, i) => {
    (n.tools ?? []).forEach((t, j) => {
      add(harvest, [i, "tools", j], "item", t, (n.tools ?? []).length > 1 ? [i, "tools", j] : [i]);
    });
  });
  const yields = section("gather", "yields");
  for (const [name, t] of Object.entries(data.gather.yields)) {
    if (t.kind === "chance") {
      add(yields, [name, "item"], "item", t.item, null);
    } else if (t.fallback !== undefined) {
      add(yields, [name, "fallback"], "item", t.fallback, null);
    }
  }
  // A requirement row matched exactly names one item and goes with it; a "contains" row is a
  // pattern.
  const requiresRows = section("itemRules", "requires");
  data.itemRules.requires.forEach((r, i) => {
    if (r.match === "contains") {
      add(requiresRows, [i, "pattern"], "itemPattern", r.pattern, null);
    } else {
      add(requiresRows, [i, "pattern"], "item", r.pattern, [i]);
    }
  });
  // A tool row matched exactly names one item and goes with it; a "contains" row is a pattern.
  const tools = section("itemRules", "tools");
  data.itemRules.tools.forEach((t, i) => {
    if (t.match === "contains") {
      add(tools, [i, "pattern"], "itemPattern", t.pattern, null);
    } else {
      add(tools, [i, "pattern"], "item", t.pattern, [i]);
    }
  });
  g.fishing?.catches.forEach((c, i) => {
    gather(["fishing", "catches", i, "fish"], c.fish, null);
    // A tool goes from the fish's list; the list's last tool takes the fish with it.
    (c.tools ?? []).forEach((t, j) => {
      gather(
        ["fishing", "catches", i, "tools", j],
        t,
        (c.tools ?? []).length > 1
          ? ["fishing", "catches", i, "tools", j]
          : ["fishing", "catches", i],
      );
    });
  });
  g.farming?.seeds.forEach((sd, i) => {
    gather(["farming", "seeds", i, "item"], sd.item, ["farming", "seeds", i]);
  });
  g.farming?.produce.forEach((pr, i) => {
    gather(["farming", "produce", i, "item"], pr.item, ["farming", "produce", i]);
  });
  // A treasure is dropped as a ground name, so "300 Gold" is a pile of the currency, not an item.
  g.treasure?.items.forEach((n, i) => {
    if (!currencyPile(n)) {
      gather(["treasure", "items", i], n, ["treasure", "items", i]);
    }
  });
  // What mining strikes, faction deaths and the Assassin's default prizes make.
  g.mining?.colours.forEach((c, i) => {
    add(gathering, ["mining", "colours", i], "item", `${c} Crystal`, null, false, true);
  });
  for (const f of data.social.factions) {
    const row: RowRef = { dataset: "social", part: "factions", key: f.key };
    add(row, ["head"], "item", f.head, null);
    add(row, ["member"], "monster", f.member, null);
    // A head is handed to the leader as the monster standing there, so it must be a species.
    add(row, ["leader"], "monster", f.leader, null);
  }
  const assassinRow = section("social", "assassin");
  for (const prize of data.social.assassin?.prizes.archived.split(":") ?? []) {
    // "500 Gold" is a pile of this content's currency (as the treasure rows are).
    if (prize.trim() !== "" && !currencyPile(prize)) {
      add(assassinRow, ["prizes", "archived"], "item", prize.trim(), null, false, true);
    }
  }
  // What the quest chests refill with after a save, and Oraku's orb and reward.
  const questChest = section("houses", "questChest");
  data.houses.questChest.chests.forEach((c, i) => {
    c.source.forEach((n, j) => {
      add(questChest, ["chests", i, "source", j], "item", n, ["chests", i, "source", j]);
    });
  });
  const replies = section("social", "questReplies");
  const oraku = data.social.questReplies.oraku;
  if (oraku) {
    add(replies, ["oraku", "item"], "item", oraku.item, null);
    add(replies, ["oraku", "reward"], "item", oraku.reward, null);
  }
  // An item definition is the item's: its row goes with it, and its skills must exist.
  for (const d of data.items.definitions ?? []) {
    const row: RowRef = { dataset: "items", part: "definitions", key: d.name };
    add(row, ["name"], "definedItem", d.name, []);
    d.trains?.forEach((s, j) => {
      add(row, ["trains", j], "skill", s, null);
    });
    // What it needs, its skill platform and its skill book name skills ("level" is the level).
    d.requires?.forEach((r, j) => {
      if (r.needs !== "level") {
        add(row, ["requires", j, "needs"], "skill", r.needs, null);
      }
    });
    (d.ground?.platforms ?? []).forEach((pl, i) => {
      if (pl.needs !== "level") {
        add(row, ["ground", "platforms", i, "needs"], "skill", pl.needs, null);
      }
    });
    if (d.use?.skillBook) {
      add(row, ["use", "skillBook", "skill"], "skill", d.use.skillBook.skill, null);
    }
    // What it breaks into is an item: removing that item takes the broken form off.
    if (d.damaged !== undefined) {
      add(row, ["damaged"], "item", d.damaged, ["damaged"]);
    }
    d.attack?.blocks?.forEach((b, i) => {
      b.tiers.forEach((t, j) => {
        (t.when ?? []).forEach((w, k) => {
          const name = /^(\w+) [<>] \d+$/.exec(w)?.[1];
          if (name && name !== "level") {
            add(row, ["attack", "blocks", i, "tiers", j, "when", k], "skill", name, null);
          }
        });
      });
    });
  }
  // A monster definition is the monster's: its row goes with it, and its weapon families must
  // match some item (issue #31).
  for (const d of data.monsters.definitions ?? []) {
    const row: RowRef = { dataset: "monsters", part: "definitions", key: d.name };
    add(row, ["name"], "definedMonster", d.name, []);
    d.affinities?.forEach((a, j) => {
      add(row, ["affinities", j, "weapon"], "itemPattern", a.weapon, ["affinities", j]);
    });
  }
  // A deed is an item: its row goes with it.
  for (const d of data.houses.deeds) {
    const row: RowRef = { dataset: "houses", part: "deeds", key: d.deed };
    add(row, ["deed"], "item", d.deed, []);
    // The vehicle it builds (issue #44): the deed goes with it, or names another.
    const vehicle = deedVehicle(d);
    if (vehicle !== null) {
      add(row, ["vehicle"], "vehicle", vehicle, []);
    }
  }
  // NPC files: what a shop sells or buys, and what a monster drops, as the NPC Editor checks them.
  for (const f of data.npcFiles.files) {
    const row: RowRef = { dataset: "npcFiles", part: "files", key: f.name };
    f.text.split(/\r\n?|\n/).forEach((line, i) => {
      const m = /^(SEL|BUY|INV)\|([^:|]*)/.exec(line);
      if (m) {
        add(
          row,
          ["text", i],
          m[1] === "INV" ? "lootItem" : "shopItem",
          m[2] as string,
          ["text", i],
          true,
        );
      }
    });
  }
  // Skill names written in other rows: `skillIndex` throws on a name it does not know, and a
  // binding to no skill turns its mechanic off, so a typo would fail every tick that reads it or
  // quietly switch a mechanic off. An empty name is a reference too: the rules look it up
  // all the same, and find nothing. Skills are never cleaned up, so these carry no drop.
  const skill = (row: RowRef, path: JsonPath, name: unknown) => {
    if (typeof name === "string") {
      add(row, path, "skill", name, null);
    }
  };
  for (const c of data.classes.classes) {
    const row: RowRef = { dataset: "classes", part: "classes", key: String(c.code) };
    (c.promotion?.skillGrants ?? []).forEach((gr, i) => {
      skill(row, ["promotion", "skillGrants", i], gr);
    });
    const stat = c.promotion?.requirement?.stat;
    // Promotion reads exactly "HPmax" and "SPmax" as stats (shared promotion.ts).
    if (typeof stat === "string" && stat !== "HPmax" && stat !== "SPmax") {
      skill(row, ["promotion", "requirement", "stat"], stat);
    }
    // Issue #15: how skills train in the class, and its paths' requirements, items and grants.
    (c.training?.skills ?? []).forEach((t, i) => {
      skill(row, ["training", "skills", i, "skill"], t.skill);
    });
    if (c.icon !== undefined) {
      add(row, ["icon"], "item", c.icon, null);
    }
    (c.paths ?? []).forEach((path, j) => {
      (path.requires ?? []).forEach((r, k) => {
        // A path reads exactly "level", "HPmax" and "SPmax" (shared promotion.ts).
        if (r.needs !== "level" && r.needs !== "HPmax" && r.needs !== "SPmax") {
          skill(row, ["paths", j, "requires", k, "needs"], r.needs);
        }
      });
      (path.grants?.skills ?? []).forEach((g, k) => {
        skill(row, ["paths", j, "grants", "skills", k, "skill"], g.skill);
      });
      (path.items ?? []).forEach((it, k) => {
        add(row, ["paths", j, "items", k, "item"], "item", it.item, ["paths", j, "items", k]);
      });
      (path.grants?.items ?? []).forEach((it, k) => {
        add(row, ["paths", j, "grants", "items", k, "item"], "item", it.item, [
          "paths",
          j,
          "grants",
          "items",
          k,
        ]);
      });
    });
  }
  for (const sc of data.classes.startClasses) {
    const row: RowRef = { dataset: "classes", part: "startClasses", key: String(sc.code) };
    for (const name of Object.keys(sc.skills)) {
      skill(row, ["skills", name], name);
    }
    // A start class's kit (issue #15): an item that goes takes its line with it.
    (sc.kit ?? []).forEach((l, i) => {
      add(row, ["kit", i, "item"], "item", l.item, ["kit", i]);
    });
  }
  // A binding may be left out (its mechanic is off), but one that names a skill must name a real
  // one.
  const skillBindings = section("bindings", "skills");
  for (const [b, name] of Object.entries(data.bindings.skills)) {
    skill(skillBindings, [b], name);
  }
  // The currency cannot simply go (the contract needs one): it is replaced. A start bag line and the
  // cannon ammo can (a smaller bag; a cannon that cannot fire).
  const b = data.bindings;
  if (b.currency.item !== undefined) {
    add(section("bindings", "currency"), ["item"], "item", b.currency.item, null);
  }
  b.start.bag.forEach((l, i) => {
    add(section("bindings", "start"), ["bag", i, "item"], "item", l.item, ["bag", i]);
  });
  if (b.cannon.ammo !== undefined) {
    add(section("bindings", "cannon"), ["ammo"], "item", b.cannon.ammo, ["ammo"]);
  }
  const skillGain = section("classes", "skillGain");
  data.classes.skillGain.weaponSkills.forEach((w, i) => {
    w.skills.forEach((s, j) => {
      skill(skillGain, ["weaponSkills", i, "skills", j], s);
    });
  });
  const farming = data.gather.gathering.farming;
  if (farming) {
    skill(gathering, ["farming", "wateringSkill"], farming.wateringSkill);
  }
  // A requirement reads exactly "level" as the level and "class" as the class (shared
  // requirements.ts `requirementMet`).
  const needs = (row: RowRef, path: JsonPath, r: { needs?: unknown } | undefined) => {
    if (r && r.needs !== "level" && r.needs !== "class") {
      skill(row, [...path, "needs"], r.needs);
    }
  };
  data.gather.harvest.forEach((n, i) => {
    skill(harvest, [i, "skill"], (n as { skill?: unknown }).skill);
    needs(harvest, [i, "requires"], n.requires);
  });
  // A recipe's requirement (a skill per recipe, RuneScape's way).
  const craftStations = section("craft", "stations");
  const cs = data.craft.stations;
  cs.smith?.repairs.forEach((r, i) => {
    needs(craftStations, ["smith", "repairs", i, "requires"], r.requires);
  });
  cs.cook?.recipes.forEach((r, i) => {
    needs(craftStations, ["cook", "recipes", i, "requires"], r.requires);
  });
  cs.mix?.sands.forEach((r, i) => {
    needs(craftStations, ["mix", "sands", i, "requires"], r.requires);
  });
  cs.build?.recipes?.forEach((r, i) => {
    needs(craftStations, ["build", "recipes", i, "requires"], r.requires);
  });
  for (const r of data.craft.recipes ?? []) {
    skill({ dataset: "craft", part: "recipes", key: r.name }, ["skill"], r.skill);
  }
  const ladders = section("itemRules", "ladders");
  for (const [name, l] of Object.entries(data.itemRules.ladders)) {
    skill(ladders, [name, "skill"], l.skill);
  }
  const requires = section("itemRules", "requires");
  data.itemRules.requires.forEach((r, i) => {
    needs(requires, [i], r);
  });
  const use = section("itemRules", "use");
  data.itemRules.use.skillBooks.forEach((b, i) => {
    skill(use, ["skillBooks", i, "skill"], b.skill);
  });
  const ground = section("itemRules", "ground");
  data.itemRules.ground.platforms.forEach((p, i) => {
    // A platform reads exactly "level" as the level (shared ground.ts `blocksPlayer`).
    if (p.needs !== "level") {
      skill(ground, ["platforms", i, "needs"], p.needs);
    }
  });
  const assassin = section("social", "assassin");
  data.social.assassin?.rating.skills.forEach((s, i) => {
    skill(assassin, ["rating", "skills", i], s);
  });
  const bios = section("social", "bios");
  data.social.bios.titles.forEach((t, i) => {
    ((t as { tests?: { skill?: unknown }[] }).tests ?? []).forEach((test, j) => {
      skill(bios, ["titles", i, "tests", j, "skill"], test.skill);
    });
  });
  // The Bio score counts exactly "HPmax" and "SPmax" as stats (shared bios.ts `bioScore`).
  data.social.bios.score.counted.forEach((s, i) => {
    if (s !== "HPmax" && s !== "SPmax") {
      skill(bios, ["score", "counted", i], s);
    }
  });
  const medals = section("social", "medals");
  data.social.medals.awards.forEach((m, i) => {
    skill(medals, ["awards", i, "skill"], (m as { skill?: unknown }).skill);
  });
  const attPower = section("attPower", "attPower");
  data.attPower.attPower.skillBlocks.forEach((b, i) => {
    b.tiers.forEach((t, j) => {
      (t.when ?? []).forEach((w, k) => {
        // Read exactly as `tierApplies` reads it, so every name a swing would look up is checked.
        const name = /^(\w+) [<>] \d+$/.exec(w)?.[1];
        // A tier reads exactly "level" as the level (shared attpower.ts `tierApplies`).
        if (name && name !== "level") {
          skill(attPower, ["skillBlocks", i, "tiers", j, "when", k], name);
        }
      });
    });
  });
  // A power row reads its condition exactly as `tierApplies` does: "level" is the level.
  const tierSkills = (row: RowRef, path: JsonPath, when: readonly string[] | null) => {
    (when ?? []).forEach((w, k) => {
      const name = /^(\w+) [<>] \d+$/.exec(w)?.[1];
      if (name && name !== "level") {
        skill(row, [...path, "when", k], name);
      }
    });
  };
  const spellPower = section("spells", "power");
  data.spells.power.base.forEach((t, i) => {
    tierSkills(spellPower, ["base", i], t.when);
  });
  for (const [name, table] of Object.entries(data.spells.power.tables)) {
    table.tiers.forEach((t, i) => {
      tierSkills(spellPower, ["tables", name, "tiers", i], t.when);
    });
  }
  for (const m of data.monsters.monsters) {
    if (m.flags?.grabbable !== undefined) {
      const row: RowRef = { dataset: "monsters", part: "monsters", key: m.name };
      add(row, ["flags", "grabbable"], "item", m.flags.grabbable, null);
    }
  }
  for (const s of data.spells.spells) {
    const row: RowRef = { dataset: "spells", part: "spells", key: s.name };
    skill(row, ["school", "skill"], s.school?.skill);
    (s.requires ?? []).forEach((r, i) => {
      needs(row, ["requires", i], r);
    });
    (s.alsoTrains ?? []).forEach((t, i) => {
      skill(row, ["alsoTrains", i, "skill"], t.skill);
    });
    (s.creates ?? []).forEach((c, i) => {
      add(row, ["creates", i, "item"], "item", c.item, null);
    });
    skill(row, ["summon", "skilled", "skill"], s.summon?.skilled?.skill);
    if (s.summon) {
      add(row, ["summon", "monster"], "monster", s.summon.monster, null);
      if (s.summon.skilled) {
        add(row, ["summon", "skilled", "monster"], "monster", s.summon.skilled.monster, null);
      }
    }
  }
  return out;
}

/** A skill name as `skillIndex` compares it: case and spaces ignored. */
const skillNorm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

const refKey = (r: Reference) => `${r.where}\u0000${r.kind}\u0000${r.name.toLowerCase()}`;

/** The references that do not resolve in a store. */
export function brokenReferences(data: ContentData): Reference[] {
  return referencesOf(data).filter(unresolved(data));
}

/**
 * The test of whether a reference resolves in a store. A retired item does not count: its copies
 * stay, but no content may make, sell, buy or use it (issue #28).
 */
export function unresolved(data: ContentData): (r: Reference) => boolean {
  // The definitions compiled once (kept for this data object), then the retired items left out: a
  // fresh object here would compile every definition again.
  const compiled = compileDefinitions(data);
  const live: ContentData = data.items.items.some((i) => i.retired)
    ? {
        ...compiled,
        items: {
          ...compiled.items,
          items: compiled.items.items.filter((i) => !i.retired),
          definitions: [],
        },
      }
    : compiled;
  const items = new Set(live.items.items.map((i) => i.name.toLowerCase()));
  const fixtures = new Set(data.items.fixtures.map((f) => f.toLowerCase()));
  const monsters = new Set(data.monsters.monsters.map((m) => m.name.toLowerCase()));
  const skills = new Set(data.classes.skills.map((s) => skillNorm(s.skill)));
  const vehicles = new Set((data.houses.vehicles ?? []).map((v) => v.name.toLowerCase()));
  const store = buildContentStore(live);
  return (r) => {
    const n = r.name.toLowerCase();
    switch (r.kind) {
      case "item":
        return !items.has(n);
      case "definedItem":
        return !data.items.items.some((i) => i.name.toLowerCase() === n);
      case "definedMonster":
        return !(
          monsters.has(n) ||
          Object.values(data.monsters.editorLists).some((e) =>
            [...e.monsters, ...e.npcs].some((x) => x.toLowerCase() === n),
          ) ||
          data.npcFiles.files.some((f) => f.name.toLowerCase() === n)
        );
      case "itemOrFixture":
        return !items.has(n) && !fixtures.has(n);
      case "itemPattern":
        // An empty pattern is contained in every name: it names no item, it matches them all.
        return r.name.trim() === "" || !live.items.items.some((i) => lingoContains(i.name, r.name));
      case "monster":
        return !monsters.has(n);
      case "skill":
        return !skills.has(skillNorm(r.name));
      case "shopItem":
        return !npcShopItemOk(r.name, store);
      case "lootItem":
        return !npcLootItemOk(r.name, store);
      case "npc":
        // 1.6's quest lines name NPCs by their spoken name, which need not be a monster ("Girl").
        return false;
      case "vehicle":
        return !vehicles.has(n);
    }
    return false;
  };
}

/**
 * The references broken in `next` beyond those already broken in `published`. Counted, not just
 * matched: a second broken reference in a row that already had one like it is still reported.
 */
export function referenceProblems(next: ContentData, published: ContentData): ContentProblem[] {
  const before = new Map<string, number>();
  for (const r of brokenReferences(published)) {
    before.set(refKey(r), (before.get(refKey(r)) ?? 0) + 1);
  }
  return brokenReferences(next)
    .filter((r) => {
      const left = before.get(refKey(r)) ?? 0;
      before.set(refKey(r), left - 1);
      // A binding to no skill quietly turns a mechanic off, so it is named every time, not only
      // when this publish makes it.
      return left <= 0 || r.where === BINDINGS_WHERE;
    })
    .map((r) => ({ where: referenceWhere(r), message: referenceMessage(r) }));
}

/**
 * Where a broken reference is: its row, and for an item definition the field too
 * (`items/definitions/Sword/requires/0/needs`), so the Items page names the field it is in.
 */
function referenceWhere(r: Reference): string {
  return (r.row.dataset === "items" || r.row.dataset === "monsters") &&
    (r.row.part === "definitions" || (r.row.dataset === "monsters" && r.row.part === "monsters")) &&
    r.path.length > 0
    ? `${r.where}/${r.path.join("/")}`
    : r.where;
}

const BINDINGS_WHERE = "bindings/skills";

/** The behaviours that make a carried item a container (`isStorageContainer`). */
const STORAGE_BEHAVIOURS: readonly string[] = ["cabinet", "windCabinet", "crate", "cauldron"];

/** The skill bindings that name no skill: their mechanics are off until they are fixed. */
export function bindingProblems(data: ContentData): ContentProblem[] {
  return brokenReferences(data)
    .filter((r) => r.where === BINDINGS_WHERE)
    .map((r) => ({ where: r.where, message: referenceMessage(r) }));
}

/** What a broken reference is told as on the Content page. */
export function referenceMessage(r: Reference): string {
  const name = r.name || "(nothing)";
  switch (r.kind) {
    case "monster":
      return `names a monster that does not exist: ${name}`;
    case "skill":
      return `names a skill that does not exist: ${name}`;
    case "npc":
      return `names an NPC that does not exist: ${name}`;
    case "itemPattern":
      return `matches no item (or only retired ones): ${name}`;
    case "definedItem":
      return `is the definition of an item that does not exist: ${name}`;
    case "definedMonster":
      return `is the definition of a monster that does not exist (no species, editor list entry or NPC file): ${name}`;
    case "vehicle":
      return `builds a vehicle that does not exist: ${name}`;
    default:
      return `names an item that does not exist (or is retired): ${name}`;
  }
}

/** An NPC Editor save: it plays instead of the NPC's content row (the game lays it on top). */
export interface NpcSave {
  npc: string;
  text: string;
}

/**
 * The store with the NPC Editor's saves laid over its NPC files, as the game lays them: the
 * files that play, so a reference only a save makes (a shop selling an added item) is checked.
 */
export function withNpcSaves(data: ContentData, saves: readonly NpcSave[]): ContentData {
  if (saves.length === 0) {
    return data;
  }
  const files = [...data.npcFiles.files];
  for (const s of saves) {
    const at = files.findIndex((f) => f.name.toLowerCase() === s.npc.toLowerCase());
    if (at >= 0) {
      files[at] = { ...(files[at] as (typeof files)[number]), text: s.text };
    } else {
      files.push({ name: s.npc, text: s.text });
    }
  }
  return { ...data, npcFiles: { ...data.npcFiles, files } };
}

/** Every pre-publish check, in order: schemas first, then (if they pass) keys and references. */
/**
 * What an item definition may not say (issue #30), beyond its schema and references: an engine
 * fixture (a door, a sign) has none, a masterwork-style `+N` item takes its behaviours from its
 * base item, and each worn slot has one swing cooldown.
 */
export function definitionProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  for (const [layer, names] of aliasCycles(data.items.definitions ?? [])) {
    out.push({
      where: `items/definitions/${names[0]}`,
      message: `the ${layer} layer's "drawn as" goes round in a loop: ${[...names, names[0]].join(" → ")}`,
    });
  }
  for (const d of data.items.definitions ?? []) {
    const where = `items/definitions/${d.name}`;
    if (isEngineFixture(d.name)) {
      out.push({ where, message: `${d.name} is an engine fixture: it has no definition` });
    }
    if (!definesBehaviours(d.name)) {
      for (const [field, what] of [
        ["behaviours", "behaviours"],
        ["requires", "needs"],
        ["paperdoll", "worn pictures"],
      ] as const) {
        if (d[field] !== undefined) {
          out.push({
            where,
            message: `${d.name} takes its ${what} from ${behaviourName(d.name)}: give it none`,
          });
        }
      }
    }
    // A bow shoots arrows held in the off hand: two-handed, it never could.
    if (d.behaviours?.includes("bow")) {
      if (d.twoHanded) {
        out.push({
          where,
          message: `${d.name} is a bow, which shoots arrows held in the off hand: it cannot take both hands`,
        });
      }
      const compiled = compileDefinitions(data);
      const arrows = ARROW_COLOURS.some((c) =>
        data.items.items.some(
          (i) =>
            !i.retired &&
            lingoEq(i.name, `${c} Arrows`) &&
            lastMatch(compiled.itemRules.equip.slots, i.name)?.slot === "RightHand",
        ),
      );
      if (!arrows) {
        out.push({
          where,
          message: `${d.name} is a bow, but no arrows (${ARROW_COLOURS[0]} Arrows …) can be held in the off hand to shoot`,
        });
      }
    }
    // Smith repairs at the anvil: an item no repair recipe takes would only lose its Equip button.
    // (Not when the pack's own rules already give it Smith, as Classic's Damaged Armor has.)
    if (
      d.menu === "Smith" &&
      !(data.craft.stations.smith?.repairs ?? []).some((r) => lingoEq(r.input, d.name)) &&
      lastMatch(data.itemRules.menu, d.name)?.action !== "Smith"
    ) {
      out.push({
        where,
        message: `${d.name}'s menu button is Smith, but no repair recipe takes it: add one, or give it another button`,
      });
    }
    // A book is read by Use: one that is no book (by its behaviours) is never read, and a spell
    // book teaches the spell whose book it is. (Not when the pack's own rules already say so.)
    const packTeaches =
      lastMatch(data.itemRules.use.books, d.name) !== undefined ||
      data.itemRules.use.skillBooks.some((b) => ruleMatches(d.name, b));
    if ((d.use?.skillBook !== undefined || d.use?.mysticism !== undefined) && !packTeaches) {
      const compiled = compileDefinitions(data);
      if (!behaviourTest(compiled.itemRules.behaviours)(d.name, "book")) {
        out.push({
          where: `${where}/use`,
          message: `${d.name} teaches when read, but it is no book: give it the book behaviour`,
        });
      }
      if (
        d.use?.mysticism !== undefined &&
        !compiled.spells.spells.some((sp) => sp.book && ruleMatches(d.name, sp.book))
      ) {
        out.push({
          where: `${where}/use/mysticism`,
          message: `${d.name} needs Mysticism to read, but no spell's book is ${d.name}: set a spell's book to it, or give it no Mysticism`,
        });
      }
    }
    // A carried container's storage is kept under its copy's own `#id`: without one every copy
    // would open the same storage.
    if (d.menu === "Storage" && d.container?.uniqueId !== true) {
      out.push({
        where,
        message: `${d.name} opens as Storage, so each copy needs its own #id: tick "gets a #id"`,
      });
    }
    // Only a container behaviour makes the game treat the item as a container (one may not be
    // put inside another, nor in the vault); Storage without one would let containers nest.
    if (d.menu === "Storage" && !(d.behaviours ?? []).some((b) => STORAGE_BEHAVIOURS.includes(b))) {
      out.push({
        where: `${where}/behaviours`,
        message: `${d.name} opens as Storage, so it needs a container behaviour: ${STORAGE_BEHAVIOURS.join(", ")}`,
      });
    }
    // Two-handed takes the off hand too: only a weapon held in the weapon hand can be.
    if (d.twoHanded && d.slot !== "LeftHand") {
      out.push({
        where,
        message: `${d.name} is two-handed but ${d.slot === undefined ? "has no equip slot" : `goes in the ${d.slot} slot`}: only a LeftHand weapon can be two-handed`,
      });
    }
    (d.tools ?? []).forEach((t, i) => {
      if (t.can === undefined && t.tier !== undefined) {
        out.push({
          where: `${where}/tools/${i}`,
          message: "a tier is for a use: give it a use, or no tier",
        });
      }
      if (t.can === undefined && t.ladder === undefined) {
        out.push({
          where: `${where}/tools/${i}`,
          message: "a tool use does nothing: give it a use or a ladder",
        });
      }
      if (t.ladder !== undefined && !Object.hasOwn(data.itemRules.ladders, t.ladder)) {
        out.push({
          where: `${where}/tools/${i}`,
          message: `names a swing ladder that does not exist: ${t.ladder}`,
        });
      }
    });
    // A layer draws one picture: two aliases for one layer would leave the first unseen.
    const layers = (d.paperdoll ?? []).map((a) => a.layer);
    const twiceLayer = layers.find((l, i) => layers.indexOf(l) !== i);
    if (twiceLayer) {
      out.push({
        where: `${where}/paperdoll`,
        message: `two pictures for the ${twiceLayer} layer: give it one`,
      });
    }
    const slots = (d.cooldowns ?? []).map((c) => c.slot);
    const twice = slots.find((s, i) => slots.indexOf(s) !== i);
    if (twice) {
      out.push({
        where: `${where}/cooldowns`,
        message: `two swing cooldowns for the ${twice} slot: give it one`,
      });
    }
  }
  return out;
}

type TileSetLike = { flags?: readonly TileFlag[]; codes?: readonly string[] };

/**
 * Whether a vehicle has somewhere to be built and boarded, by the runtime's rules
 * (`vehicleCrosses`: a flag read on its own layer, a code on either; `over` less `except`): some
 * pair of catalogue tiles (or an empty word) on layers 1 and 2 it crosses, and for a `pad` vehicle
 * one it also lands on.
 */
function canBoard(
  data: ContentData,
  v: {
    moves: { over: "any" | TileSetLike; except?: TileSetLike };
    boards: "shore" | "pad";
    lands?: TileSetLike;
  },
): boolean {
  const tiles: { code: string; flags: readonly TileFlag[] }[] = [
    ...data.tiles.catalogue.map((t) => ({ code: t.code.toLowerCase(), flags: t.flags ?? [] })),
    { code: "", flags: [] },
  ];
  /** Whether a tile matches a set when it is on `layer`. */
  const on = (set: TileSetLike | undefined, layer: 1 | 2, t: (typeof tiles)[number]) =>
    set !== undefined &&
    ((set.flags ?? []).some((f) => FLAG_LAYER[f] === layer && t.flags.includes(f)) ||
      (set.codes ?? []).some((c) => c.toLowerCase() === t.code && t.code !== ""));
  const { over, except } = v.moves;
  const a = tiles.filter((t) => !on(except, 1, t));
  const b = tiles.filter((t) => !on(except, 2, t));
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  const overSet = over === "any" ? undefined : over;
  const o1 = (t: (typeof tiles)[number]) => over === "any" || on(overSet, 1, t);
  const o2 = (t: (typeof tiles)[number]) => over === "any" || on(overSet, 2, t);
  if (v.boards === "shore") {
    return a.some(o1) || b.some(o2);
  }
  const l1 = (t: (typeof tiles)[number]) => on(v.lands, 1, t);
  const l2 = (t: (typeof tiles)[number]) => on(v.lands, 2, t);
  // A pair crosses (layer 1 or layer 2 is over) and lands (layer 1 or layer 2 is a pad).
  return (
    a.some((t) => o1(t) && l1(t)) ||
    (a.some(o1) && b.some(l2)) ||
    (b.some(o2) && a.some(l1)) ||
    b.some((t) => o2(t) && l2(t))
  );
}

/** The owner fixtures' endings a vehicle's name may not take (`Bob's Door` is a door). */
const FIXTURE_WORDS = [
  "door",
  "opened door",
  "mailbox",
  "board",
  "house vault",
  "guild vault",
  "newspaper",
];

/**
 * The vehicles' own checks (issue #44), beyond their schema: a name no owner fixture has, tile
 * codes the catalogue has, flags some tile carries, and a way to board: a `shore` vehicle crosses
 * some tile, and a `pad` vehicle has some tile to land on.
 */
/**
 * Recipe crafting's own checks (issue #45): every recipe names a recipe station that exists, and no
 * ground item or bag item opens two stations (the first would always win).
 */
export function recipeProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const stations = data.craft.recipeStations ?? [];
  for (const r of data.craft.recipes ?? []) {
    if (!stations.some((s) => lingoEq(s.name, r.station))) {
      out.push({
        where: `craft/recipes/${r.name}`,
        message: `it is made at ${r.station}, which is not a recipe station: pick one, or add it`,
      });
    }
  }
  for (const field of ["at", "opens"] as const) {
    const seen = new Map<string, string>();
    for (const st of stations) {
      for (const n of st[field] ?? []) {
        const other = seen.get(n.toLowerCase());
        if (other !== undefined && !lingoEq(other, st.name)) {
          out.push({
            where: `craft/recipeStations/${st.name}`,
            message: `${n} already ${field === "at" ? "is the station item of" : "opens"} ${other}: one item opens one station`,
          });
        }
        seen.set(n.toLowerCase(), st.name);
      }
    }
  }
  return [...out, ...masterworkProblems(data)];
}

/**
 * Masterworks' own checks: a masterwork is made from one item only, across this table and the
 * Classic smithing one (rules written for an item cover its masterworks, so each must have one
 * item it comes from), and is never itself an item a masterwork row makes better.
 */
export function masterworkProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const from = new Map<string, string>();
  for (const m of data.craft.stations.smith?.masterwork ?? []) {
    for (const o of m.outcomes) {
      from.set(o.result.toLowerCase(), m.item);
    }
  }
  const rows = data.craft.masterworks ?? [];
  for (const m of rows) {
    const where = `craft/masterworks/${m.item}`;
    for (const r of m.results) {
      const other = from.get(r.item.toLowerCase());
      if (other !== undefined && !lingoEq(other, m.item)) {
        out.push({
          where,
          message: `${r.item} is already the masterwork of ${other}: a masterwork is made from one item`,
        });
      }
      from.set(r.item.toLowerCase(), m.item);
    }
  }
  for (const m of rows) {
    const base = from.get(m.item.toLowerCase());
    if (base !== undefined) {
      out.push({
        where: `craft/masterworks/${m.item}`,
        message: `${m.item} is itself a masterwork of ${base}: give the masterworks to ${base}`,
      });
    }
  }
  return out;
}

export function vehicleProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const codes = new Set(data.tiles.catalogue.map((t) => t.code.toLowerCase()));
  const flagged = new Set(data.tiles.catalogue.flatMap((t) => t.flags ?? []));
  type Set_ = { flags?: readonly string[]; codes?: readonly string[] };
  const shown = new Map<string, string>();
  for (const v of data.houses.vehicles ?? []) {
    const where = `houses/vehicles/${v.name}`;
    // A name is stored as the end of a parked one's (`Bob's Skiff`), so it takes a key's form.
    const form = badKeyForm(v.name);
    if (form) {
      out.push({ where, message: form });
    }
    const title = (v.display ?? v.name).toLowerCase();
    const other = shown.get(title);
    if (other) {
      out.push({
        where,
        message: `the ${other} and the ${v.name} show the same name (${v.display ?? v.name}): give one another display`,
      });
    }
    shown.set(title, v.name);
    const ending = `'s ${v.name.toLowerCase()}`;
    for (const i of data.items.items) {
      const n = i.name.toLowerCase();
      if (n.length > ending.length && n.endsWith(ending)) {
        out.push({
          where: `items/items/${i.name}`,
          message: `${i.name} is named like a parked ${v.name}: name the item another way`,
        });
      }
    }
    if (FIXTURE_WORDS.includes(v.name.toLowerCase())) {
      out.push({
        where,
        message: `${v.name} is the name of an engine fixture: name it another way`,
      });
    }
    const sets: [string, Set_ | undefined][] = [
      ["moves.over", v.moves.over === "any" ? undefined : v.moves.over],
      ["moves.except", v.moves.except],
      ["lands", v.lands],
    ];
    for (const [field, set] of sets) {
      for (const c of set?.codes ?? []) {
        if (!codes.has(c.toLowerCase())) {
          out.push({ where, message: `${field} names a tile that does not exist: ${c}` });
        }
      }
      for (const f of set?.flags ?? []) {
        if (!flagged.has(f as never)) {
          out.push({ where, message: `${field} names the flag ${f}, which no tile has` });
        }
      }
    }
    if (!canBoard(data, v)) {
      out.push({
        where,
        message:
          v.boards === "pad"
            ? "it has no tile it can fly onto and land on, so it can never be built or boarded"
            : "it crosses no tile, so it can never be built or boarded",
      });
    }
  }
  return out;
}

/**
 * Gear only some classes may equip (`equip.classes`, an item definition's `classes`): every class
 * code it lists must be a class, or the gear could never be worn by it.
 */
export function classGearProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const codes = new Set(data.classes.classes.map((k) => k.code));
  const check = (where: string, listed: readonly number[]) => {
    const unknown = listed.filter((c) => !codes.has(c));
    if (unknown.length > 0) {
      out.push({
        where,
        message: `class ${unknown.join(", ")} is not a class: pick the classes that may equip it from the Classes tab's list`,
      });
    }
  };
  (data.itemRules.equip.classes ?? []).forEach((r, i) => {
    check(`itemRules/equip/classes/${i + 1} (${r.pattern})`, r.classes);
  });
  for (const d of data.items.definitions ?? []) {
    if (d.classes) {
      check(`items/definitions/${d.name}`, d.classes);
    }
  }
  return out;
}

/**
 * Classes as other rows name them (issue #15), by code: what a class inherits and the classes its
 * paths are taken from, a class requirement's classes, a Bio title's classes, a recipe's classes;
 * plus a loop in `inherits`, a class requirement with no classes and a path's spells.
 */
export function classProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const codes = new Set(data.classes.classes.map((k) => k.code));
  const check = (where: string, listed: readonly number[] | undefined, what: string) => {
    const unknown = (listed ?? []).filter((c) => !codes.has(c));
    if (unknown.length > 0) {
      out.push({
        where,
        message: `${what} class ${unknown.join(", ")}, which is not a class: pick from the Classes tab's list`,
      });
    }
  };
  const spells = new Set(data.spells.spells.map((s) => s.name.toLowerCase()));
  const byCode = new Map(data.classes.classes.map((c) => [c.code, c]));
  for (const c of data.classes.classes) {
    const where = `classes/classes/${c.code}`;
    if (c.inherits !== undefined) {
      check(where, [c.inherits], "inherits from");
      const seen = new Set<number>([c.code]);
      let next = byCode.get(c.inherits);
      while (next) {
        if (seen.has(next.code)) {
          if (next.code === c.code) {
            out.push({
              where,
              message: `${c.name} inherits from itself, through the classes it inherits from: take one of them out`,
            });
          }
          break;
        }
        seen.add(next.code);
        next = next.inherits === undefined ? undefined : byCode.get(next.inherits);
      }
    }
    (c.paths ?? []).forEach((p, j) => {
      check(`${where} (way in ${j + 1})`, p.from, "is taken from");
      for (const spell of p.grants?.spells ?? []) {
        if (!spells.has(spell.toLowerCase())) {
          out.push({
            where: `${where} (way in ${j + 1})`,
            message: `gives a spell that does not exist: ${spell}`,
          });
        }
      }
    });
  }
  const requirement = (where: string, r: { needs: string; classes?: readonly number[] }) => {
    if (r.needs === "class" && (r.classes ?? []).length === 0) {
      out.push({ where, message: "needs a class, but lists no classes: pick at least one" });
    }
    if (r.needs === "class") {
      check(where, r.classes, "needs");
    }
  };
  data.itemRules.requires.forEach((r, i) => {
    requirement(`itemRules/requires/${i + 1} (${r.pattern})`, r);
  });
  for (const d of data.items.definitions ?? []) {
    (d.requires ?? []).forEach((r) => {
      requirement(`items/definitions/${d.name}`, r);
    });
  }
  for (const s of data.spells.spells) {
    (s.requires ?? []).forEach((r) => {
      requirement(`spells/spells/${s.name}`, r);
    });
  }
  data.gather.harvest.forEach((n, i) => {
    if (n.requires) {
      requirement(`gather/harvest/${i + 1}`, n.requires);
    }
  });
  const cs = data.craft.stations;
  for (const r of [
    ...(cs.smith?.repairs ?? []),
    ...(cs.cook?.recipes ?? []),
    ...(cs.mix?.sands ?? []),
    ...(cs.build?.recipes ?? []),
  ]) {
    if (r.requires) {
      requirement("craft/stations", r.requires);
    }
  }
  for (const r of data.craft.recipes ?? []) {
    check(`craft/recipes/${r.name}`, r.classes, "can only be made by");
  }
  data.social.bios.titles.forEach((t, i) => {
    check(`social/bios (title ${i + 1}: ${t.title})`, t.classes, "is only for");
  });
  for (const o of data.events.offerings) {
    const where = `events/offerings/${o.name}`;
    check(where, o.classes, "can only be made by");
    (o.announce ?? []).forEach((a, i) => {
      check(`${where} (announcement ${i + 1})`, a.classes, "is announced to");
    });
  }
  for (const k of data.events.perks) {
    check(`events/perks/${k.name}`, k.classes, "is only for");
  }
  return out;
}

/**
 * World events (issue #3): every counter an offering or a counter perk names must be one the
 * Counters tab defines.
 */
export function eventProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const counters = new Set(data.events.counters.map((c) => c.name.toLowerCase()));
  const check = (where: string, name: string) => {
    if (!counters.has(name.toLowerCase())) {
      out.push({
        where,
        message: `names the counter ${name}, which is not a counter: add it on the Counters tab or pick one there`,
      });
    }
  };
  for (const o of data.events.offerings) {
    const where = `events/offerings/${o.name}`;
    for (const c of o.checks ?? []) {
      if ("counter" in c) {
        check(where, c.counter);
      }
    }
    for (const c of o.changes ?? []) {
      if ("counter" in c) {
        check(where, c.counter);
      }
    }
    out.push(...vocabularyProblems(data, where, o.checks, o.changes));
  }
  for (const k of data.events.perks) {
    check(`events/perks/${k.name}`, k.counter);
  }
  return out;
}

/**
 * What the shared vocabulary's conditions and effects name beyond items and skills (those are
 * references, `referencesOf`): classes, factions and quests must be the world's. Counters are
 * checked by the caller for offerings, and here for quests (`counters: true`).
 */
export function vocabularyProblems(
  data: ContentData,
  where: string,
  conds: readonly Condition[] | undefined,
  effects: readonly Effect[] | undefined,
  counters = false,
): ContentProblem[] {
  const out: ContentProblem[] = [];
  const codes = new Set(data.classes.classes.map((k) => k.code));
  const factions = new Set(data.social.factions.map((f) => f.key.toLowerCase()));
  const quests = new Set((data.authoredQuests?.quests ?? []).map((q) => q.id));
  const counterNames = new Set(data.events.counters.map((c) => c.name.toLowerCase()));
  const say = (message: string) => out.push({ where, message });
  const counter = (name: string) => {
    if (counters && !counterNames.has(name.toLowerCase())) {
      say(
        `names the counter ${name}, which is not a counter: add it on the World Events page's Counters tab or pick one there`,
      );
    }
  };
  const faction = (key: string) => {
    if (!factions.has(key.toLowerCase())) {
      say(
        `names the faction ${key}, which is not a faction: pick one from the Community page's Factions tab`,
      );
    }
  };
  for (const c of conds ?? []) {
    if ("counter" in c) {
      counter(c.counter);
      // A range no value of the counter can ever be in.
      const row = data.events.counters.find(
        (k) => k.name.toLowerCase() === c.counter.toLowerCase(),
      );
      const lo = c.atLeast ?? Number.NEGATIVE_INFINITY;
      const hi = c.atMost ?? Number.POSITIVE_INFINITY;
      if (lo > hi || (row && (lo > row.max || hi < row.min))) {
        say(
          `needs ${c.counter} between ${c.atLeast ?? "anything"} and ${c.atMost ?? "anything"}, which it can never be${row ? ` (it stays between ${row.min} and ${row.max})` : ""}`,
        );
      }
    } else if ("classes" in c) {
      const unknown = c.classes.filter((k) => !codes.has(k));
      if (unknown.length > 0) {
        say(
          `needs class ${unknown.join(", ")}, which is not a class: pick from the Classes tab's list`,
        );
      }
    } else if ("faction" in c) {
      faction(c.faction);
    } else if ("questDone" in c || "questNotDone" in c) {
      const id = "questDone" in c ? c.questDone : c.questNotDone;
      if (!quests.has(id)) {
        say(`names the quest ${id}, which is not a quest: pick one from the Quests page`);
      }
    }
  }
  for (const e of effects ?? []) {
    if ("counter" in e) {
      counter(e.counter);
    } else if ("faction" in e) {
      faction(e.faction);
    } else if ("skill" in e && "xp" in e) {
      // Skill XP moves only a skill that levels by XP; a missing skill is a reference's to name.
      const row = data.classes.skills.find((k) => skillNorm(k.skill) === skillNorm(e.skill));
      if (row && row.progression?.model !== "xp") {
        say(
          `gives ${e.skill} XP, but ${e.skill} levels by chance, so XP does nothing: give skill levels instead, or make it an XP skill on the Skills & Classes page`,
        );
      }
    }
  }
  return out;
}

/**
 * Authored quests: everything each names must be the world's (classes, factions, counters and
 * quests here; NPCs, monsters, items and skills as references), the quest-only drops must be for an
 * item it collects, and the prerequisites must leave a way in: a loop of quests each needing the
 * next finished, or a quest needing a quest both finished and not finished, is an error.
 */
export function authoredQuestProblems(data: ContentData): ContentProblem[] {
  const out: ContentProblem[] = [];
  const quests = data.authoredQuests?.quests ?? [];
  const seen = new Set<string>();
  for (const q of quests) {
    const where = `authoredQuests/quests/${q.id}`;
    if (seen.has(q.id)) {
      out.push({ where, message: `two quests share the id ${q.id}` });
    }
    seen.add(q.id);
    out.push(
      ...vocabularyProblems(
        data,
        where,
        q.requires,
        [...(q.rewards ?? []), ...(q.choose ?? [])],
        true,
      ),
    );
    out.push(...questReachProblems(data, where, q));
  }
  for (const p of questGraphProblems(quests)) {
    out.push({ where: `authoredQuests/quests/${p.quest}`, message: p.message });
  }
  return out;
}

/**
 * What makes one quest impossible beyond its references: an NPC it needs no click can reach (a
 * species that is never clickable or only names itself), two faction memberships at once, or a
 * gather objective no gathering spot can count (a skill no node trains and that is not fishing, or a
 * tile no node of that skill sits on).
 */
function questReachProblems(
  data: ContentData,
  where: string,
  q: ContentData["authoredQuests"]["quests"][number],
): ContentProblem[] {
  const out: ContentProblem[] = [];
  const say = (message: string) => out.push({ where, message });
  const monsters = compileDefinitions(data).monsters.monsters;
  const unreachable = (name: string) => {
    const sp = monsters.find((m) => lingoEq(m.name, name.trim()));
    return (
      sp?.flags?.unclickable === true ||
      data.monsters.rules.namesSelf.some((r) => ruleMatches(name.trim(), r))
    );
  };
  const npcs: [string, string][] = [
    ["given by", q.giver],
    ["turned in to", q.turnIn ?? q.giver],
    ...q.objectives.flatMap((o): [string, string][] =>
      "speak" in o ? [["spoken to", o.speak]] : [],
    ),
  ];
  for (const [how, name] of npcs) {
    if (unreachable(name)) {
      say(`is ${how} ${name}, whom no player can click to open its window: pick another NPC`);
    }
  }
  const factions = new Set(
    (q.requires ?? []).flatMap((c) => ("faction" in c ? [c.faction.trim().toLowerCase()] : [])),
  );
  if (factions.size > 1) {
    say(
      `needs membership of ${[...factions].join(" and ")} at once, and a character is in one faction: no character can ever be offered it`,
    );
  }
  const fishing = data.bindings.skills.fishing;
  for (const o of q.objectives) {
    if (!("gather" in o)) {
      continue;
    }
    const nodes = data.gather.harvest.filter((n) => skillNorm(n.skill) === skillNorm(o.gather));
    const fishes = fishing !== undefined && skillNorm(fishing) === skillNorm(o.gather);
    if (nodes.length === 0 && !fishes) {
      say(`asks to gather with ${o.gather}, which no gathering spot trains: it can never be met`);
    } else if (o.tile !== undefined && !fishes && !nodes.some((n) => n.tile === o.tile)) {
      say(
        `asks to gather with ${o.gather} on tile ${o.tile}, where no ${o.gather} spot is: it can never be met`,
      );
    }
  }
  return out;
}

export function checkStore(
  next: ContentData,
  published: ContentData,
  packKeys: Parameters<typeof keyProblems>[1],
  npcSaves: readonly NpcSave[] = [],
): ContentProblem[] {
  const schema = schemaProblems(next);
  if (schema.length > 0) {
    return schema;
  }
  return [
    ...keyProblems(next, packKeys),
    ...definitionProblems(next),
    ...monsterProblems(next),
    ...skillProblems(next, published),
    ...progressionProblems(next),
    ...vehicleProblems(next),
    ...recipeProblems(next),
    ...classGearProblems(next),
    ...classProblems(next),
    ...eventProblems(next),
    ...authoredQuestProblems(next),
    ...referenceProblems(withNpcSaves(next, npcSaves), withNpcSaves(published, npcSaves)),
  ];
}
