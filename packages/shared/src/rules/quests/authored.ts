/**
 * Authored quests (the `authoredQuests` dataset): each character's quest log, which quests an NPC
 * offers it, progress on objectives, the turn-in's checks, quest-bound items and how a log follows
 * a publish that edited the quests. Pure: the server keeps the logs, saves them and makes the
 * rewards (`planEffects`).
 *
 * Classic's 40 shared quest lines (`rules/economy/quests.ts`) are a different thing and untouched.
 *
 * - An NPC offers a quest it gives when the character is not on it, may take it (never finished, or
 *   repeatable and past its cooldown) and meets every prerequisite. Prerequisites are read only
 *   when offering and accepting, so changing them never touches a character already on the quest
 *   or finished with it.
 * - Kill, gather and speak objectives count as they happen; a collect objective is what the bag
 *   holds now. Progress is kept by objective id.
 * - Turning in re-checks every objective; the server then plans the rewards on copies and makes
 *   them, all or nothing.
 */
import type { AuthoredQuest, QuestObjective } from "@secondstaronline/data";

import { content, onContent } from "../../content/store.ts";
import { type Equipment, NOTHING, skillDisplay } from "../core/fighter.ts";
import { lingoEq } from "../core/lingo.ts";
import { type Bag, displayName, itemLabel, monsterLabel } from "../inventory/inventory.ts";
import {
  type ConditionSubject,
  conditionText,
  effectText,
  firstUnmetCondition,
  sameSkill,
} from "../world/vocabulary.ts";

/** A quest a character is on: its id, progress by objective id, and when it was accepted. */
export interface ActiveQuest {
  quest: string;
  /** Kills, gathers or 1 for a speak, by objective id. A collect objective keeps none. */
  counts: Record<string, number>;
  /** Wall-clock milliseconds. */
  startedAt: number;
}

/** A quest a character has finished: how often, and when last (wall-clock milliseconds). */
export interface QuestRecord {
  quest: string;
  times: number;
  lastAt: number;
}

/** A character's quests: those in hand and those finished (kept even once the quest is deleted). */
export interface QuestLog {
  active: ActiveQuest[];
  done: QuestRecord[];
}

export function newQuestLog(): QuestLog {
  return { active: [], done: [] };
}

/** The active-quest cap when the server sets none. */
export const QUEST_ACTIVE_MAX_DEFAULT = 25;

export const HOUR_MS = 3_600_000;

export function activeQuest(log: QuestLog, id: string): ActiveQuest | undefined {
  return log.active.find((a) => a.quest === id);
}

export function questRecord(log: QuestLog, id: string): QuestRecord | undefined {
  return log.done.find((d) => d.quest === id);
}

/** What the conditions read of a log: finished, and in hand. */
export function logSubject(log: QuestLog): Pick<ConditionSubject, "questDone"> {
  return {
    questDone: (id) => questRecord(log, id) !== undefined,
  };
}

/**
 * Where a quest stands for a character:
 * - `active`: in hand;
 * - `done`: finished, and done once;
 * - `cooldown`: finished, repeatable, and its hours since are not up;
 * - `locked`: a prerequisite fails (`unmet` names it);
 * - `available`: it may be accepted.
 */
export type QuestStanding =
  | { kind: "active" }
  | { kind: "done" }
  | { kind: "cooldown"; until: number }
  | { kind: "locked"; unmet: string }
  | { kind: "available" };

export function questStanding(
  q: AuthoredQuest,
  log: QuestLog,
  subject: ConditionSubject,
  now: number,
): QuestStanding {
  if (activeQuest(log, q.id)) {
    return { kind: "active" };
  }
  const rec = questRecord(log, q.id);
  if (rec) {
    if (!q.repeat) {
      return { kind: "done" };
    }
    const hours = q.repeat.cooldownHours;
    if (hours !== undefined && now < rec.lastAt + hours * HOUR_MS) {
      return { kind: "cooldown", until: rec.lastAt + hours * HOUR_MS };
    }
  }
  const unmet = firstUnmetCondition(q.requires, subject);
  if (unmet) {
    return { kind: "locked", unmet: conditionText(unmet) };
  }
  return { kind: "available" };
}

/** The NPC who takes the quest back: its `turnIn`, else its giver. */
export function turnInNpc(q: AuthoredQuest): string {
  return q.turnIn ?? q.giver;
}

