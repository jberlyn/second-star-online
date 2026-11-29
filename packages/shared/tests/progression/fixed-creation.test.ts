/**
 * A world that makes every new character from one template (`classes.json` `creation.fixed`): the
 * class and stats are the template's whatever the player sent, every skill starts at its level,
 * and the starting bag and gold are given as for anyone. Classic leaves it out.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";
import { DATASET_SCHEMAS } from "@secondstaronline/data/schema";

import { buildContentStore, type ContentData, installContent } from "../../src/content/store.ts";
import {
  type CreationChoice,
  creationChoice,
  creationError,
  fixedCreation,
  startingCharacter,
} from "../../src/rules/progression/creation.ts";

const TEMPLATE = {
  classCode: 1,
  stats: { str: 20, sta: 1, dex: 20, int: 13, wis: 1 },
  skills: 1,
};

function withTemplate(fixed: NonNullable<ContentData["classes"]["creation"]["fixed"]>): void {
  const d = structuredClone(classicData) as ContentData;
  d.classes.creation.fixed = fixed;
  installContent(buildContentStore(d));
}

afterEach(() => installContent(buildContentStore(classicData as ContentData)));

/** A Ranger with stats that break every rule of the screen. */
const sent: CreationChoice = {
  name: "Robin",
  sex: 1,
  head: 1,
  classCode: 3,
  str: 99,
  sta: 0,
  int: 0,
  wis: 0,
  dex: 0,
};

describe("creation from a template (creation.fixed)", () => {
  test("Classic leaves it out: the player's class and stats are checked and kept", () => {
    expect(fixedCreation()).toBeNull();
    expect(creationError(sent)).not.toBeNull();
    const ok = { ...sent, str: 20, sta: 3, dex: 15, int: 16, wis: 1 };
    expect(creationError(ok)).toBeNull();
    expect(startingCharacter(ok).classCode).toBe(3);
  });

  test("the template's class and stats replace what was sent, which is not checked", () => {
    withTemplate(TEMPLATE);
    expect(creationError(sent)).toBeNull();
    expect(creationChoice(sent)).toMatchObject({ classCode: 1, ...TEMPLATE.stats, name: "Robin" });
    const c = startingCharacter(sent);
    expect(c.classCode).toBe(1);
    expect(c.stats).toEqual({ str: 20, sta: 1, int: 13, wis: 1, dex: 20 });
    // Every skill at the template's level, the Fighter's Slash and Thrust too.
    expect(c.skills.every((s) => s === 1)).toBe(true);
    expect(c.skills).toHaveLength(classicData.classes.skills.length);
    // The name, sex and head are still the player's, and still checked.
    expect([c.name, c.sex, c.head]).toEqual(["Robin", 1, 1]);
    expect(creationError({ ...sent, name: "R2D2" })).not.toBeNull();
    expect(creationError({ ...sent, head: 2 })).toBe("That head is not available.");
  });

  test("the starting bag and gold are the world's, as for anyone", () => {
    withTemplate(TEMPLATE);
    const c = startingCharacter(sent);
    expect(c.gold).toBe(classicData.classes.creation.otherFields.gold);
    expect(c.bag).toEqual(classicData.bindings.start.bag.map((l) => ({ ...l })));
  });

  test("with no skill level the start class's skills apply", () => {
    withTemplate({ classCode: 1, stats: TEMPLATE.stats });
    const c = startingCharacter(sent);
    const slash = classicData.classes.skills.findIndex((s) => s.skill === "Slash");
    expect(c.skills[slash]).toBe(20);
  });

  test("the template's class must be a start class", () => {
    const d = structuredClone(classicData.classes);
    d.creation.fixed = { ...TEMPLATE, classCode: 9999 };
    expect(DATASET_SCHEMAS.classes.safeParse(d).success).toBe(false);
    d.creation.fixed = TEMPLATE;
    expect(DATASET_SCHEMAS.classes.safeParse(d).success).toBe(true);
  });
});
