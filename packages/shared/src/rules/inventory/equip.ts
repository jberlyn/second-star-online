/**
 * Equip and use. The client-side gates of the original run on the server here, in the original
 * order with case-insensitive substring or exact matching; the ordered tables' quirks are kept.
 */
import type { EquipSlot } from "@secondstaronline/data";

import { type ContentStore, content, onContent } from "../../content/store.ts";
import type { Equipment } from "../core/fighter.ts";
import { withoutId } from "../core/fixtures.ts";
import { lingoEq, type Rng } from "../core/lingo.ts";
import { anyMatch, lastMatch, ruleMatches } from "../core/patterns.ts";
import { classListWords, firstUnmet, type Qualifications } from "../core/requirements.ts";
import { clampHunger } from "../progression/progression.ts";
import { behaviourName, hasBehaviour } from "./behaviours.ts";

let R: ContentStore["itemRules"];

/** The strength requirement: 0 unless a rule matches, last match wins. */
export function strengthRequirement(name: string): number {
  return lastMatch(R.equip.strength, name)?.strength ?? 0;
}

/**
 * What an item needs before it can be equipped or used (`item-rules.json` `requires`): the refusal
 * for the first matching row of that kind the player does not meet, or null.
 */
export function itemRequirementRefusal(
  name: string,
  on: "equip" | "use",
  who: Qualifications,
): string | null {
  // As the behaviours do, without its `#id` or `+N` ending: a masterwork needs what its item needs.
  const base = behaviourName(name);
  const rows = R.requires.filter((r) => r.on === on && ruleMatches(base, r));
  return firstUnmet(rows, who, on);
}

/**
 * The classes (by code) that may equip an item (`equip.classes`, last match wins), or null for any.
 * Tested without its `#id` or `+N` ending: a masterwork is worn by whoever may wear its item.
 */
export function equipClasses(name: string): number[] | null {
  return lastMatch(R.equip.classes ?? [], behaviourName(name))?.classes ?? null;
}

/** "Only a Ranger or an Archer can equip this.": the classes by their names, in the list's order. */
export function classesText(codes: readonly number[]): string {
  return `Only ${classListWords(codes)} can equip this.`;
}

/** The equip type: "No" unless a rule matches, last match wins. */
export function equipSlotFor(name: string): EquipSlot | "No" {
  return lastMatch(R.equip.slots, name)?.slot ?? "No";
}

/** The button the item menu shows in place of Equip (last wins). */
export type MenuAction = "Equip" | "Cook" | "Mix" | "Build" | "Smith" | "Storage";

export function menuAction(name: string): MenuAction {
  // Tested without a carried container's `#id`: `Crate#12` has the Crate's menu.
  return lastMatch(R.menu, withoutId(name))?.action ?? "Equip";
}

export const EQUIP_TEXT = {
  weak: "You are not strong enough to equip this!",
  twoHandedHeld:
    "You are currently equipped with a 2-handed weapon, you must remove it first in order to equip this.",
  shieldHeld: "This is a 2-handed weapon, you cannot have a shield equipped to wield this.",
  cannot: (name: string) => `You cannot equip the ${name}.`,
  vile: "You are not vile enough to equip this!",
  /** A swap whose worn item has nowhere to go in the bag. */
  swapFull: "You are carrying too much to swap this for what you're wearing!",
  /** `flinv`. */
  full: "You are carrying too much to unequip this!",
  /** remEQ when the slot no longer holds it. */
  already: "You've already unequipped this!.",
} as const;

export type EquipCheck = { ok: true; slot: EquipSlot } | { ok: false; text: string };

/**
 * The client's equip gates in order. An occupied slot is no refusal: the server swaps the worn item
 * back into the bag (1.6's server refused with "You have to remove the current item you're wearing
 * to equip this!"). Content's `equip.classes` and `requires` rows come after 1.6's gates (SSO
 * additions; Classic has none), so a refusal 1.6 gave is never hidden behind one.
 */
export function checkEquip(
  name: string,
  who: { str: number; wanted: boolean; equip: Equipment; classCode: number } & Qualifications,
): EquipCheck {
  if (who.str < strengthRequirement(name)) {
    return { ok: false, text: EQUIP_TEXT.weak };
  }
  const slot = equipSlotFor(name);
  const twoHanded = R.equip.twoHanded.some((r) => ruleMatches(name, r));
  if (slot === "RightHand" && R.equip.twoHanded.some((r) => ruleMatches(who.equip.weapon, r))) {
    return { ok: false, text: EQUIP_TEXT.twoHandedHeld };
  }
  if (twoHanded && !lingoEq(who.equip.offHand, "NOTHING")) {
    return { ok: false, text: EQUIP_TEXT.shieldHeld };
  }
  if (slot === "No") {
    return { ok: false, text: EQUIP_TEXT.cannot(name) };
  }
  if (!who.wanted && ruleMatches(name, R.equip.murder)) {
    return { ok: false, text: EQUIP_TEXT.vile };
  }
  const classes = equipClasses(name);
  if (classes !== null && !classes.includes(who.classCode)) {
    return { ok: false, text: classesText(classes) };
  }
  const needs = itemRequirementRefusal(name, "equip", who);
  if (needs !== null) {
    return { ok: false, text: needs };
  }
  return { ok: true, slot };
}

// ---- use ---------------------------------------------------------------------------------

export const USE_TEXT = {
  cannot: (name: string) => `You cannot use the ${name}.`,
  stuffed: "You're stuffed!",
  argon: "The power of argon flows through your body.",
  argonEnds: "You no longer feel the power of Argon helping you in battle.",
} as const;