/** How many an objective needs: its count, or 1 to speak. */
export function objectiveTarget(o: QuestObjective): number {
  return "speak" in o ? 1 : o.count;
}

/**
 * How many of an item key the bag holds: every line whose name (without a `#id`) is the key or the
 * display name it goes by now (case ignored).
 */
export function bagCount(bag: Bag, item: string): number {
  let n = 0;
  for (const l of bag) {
    if (l && sameItem(l.item, item)) {
      n += l.qty;
    }
  }
  return n;
}

function sameItem(stored: string, item: string): boolean {
  const base = displayName(stored).trim();
  return lingoEq(base, item.trim()) || lingoEq(itemLabel(base), item.trim());
}

/**
 * Each objective's progress for a character on its quest, in order, never above what it needs. The
 * collect objectives share the bag as the turn-in takes from it: an objective that takes its items
 * leaves the rest of the stack to the next one naming the same item, so two that each want three
 * pelts show 3/3 and 0/3 with three held, never ready with too few.
 */
export function objectivesHave(q: AuthoredQuest, a: ActiveQuest, bag: Bag): number[] {
  const left = new Map<string, number>();
  return q.objectives.map((o) => {
    if (!("collect" in o)) {
      return Math.min(a.counts[o.id] ?? 0, objectiveTarget(o));
    }
    const key = o.collect.trim().toLowerCase();
    const held = left.get(key) ?? bagCount(bag, o.collect);
    const have = Math.min(held, o.count);
    left.set(key, o.keepsItems === true ? held : held - have);
    return have;
  });
}

/** Whether every objective is met (a quest with none always is). */
export function objectivesMet(q: AuthoredQuest, a: ActiveQuest, bag: Bag): boolean {
  const have = objectivesHave(q, a, bag);
  return q.objectives.every((o, i) => (have[i] ?? 0) >= objectiveTarget(o));
}

/** An objective in plain words ("Kill Wolf", "Bring Wolf Pelt", "Speak to Mira", "Mining"). */
export function objectiveText(o: QuestObjective): string {
  if ("kill" in o) {
    return `Kill ${monsterLabel(o.kill)}`;
  }
  if ("collect" in o) {
    return `Bring ${itemLabel(o.collect)}`;
  }
  if ("speak" in o) {
    return `Speak to ${monsterLabel(o.speak)}`;
  }
  const tile = o.tile ? content().tiles.catalogue.find((t) => t.code === o.tile)?.name : undefined;
  return tile ? `${skillDisplay(o.gather)}: ${tile}` : skillDisplay(o.gather);
}

/** One step of progress made, for the player's message. */
export interface QuestCredit {
  quest: AuthoredQuest;
  objective: QuestObjective;
  have: number;
  need: number;
}

/** Adds 1 (up to what it needs) to each matching counted objective of each quest in hand. */
function credit(
  log: QuestLog,
  matches: (o: QuestObjective) => boolean,
  quest: (id: string) => AuthoredQuest | undefined,
): QuestCredit[] {
  const out: QuestCredit[] = [];
  for (const a of log.active) {
    const q = quest(a.quest);
    if (!q) {
      continue;
    }
    for (const o of q.objectives) {
      if ("collect" in o || !matches(o)) {
        continue;
      }
      const need = objectiveTarget(o);
      const have = a.counts[o.id] ?? 0;
      if (have >= need) {
        continue;
      }
      a.counts[o.id] = have + 1;
      out.push({ quest: q, objective: o, have: have + 1, need });
    }
  }
  return out;
}

const byId = (id: string) => content().quest(id);

/** A kill of species `monster`, credited to its killer: each kill objective naming it moves on. */
export function creditKill(log: QuestLog, monster: string): QuestCredit[] {
  return credit(log, (o) => "kill" in o && lingoEq(o.kill.trim(), monster.trim()), byId);
}

/** A harvest (or a catch) with skill `skill` on layer-2 tile `tile`. */
export function creditGather(log: QuestLog, skill: string, tile: string | null): QuestCredit[] {
  return credit(
    log,
    (o) => "gather" in o && sameSkill(o.gather, skill) && (o.tile === undefined || o.tile === tile),
    byId,
  );
}

/** The Bio window of NPC `npc` opened: each speak objective naming it is met. */
export function creditSpeak(log: QuestLog, npc: string): QuestCredit[] {
  return credit(log, (o) => "speak" in o && lingoEq(o.speak.trim(), npc.trim()), byId);
}

