/**
 * The shared effects (`rules/world/vocabulary.ts`) made on the server, for authored quests'
 * rewards and world-event offerings' changes: a plan worked out on copies is made all at once.
 */
import {
  addXp,
  advancedLines,
  CHAT_COLOR,
  checkLevelUp,
  type EffectPlan,
  findSkillIndex,
  LEVEL_UP_TEXT,
  QUEST_TEXT,
} from "@secondstaronline/shared";

import { fighterOf } from "../monsters/attack.ts";
import { joinByEffect } from "../social/factions.ts";
import type { Outgoing, Player, World } from "./world.ts";

const say = (p: Player, text: string): Outgoing => ({
  to: p.id,
  msg: { t: "chat", text, color: CHAT_COLOR.normal },
});

/** Puts a planned bag into `p`'s bag in place (the bag array is shared with the save). */
function setBag(p: Player, bag: readonly (typeof p.char.bag)[number][]): void {
  for (let i = 0; i < p.char.bag.length; i++) {
    p.char.bag[i] = bag[i] ?? null;
  }
}

/**
 * Makes a plan that stands (`planEffects`): the bag and purse it worked out, the counters, XP (and
 * the level-ups it brings), skill XP and a faction to join. Returns the lines for the player. A
 * warp is the caller's, made last.
 */
export function makeEffects(world: World, p: Player, plan: EffectPlan): Outgoing[] {
  const out: Outgoing[] = [];
  setBag(p, plan.bag);
  if (plan.gold !== p.char.gold) {
    out.push(say(p, QUEST_TEXT.gold(plan.gold - p.char.gold)));
    p.char.gold = plan.gold;
  }
  p.invDirty = true;
  if (plan.added.length > 0) {
    out.push(
      say(
        p,
        QUEST_TEXT.received(
          plan.added.map((a) => (a.qty === 1 ? a.item : `${a.qty} ${a.item}`)).join(", "),
        ),
      ),
    );
  }
  if (plan.countersChanged) {
    world.counters = plan.counters;
    world.countersDirty = true;
  }
  const v = p.char.vitals;
  for (const xp of plan.xp) {
    v.exp += xp;
    p.vitalsDirty = true;
    out.push(say(p, QUEST_TEXT.xp(xp)));
  }
  for (let n = plan.xp.length > 0 ? checkLevelUp(v, p.char.classCode) : 0; n > 0; n--) {
    out.push(say(p, LEVEL_UP_TEXT));
  }
  for (const s of plan.skillXp) {
    const i = findSkillIndex(s.skill);
    if (i === undefined) {
      continue;
    }
    const gained = addXp(fighterOf(p), i, s.xp);
    out.push(...advancedLines(i, gained).map((l) => say(p, l)));
    p.vitalsDirty = true;
  }
  if (plan.faction !== null) {
    const line = joinByEffect(world, p, plan.faction);
    if (line) {
      out.push(say(p, line));
    }
  }
  return out;
}