/**
 * Items whose use is handled before the usable list, or does nothing and says nothing. Books are
 * read by the spell-learning system. The names are
 * `use.silent` in content/item-rules.json. "Map" stays in it: no item has "Map" in its name, so the
 * Use text ("You open up the map and read it...") can never show and nothing is built for it.
 */
export function useDeferred(name: string): boolean {
  return anyMatch(R.use.silent, name);
}

export interface UseOutcome {
  /** One unit is consumed (the item removal). */
  consume: boolean;
  /** Chat lines, in order. */
  lines: string[];
  hp: number;
  sp: number;
  hunger: number;
  /** Purple Potion: the attack bonus flag set, the attack counter up 400. */
  argon: boolean;
}

/**
 * Hunger at or above this is stuffed: "You're stuffed!", and the item is kept. The balance row
 * `hunger.stuffed` (1.6: 35,000).
 */
export function stuffedHunger(): number {
  return content().balance.hunger.stuffed;
}

/**
 * Whether a stuffed player is refused the item. An item on `use.whenFull` (an item definition's
 * "Can be used when full") never is. Otherwise the balance row's `hunger.stuffedRefuses`: `all`
 * (1.6) refuses every usable item, healing potions too; `food` only an item whose use can raise
 * hunger (in Classic, potions raise it too); `none` nothing. An item whose use only lowers hunger is never
 * refused: it is what a stuffed player needs.
 */
export function stuffedRefuses(name: string): boolean {
  if (anyMatch(R.use.whenFull ?? [], name)) {
    return false;
  }
  const hunger = R.use.effects.filter((r) => r.stat === "Hunger" && ruleMatches(name, r));
  const raises = hunger.some((r) => r.flat + (r.randomN && r.randomN > 0 ? r.randomN : 0) > 0);
  const lowers = hunger.some((r) => r.flat < 0);
  if (lowers && !raises) {
    return false;
  }
  const refuses = content().balance.hunger.stuffedRefuses;
  return refuses === "all" || (refuses === "food" && raises);
}

/**
 * The use handler from the whitelist on, for one item. `v` is HP/SP/Hunger and their caps; the
 * result is the new values. Every `random` of the effect rows is drawn in source order. A player
 * who is already stuffed is refused and keeps the item (1.6 used it up for nothing, and also said
 * "You're stuffed!" on the bite that filled you), unless being stuffed doesn't refuse it
 * (`stuffedRefuses`). An effect row may raise or lower hunger; hunger stays from 0 to the balance
 * row's `hunger.max` (`clampHunger`).
 */
export function useItem(
  name: string,
  v: { hp: number; hpMax: number; sp: number; spMax: number; hunger: number },
  rng: Rng,
): UseOutcome {
  const out: UseOutcome = {
    consume: false,
    lines: [],
    hp: v.hp,
    sp: v.sp,
    hunger: v.hunger,
    argon: false,
  };
  if (!R.use.usable.some((r) => ruleMatches(name, r))) {
    const refusal = lastMatch(R.use.refusals, name);
    if (refusal) {
      out.lines.push(refusal.text);
      return out;
    }
    out.lines.push(USE_TEXT.cannot(name.includes("#") ? name.slice(0, name.indexOf("#")) : name));
    return out;
  }
  if (out.hunger >= stuffedHunger() && stuffedRefuses(name)) {
    out.lines.push(USE_TEXT.stuffed);
    return out;
  }
  const effects = R.use.effects.filter((r) => ruleMatches(name, r));
  // The balance row's `hunger.healBelow`: at or above it, the HP and SP rows are skipped (no draw).
  const healBelow = content().balance.hunger.healBelow;
  const heals = healBelow === undefined || v.hunger < healBelow;
  // HP and SP rows, then the hunger rows.
  for (const r of effects.filter((e) => e.stat !== "Hunger" && heals)) {
    const add = r.flat + (r.randomN ? rng.random(r.randomN) : 0);
    if (r.stat === "HP") {
      out.hp += add;
    } else {
      out.sp += add;
    }
  }
  for (const r of effects.filter((e) => e.stat === "Hunger")) {
    out.hunger += r.flat + (r.randomN ? rng.random(r.randomN) : 0);
  }
  out.hp = Math.min(out.hp, v.hpMax);
  out.sp = Math.min(out.sp, v.spMax);
  out.hunger = clampHunger(out.hunger);
  // The eat/drink line, last match wins; a potion's is "You drink the <name>."
  const msg = lastMatch(
    // The book rows (in Classic, those whose pattern holds "Book") are the read lines, not a meal's.
    R.use.messages.filter((m) => !(m.read ?? hasBehaviour(m.pattern, "book"))),
    name,
  );
  let text = msg ? msg.text.replace('" & SelInventory & "', name) : null;
  // With Argon's Fist set to last 0 frames (the balance row) the potion is just a drink.
  if (hasBehaviour(name, "argonsFist") && content().balance.buffs.argonFrames > 0) {
    // The Argon line once (1.6 printed it twice).
    out.argon = true;
    text = USE_TEXT.argon;
  }
  if (text !== null) {
    out.lines.push(text);
  }
  // `hunger.fullText`: a meal that leaves hunger where food no longer heals says so.
  const fullText = content().balance.hunger.fullText;
  if (
    fullText !== undefined &&
    healBelow !== undefined &&
    out.hunger >= healBelow &&
    effects.some((e) => e.stat === "Hunger")
  ) {
    out.lines.push(fullText);
  }
  out.consume = true;
  return out;
}

onContent((c) => {
  R = c.itemRules;
  // The data's choices are exactly the buttons (a mismatch is a type error).
  R.menu satisfies readonly { action: Exclude<MenuAction, "Equip"> }[];
});