/** The message a step of progress makes ("Wolf killed: 3/10", "Mining: 4/5", "Spoke to Mira."). */
export function creditText(c: QuestCredit): string {
  const o = c.objective;
  if ("speak" in o) {
    return `${c.quest.name}: spoke to ${monsterLabel(o.speak)}.`;
  }
  return `${c.quest.name}: ${objectiveText(o)} ${c.have}/${c.need}`;
}

/**
 * The quest-only drops a kill of `monster` may make for its killer: each collect objective of a
 * quest in hand whose drops name the species, while the bag holds fewer than it needs.
 */
export function questDropsFor(
  log: QuestLog,
  monster: string,
  bag: Bag,
): { item: string; oneIn: number; quest: string }[] {
  const out: { item: string; oneIn: number; quest: string }[] = [];
  for (const a of log.active) {
    const q = byId(a.quest);
    for (const o of q?.objectives ?? []) {
      if (!("collect" in o) || !o.drops || bagCount(bag, o.collect) >= o.count) {
        continue;
      }
      for (const d of o.drops) {
        if (lingoEq(d.monster.trim(), monster.trim())) {
          out.push({ item: o.collect, oneIn: d.oneIn, quest: a.quest });
        }
      }
    }
  }
  return out;
}

/** Item keys an item definition marks quest-bound, lower case. */
let BOUND = new Set<string>();
/** The quests each NPC gives or takes back, by its name in lower case, in content order. */
let BY_NPC = new Map<string, AuthoredQuest[]>();
let QUEST_NPCS: ReadonlySet<string> = new Set<string>();

onContent((c) => {
  BY_NPC = new Map();
  const npcs = new Set<string>();
  for (const q of c.authoredQuests.quests) {
    const names = new Set([q.giver.trim().toLowerCase(), turnInNpc(q).trim().toLowerCase()]);
    for (const n of names) {
      BY_NPC.set(n, [...(BY_NPC.get(n) ?? []), q]);
      npcs.add(n);
    }
    for (const o of q.objectives) {
      if ("speak" in o) {
        npcs.add(o.speak.trim().toLowerCase());
      }
    }
  }
  QUEST_NPCS = npcs;
  BOUND = new Set(
    (c.items.definitions ?? [])
      .filter((d) => d.questBound === true)
      .map((d) => d.name.toLowerCase()),
  );
});

/**
 * Whether a stored item is quest-bound: its definition says so. Such an item cannot be traded,
 * banked, dropped, given or put in a container, and goes when the quest that needs it is abandoned.
 */
export function isQuestBound(stored: string): boolean {
  return BOUND.size > 0 && BOUND.has(displayName(stored).trim().toLowerCase());
}

/** The refusal when a quest-bound item would leave the bag. */
export const QUEST_BOUND_TEXT = "That is a quest item: it stays with you until the quest is done.";

/**
 * The quest-bound items abandoning quest `id` takes from the bag: those its collect objectives
 * name that no other quest in hand names.
 */
export function abandonedItems(log: QuestLog, id: string): string[] {
  const names = (qid: string) =>
    (byId(qid)?.objectives ?? []).flatMap((o) => ("collect" in o ? [o.collect] : []));
  const others = new Set(
    log.active
      .filter((a) => a.quest !== id)
      .flatMap((a) => names(a.quest))
      .map((n) => n.toLowerCase()),
  );
  return names(id).filter((n) => isQuestBound(n) && !others.has(n.toLowerCase()));
}

/** Takes every worn copy of `item` off (the slot left empty), returning how many went. */
export function takeAllWorn(equip: Equipment, item: string): number {
  let n = 0;
  for (const slot of Object.keys(equip) as (keyof Equipment)[]) {
    if (equip[slot] !== NOTHING && sameItem(equip[slot], item)) {
      equip[slot] = NOTHING;
      n += 1;
    }
  }
  return n;
}

/**
 * The quest-bound items a character holds (bag or worn) that no quest the world has names any more,
 * as a collected item or a reward: the leftovers of a deleted quest, which nothing could ever take
 * back or let them be dropped. Removed with the quest's cancellation.
 */
