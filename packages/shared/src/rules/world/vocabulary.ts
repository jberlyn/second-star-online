/**
 * The conditions and effects content shares (`vocabulary.ts` in the data schema): what world-event
 * offerings check and change, and what authored quests require and reward. Pure: the server hands
 * in what a condition reads and makes the effects a plan returns.
 *
 * - A condition holds or not for a character (its level, skills, class, faction, finished quests)
 *   and the world's counters; one that fails says its `refusal`, else the engine's line.
 * - Effects are planned on copies first (`planEffects`): the bag and purse after every item and
 *   gold effect, the counters after every counter change. A plan that cannot be made (no room in
 *   the bag) makes nothing, so an effect list is all or none.
 */
import type { Condition, Effect } from "@secondstaronline/data";

import { content } from "../../content/store.ts";
import { skillDisplay, skillValue } from "../core/fighter.ts";
import { lingoEq, type Rng } from "../core/lingo.ts";
import { classListWords } from "../core/requirements.ts";
import { type Bag, invAdd, isUniqueContainer, itemLabel } from "../inventory/inventory.ts";
import { factionByKey, PARDON_EFFECT_LINE, sameFaction } from "../social/factions.ts";
import { addToCounter, type Counters, counterValue, inClasses } from "./events.ts";

/** What a condition reads of a character and the world. */
export interface ConditionSubject {
  level: number;
  /** Skill values by the content's skill index. */
  skills: readonly number[];
  classCode: number | undefined;
  /** The faction the character is in, by key, or null. */
  faction: string | null;
  counters: Counters;
  /** The character has finished this quest at least once. */
  questDone(id: string): boolean;
}

/** The kind of a condition, by the field only it has. */
export type ConditionKind =
  | "counter"
  | "level"
  | "skill"
  | "questDone"
  | "questNotDone"
  | "classes"
  | "faction";

export function conditionKind(c: Condition): ConditionKind {
  if ("counter" in c) {
    return "counter";
  }
  if ("level" in c) {
    return "level";
  }
  if ("skill" in c) {
    return "skill";
  }
  if ("questDone" in c) {
    return "questDone";
  }
  if ("questNotDone" in c) {
    return "questNotDone";
  }
  if ("classes" in c) {
    return "classes";
  }
  return "faction";
}

/**
 * Whether `c` holds for `s`. A counter within its bounds; the level or a skill (0 for a skill the
 * world lacks) at least the value; a quest finished; a quest not finished (two branches that each
 * name the other are a choice of one: a quest's not-finished conditions are tested again when it is
 * turned in, so finishing one shuts the other); a class or one inheriting it; the faction (case
 * ignored).
 */
export function conditionMet(c: Condition, s: ConditionSubject): boolean {
  if ("counter" in c) {
    const v = counterValue(s.counters, c.counter);
    return !(
      (c.atLeast !== undefined && v < c.atLeast) ||
      (c.atMost !== undefined && v > c.atMost)
    );
  }
  if ("level" in c) {
    return s.level >= c.level;
  }
  if ("skill" in c) {
    return skillValue(s.skills, c.skill) >= c.atLeast;
  }
  if ("questDone" in c) {
    return s.questDone(c.questDone);
  }
  if ("questNotDone" in c) {
    return !s.questDone(c.questNotDone);
  }
  if ("classes" in c) {
    return inClasses(s.classCode, c.classes);
  }
  return sameFaction(s.faction, c.faction);
}

/** The engine's refusal for a failed condition that sets none (offerings say this). */
export const CONDITION_REFUSAL = "Nothing happens.";

/** What a failed condition says: its own `refusal`, else `CONDITION_REFUSAL`. */
export function conditionRefusal(c: Condition): string {
  return c.refusal ?? CONDITION_REFUSAL;
}

/** The first condition of `conds` that does not hold, in order, or null when all do. */
export function firstUnmetCondition(
  conds: readonly Condition[] | undefined,
  s: ConditionSubject,
): Condition | null {
  for (const c of conds ?? []) {
    if (!conditionMet(c, s)) {
      return c;
    }
  }
  return null;
}

/** The name players see for a quest id: its title, else the id. */
function questTitle(id: string): string {
  return content().quest(id)?.name ?? id;
}

/** A condition in plain words ("Level 10", "Mining 30", "Finished Wolf Trouble"). */
export function conditionText(c: Condition): string {
  if ("counter" in c) {
    if (c.atLeast !== undefined && c.atMost !== undefined) {
      return `${c.counter} between ${c.atLeast} and ${c.atMost}`;
    }
    return c.atLeast !== undefined
      ? `${c.counter} at least ${c.atLeast}`
      : `${c.counter} at most ${c.atMost}`;
  }
  if ("level" in c) {
    return `Level ${c.level}`;
  }
  if ("skill" in c) {
    return `${skillDisplay(c.skill)} ${c.atLeast}`;
  }
  if ("questDone" in c) {
    return `Finished ${questTitle(c.questDone)}`;
  }
  if ("questNotDone" in c) {
    return `Not finished ${questTitle(c.questNotDone)}`;
  }
  if ("classes" in c) {
    return `Is ${classListWords(c.classes)}`;
  }
  return `In the ${factionByKey(c.faction)?.name ?? c.faction} faction`;
}

/** The kind of an effect, by the fields only it has. */
export type EffectKind =
  | "counter"
  | "item"
  | "gold"
  | "xp"
  | "skillXp"
  | "skillLevels"
  | "faction"
  | "warp"
  | "pardon";

/** `n` of something as players read it: "Ale" for one, "2 x Ale" for more. */
export function countedText(n: number, label: string): string {
  return n === 1 ? label : `${n} x ${label}`;
}