export function orphanedBoundItems(bag: Bag, equip: Equipment): string[] {
  const named = new Set<string>();
  for (const q of content().authoredQuests.quests) {
    for (const o of q.objectives) {
      if ("collect" in o) {
        named.add(o.collect.trim().toLowerCase());
      }
    }
    for (const e of [...(q.rewards ?? []), ...(q.choose ?? [])]) {
      if ("item" in e) {
        named.add(e.item.trim().toLowerCase());
      }
    }
  }
  const held = [
    ...bag.flatMap((l) => (l ? [l.item] : [])),
    ...Object.values(equip).filter((v) => v !== NOTHING),
  ];
  const out = new Set<string>();
  for (const item of held) {
    const base = displayName(item).trim();
    if (isQuestBound(item) && !named.has(base.toLowerCase())) {
      out.add(base);
    }
  }
  return [...out];
}

/** Takes every copy of `item` from the bag, returning how many went. */
export function takeAll(bag: Bag, item: string): number {
  let n = 0;
  bag.forEach((l, i) => {
    if (l && sameItem(l.item, item)) {
      n += l.qty;
      bag[i] = null;
    }
  });
  return n;
}

/** Takes `qty` of `item` from the bag, from its first lines on. False (and nothing taken) when short. */
export function takeFromBag(bag: Bag, item: string, qty: number): boolean {
  if (bagCount(bag, item) < qty) {
    return false;
  }
  let left = qty;
  bag.forEach((l, i) => {
    if (left > 0 && l && sameItem(l.item, item)) {
      const n = Math.min(left, l.qty);
      left -= n;
      bag[i] = l.qty === n ? null : { item: l.item, qty: l.qty - n };
    }
  });
  return true;
}

/**
 * A log after a publish edited the quests: a quest in hand that was deleted is cancelled (its
 * finished records stay, so later chapters stay reachable); progress on a removed objective goes;
 * a new objective starts at 0; progress above a lowered count is cut to it (so the quest may be
 * ready at once). Returns the cancelled quests' ids. Changes `log` in place.
 */
export function reconcileLog(
  log: QuestLog,
  quest: (id: string) => AuthoredQuest | undefined = byId,
): { cancelled: string[]; changed: boolean } {
  const cancelled: string[] = [];
  let changed = false;
  log.active = log.active.filter((a) => {
    const q = quest(a.quest);
    if (!q) {
      cancelled.push(a.quest);
      changed = true;
      return false;
    }
    const next: Record<string, number> = {};
    for (const o of q.objectives) {
      if ("collect" in o) {
        continue;
      }
      const have = a.counts[o.id];
      if (have !== undefined) {
        next[o.id] = Math.min(have, objectiveTarget(o));
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(a.counts)) {
      a.counts = next;
      changed = true;
    }
    return true;
  });
  return { cancelled, changed };
}

/** A quest as an NPC's Bio window lists it for a character. */
export type NpcQuestState = "available" | "active" | "ready";

/**
 * The quests NPC `npc` lists for a character: those it gives that are available, then those in
 * hand that it takes back (ready, or still in progress), in content order.
 */
export function npcQuests(
  npc: string,
  log: QuestLog,
  subject: ConditionSubject,
  bag: Bag,
  now: number,
): { quest: AuthoredQuest; state: NpcQuestState }[] {
  const out: { quest: AuthoredQuest; state: NpcQuestState }[] = [];
  for (const q of BY_NPC.get(npc.trim().toLowerCase()) ?? []) {
    const a = activeQuest(log, q.id);
    if (a) {
      if (lingoEq(turnInNpc(q).trim(), npc.trim())) {
        out.push({ quest: q, state: objectivesMet(q, a, bag) ? "ready" : "active" });
      }
      continue;
    }
    if (
      lingoEq(q.giver.trim(), npc.trim()) &&
      questStanding(q, log, subject, now).kind === "available"
    ) {
      out.push({ quest: q, state: "available" });
    }
  }
  return out;
}

/**
 * The marker over an NPC for a character: a yellow "?" when a quest is ready to turn in there, a
 * yellow "!" when one is available, a grey "?" when one in hand turns in there. Null for none.
 */
export type QuestMarker = "ready" | "available" | "active";

export function npcMarker(
  npc: string,
  log: QuestLog,
  subject: ConditionSubject,
  bag: Bag,
  now: number,
): QuestMarker | null {
  const list = npcQuests(npc, log, subject, bag, now);
  if (list.some((l) => l.state === "ready")) {
    return "ready";
  }
  if (list.some((l) => l.state === "available")) {
    return "available";
  }
  return list.length > 0 ? "active" : null;
}

/** Whether the world has authored quests (the journal shows, markers are worked out). */
export function hasAuthoredQuests(): boolean {
  return content().authoredQuests.quests.length > 0;
}

/**
 * Every NPC any quest names as a giver, a turn-in or one to speak to, lower case: clicking one
 * opens its Bio window even when its NPC file gives it no Bio lines.
 */
export function questNpcs(): ReadonlySet<string> {
  return QUEST_NPCS;
}

/** Why a turn-in cannot go ahead, or null when it can. */
export function turnInRefusal(
  q: AuthoredQuest,
  a: ActiveQuest,
  bag: Bag,
  choice: number | null,
  picked: string | null = null,
): string | null {
  if (!objectivesMet(q, a, bag)) {
    return QUEST_TEXT.notReady;
  }
  const options = q.choose?.length ?? 0;
  if (options > 0 && (choice === null || choice < 0 || choice >= options)) {
    return QUEST_TEXT.pickOne;
  }
  if (options === 0 && choice !== null) {
    return QUEST_TEXT.noChoice;
  }
  const pick = choice === null ? undefined : q.choose?.[choice];
  if (pick !== undefined && (picked === null || effectText(pick) !== picked)) {
    return QUEST_TEXT.rewardsChanged;
  }
  return null;
}

/** The items a turn-in takes: each collect objective's count, unless it keeps them. */
export function turnInTakes(q: AuthoredQuest): { item: string; qty: number }[] {
  return q.objectives.flatMap((o) =>
    "collect" in o && o.keepsItems !== true ? [{ item: o.collect, qty: o.count }] : [],
  );
}

/** What players are told. */
export const QUEST_TEXT = {
  accepted: (name: string) => `Quest accepted: ${name}.`,
  finished: (name: string) => `Quest complete: ${name}.`,
  abandoned: (name: string) => `Quest abandoned: ${name}.`,
  cancelled: (name: string) => `${name} is no longer a quest. It has been taken from your journal.`,
  ready: (name: string) => `${name}: every objective is done. Return to turn it in.`,
  notReady: "You have not finished everything yet.",
  emptyFirst: (item: string) => `Empty the ${item} first: the quest takes it.`,
  shut: "You have taken another path: this quest can no longer be finished.",
  rewardsChanged: "The rewards have changed since you looked: pick again.",
  pickOne: "Pick one of the rewards first.",
  noChoice: "This quest has no rewards to pick from.",
  full: (max: number) => `Your journal is full: you can have ${max} quests at a time.`,
  bagFull: "You have no room in your bag for the reward.",
  notOffered: "That quest is not offered to you here.",
  notHere: "You are no longer near anyone who takes that quest.",
  gone: "That quest is no longer in your journal.",
  itemsGone: (items: string) => `Taken from your bag: ${items}.`,
  received: (items: string) => `You receive ${items}.`,
  xp: (n: number) => `You gain ${n} experience.`,
  gold: (n: number) => `You receive ${n} gold.`,
  drop: (item: string) => `You find ${item}.`,
  jailed: "You cannot be sent anywhere from the jail.",
  dropLost: (item: string) => `Your bag is full: you could not take the ${item}.`,
} as const;

/** One objective as the client shows it. */
export interface QuestObjectiveView {
  text: string;
  have: number;
  need: number;
}

/** A quest as the journal and the quest text show it. */
export interface QuestView {
  id: string;
  name: string;
  /** Who gives it and who takes it back (their names as players see them). */
  giver: string;
  turnIn: string;
  objectives: QuestObjectiveView[];
  /** Rewards everyone gets, in plain words. */
  rewards: string[];
  /** Rewards to pick one of, in plain words (empty for none). */
  choose: string[];
  /** Repeatable: "once", "any time", or the cooldown ("every 24 hours"). */
  repeat: string;
}

/** A quest's view for a character (with progress when it is in hand). */
export function questView(q: AuthoredQuest, a: ActiveQuest | undefined, bag: Bag): QuestView {
  const have = a ? objectivesHave(q, a, bag) : q.objectives.map(() => 0);
  return {
    id: q.id,
    name: q.name,
    giver: monsterLabel(q.giver),
    turnIn: monsterLabel(turnInNpc(q)),
    objectives: q.objectives.map((o, i) => ({
      text: objectiveText(o),
      have: have[i] ?? 0,
      need: objectiveTarget(o),
    })),
    rewards: (q.rewards ?? []).map(effectText),
    choose: (q.choose ?? []).map(effectText),
    repeat: !q.repeat
      ? "once"
      : q.repeat.cooldownHours === undefined
        ? "any time"
        : `every ${q.repeat.cooldownHours} ${q.repeat.cooldownHours === 1 ? "hour" : "hours"}`,
  };
}

/**
 * The quest graph's problems, for a publish: each prerequisite cycle, and each quest no character
 * could ever be offered (it needs a quest finished and the same one not finished, directly or through
 * the quests it needs).
 */
export function questGraphProblems(
  quests: readonly AuthoredQuest[],
): { quest: string; message: string }[] {
  const out: { quest: string; message: string }[] = [];
  const ids = new Map(quests.map((q) => [q.id, q]));
  const needs = (q: AuthoredQuest) =>
    (q.requires ?? []).flatMap((c) => ("questDone" in c ? [c.questDone] : []));
  const shuts = (q: AuthoredQuest) =>
    (q.requires ?? []).flatMap((c) => ("questNotDone" in c ? [c.questNotDone] : []));
  // Cycles: a walk over "needs finished" from each quest.
  const state = new Map<string, "open" | "closed">();
  const reported = new Set<string>();
  const walk = (id: string, path: string[]) => {
    const s = state.get(id);
    if (s === "closed") {
      return;
    }
    if (s === "open") {
      const loop = path.slice(path.indexOf(id));
      const key = [...loop].sort().join(",");
      if (!reported.has(key)) {
        reported.add(key);
        out.push({
          quest: id,
          message: `needs itself finished first, round the loop ${[...loop, id].join(" → ")}: no character can ever start it`,
        });
      }
      return;
    }
    const q = ids.get(id);
    if (!q) {
      return;
    }
    state.set(id, "open");
    for (const n of needs(q)) {
      walk(n, [...path, id]);
    }
    state.set(id, "closed");
  };
  for (const q of quests) {
    walk(q.id, []);
  }
  // Every quest that must be finished before this one, through the quests it needs.
  const before = (q: AuthoredQuest): Set<string> => {
    const seen = new Set<string>();
    const stack = [...needs(q)];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      const r = ids.get(id);
      if (r) {
        stack.push(...needs(r));
      }
    }
    return seen;
  };
  for (const q of quests) {
    const must = before(q);
    if (must.has(q.id)) {
      continue; // the cycle says it
    }
    // Needs X finished (itself or through the chain) but X not finished, by itself or along the way.
    const chain = [
      q,
      ...[...must].flatMap((id) => (ids.get(id) ? [ids.get(id) as AuthoredQuest] : [])),
    ];
    for (const holder of chain) {
      for (const x of shuts(holder)) {
        if (must.has(x) && (holder === q || before(holder).has(x))) {
          out.push({
            quest: q.id,
            message:
              holder === q
                ? `needs ${x} finished and ${x} not finished: no character can ever be offered it`
                : `needs ${holder.id}, which needs ${x} finished and not finished: no character can ever be offered it`,
          });
        }
      }
    }
    // Needs two quests finished that each shut the other (a choice of one): only one can ever be.
    const reported = new Set<string>();
    for (const x of must) {
      const qx = ids.get(x);
      for (const y of qx ? shuts(qx) : []) {
        const qy = ids.get(y);
        const pair = [x, y].sort().join(" and ");
        if (must.has(y) && qy && shuts(qy).includes(x) && !reported.has(pair)) {
          reported.add(pair);
          out.push({
            quest: q.id,
            message: `needs both ${pair} finished, and each shuts the other: no character can ever be offered it`,
          });
        }
      }
    }
  }
  return out;
}

/** The quests whose prerequisites name quest `id`, and how ("finished" or "not finished"). */
export function questDependents(
  quests: readonly AuthoredQuest[],
  id: string,
): { quest: AuthoredQuest; how: "finished" | "notFinished" }[] {
  const out: { quest: AuthoredQuest; how: "finished" | "notFinished" }[] = [];
  for (const q of quests) {
    for (const c of q.requires ?? []) {
      if ("questDone" in c && c.questDone === id) {
        out.push({ quest: q, how: "finished" });
      } else if ("questNotDone" in c && c.questNotDone === id) {
        out.push({ quest: q, how: "notFinished" });
      }
    }
  }
  return out;
}