export function effectKind(e: Effect): EffectKind {
  if ("counter" in e) {
    return "counter";
  }
  if ("item" in e) {
    return "item";
  }
  if ("gold" in e) {
    return "gold";
  }
  if ("warp" in e) {
    return "warp";
  }
  if ("pardon" in e) {
    return "pardon";
  }
  if ("levels" in e) {
    return "skillLevels";
  }
  if ("skill" in e) {
    return "skillXp";
  }
  if ("xp" in e) {
    return "xp";
  }
  return "faction";
}

/** An effect in plain words ("3 x Wolf Pelt", "50 gold", "200 XP", "Mining 40 XP", "Mining +2"). */
export function effectText(e: Effect): string {
  if ("counter" in e) {
    return `${e.counter} ${e.add > 0 ? "+" : ""}${e.add}`;
  }
  if ("item" in e) {
    return countedText(e.qty ?? 1, itemLabel(e.item));
  }
  if ("gold" in e) {
    return `${e.gold} gold`;
  }
  if ("warp" in e) {
    return `A journey to ${e.warp}`;
  }
  if ("pardon" in e) {
    return "A pardon for murder";
  }
  if ("levels" in e) {
    return `${skillDisplay(e.skill)} +${e.levels} ${e.levels === 1 ? "level" : "levels"}`;
  }
  if ("skill" in e) {
    return `${skillDisplay(e.skill)} ${e.xp} XP`;
  }
  if ("xp" in e) {
    return `${e.xp} XP`;
  }
  return `Joins the ${factionByKey(e.faction)?.name ?? e.faction} faction`;
}

/** What the server makes for a planned effect list, once the plan stands. */
export interface EffectPlan {
  /** The bag and purse after every item and gold effect. */
  bag: Bag;
  gold: number;
  /** The counters after every counter change (unchanged when none). */
  counters: Record<string, number>;
  countersChanged: boolean;
  /** Experience to add, in order. */
  xp: number[];
  /** Skill experience to add: the skill's key as content writes it, and the XP. */
  skillXp: { skill: string; xp: number }[];
  /** Skill levels to add (up to each skill's cap). */
  skillLevels: { skill: string; levels: number }[];
  /** The faction to join, by its key as content spells it, or null. */
  faction: string | null;
  /** Where to move the character, the last warp in the list, or null. */
  warp: { map: string; x: number; y: number } | null;
  /** A pardon for murder: the line to say (the last pardon's), or null for none. */
  pardon: string | null;
  /** The items added, as players see them, for the player's message. */
  added: { item: string; qty: number }[];
}

export type PlanResult = { ok: true; plan: EffectPlan } | { ok: false; reason: "bagFull" };

/**
 * Plans `effects` on copies of `inv` (bag and gold) and `counters`: items are added as `invAdd`
 * adds them (a stack by exact name, else the lowest empty line; a container gets its `#id`, drawn
 * from `rng`); one with no room fails the whole plan, so nothing is made. Counter changes stop at
 * their bounds. `taken` names a container id already in use.
 */
export function planEffects(
  effects: readonly Effect[],
  inv: { bag: Bag; gold: number },
  counters: Counters,
  rng: Rng,
  taken?: (item: string) => boolean,
): PlanResult {
  const work = { bag: inv.bag.map((l) => (l ? { ...l } : null)), gold: inv.gold };
  let next: Record<string, number> = { ...counters };
  let changed = false;
  const plan: EffectPlan = {
    bag: work.bag,
    gold: work.gold,
    counters: next,
    countersChanged: false,
    xp: [],
    skillXp: [],
    skillLevels: [],
    faction: null,
    warp: null,
    pardon: null,
    added: [],
  };
  for (const e of effects) {
    if ("counter" in e) {
      next = addToCounter(next, e.counter, e.add);
      changed = true;
    } else if ("item" in e) {
      const qty = e.qty ?? 1;
      // A container gets an `#id` of its own for each one given, never one shared by a stack: each
      // opens its own storage. An id this plan already gave out counts as taken.
      const each = isUniqueContainer(e.item);
      for (let n = each ? qty : 1; n > 0; n--) {
        const mine = (name: string) =>
          taken?.(name) === true || work.bag.some((l) => l !== null && lingoEq(l.item, name));
        if (invAdd(work, e.item, each ? 1 : qty, rng, mine).kind === "full") {
          return { ok: false, reason: "bagFull" };
        }
      }
      plan.added.push({ item: itemLabel(e.item), qty });
    } else if ("gold" in e) {
      work.gold += e.gold;
    } else if ("warp" in e) {
      plan.warp = { map: e.warp, x: e.x, y: e.y };
    } else if ("pardon" in e) {
      plan.pardon = e.text ?? PARDON_EFFECT_LINE;
    } else if ("levels" in e) {
      plan.skillLevels.push({ skill: e.skill, levels: e.levels });
    } else if ("skill" in e) {
      plan.skillXp.push({ skill: e.skill, xp: e.xp });
    } else if ("xp" in e) {
      plan.xp.push(e.xp);
    } else {
      plan.faction = factionByKey(e.faction)?.key ?? e.faction;
    }
  }
  plan.bag = work.bag;
  plan.gold = work.gold;
  plan.counters = next;
  plan.countersChanged = changed && JSON.stringify(next) !== JSON.stringify({ ...counters });
  return { ok: true, plan };
}

/** Whether `name` is the skill key `key` names (case ignored). */
export function sameSkill(name: string, key: string): boolean {
  return lingoEq(name.trim(), key.trim());
}
