/**
 * Authored quests on the server: what an NPC's Bio window lists, accepting, progress from kills,
 * gathering and speaking, turning in, abandoning, the markers over NPCs and each character's log
 * after a publish. The rules are shared (`rules/quests/authored.ts`, `rules/world/vocabulary.ts`);
 * this keeps the logs (`p.quests`), checks every intent and makes the rewards.
 *
 * Nothing the client says is taken on trust: a quest is accepted only from the Bio window of its
 * giver, open and still standing in its slot, and turned in only at its turn-in NPC's; a turn-in
 * re-checks every objective, the picked reward and the room in the bag before it takes or gives
 * anything, and a refused one leaves the quest ready to try again.
 */
import type { AuthoredQuest } from "@secondstaronline/data";
import {
  abandonedItems,
  activeQuest,
  addXp,
  advancedLines,
  CHAT_COLOR,
  type ConditionSubject,
  conditionRefusal,
  content,
  countedText,
  creditGather,
  creditKill,
  creditSpeak,
  creditText,
  displayName,
  type EffectPlan,
  findSkillIndex,
  firstUnmetCondition,
  invAdd,
  isJailMap,
  itemLabel,
  type JournalQuestView,
  lingoEq,
  logSubject,
  monsterLabel,
  type NpcQuestView,
  npcMarker,
  npcQuests,
  objectivesMet,
  orphanedBoundItems,
  planEffects,
  QUEST_TEXT,
  type QuestMarksEvent,
  type QuestTextState,
  questDropsFor,
  questNpcs,
  questRecord,
  questStanding,
  questView,
  type Rng,
  reconcileLog,
  takeAll,
  takeAllWorn,
  takeFromBag,
  turnInNpc,
  turnInRefusal,
  turnInTakes,
} from "@secondstaronline/shared";

import { logActivity } from "../admin/activity.ts";
import type { CasinoDeps } from "../casino/index.ts";
import { closeBio, openBio } from "../monsters/npc.ts";
import { makeEffects } from "../world/effects.ts";
import { warp } from "../world/tick.ts";
import type { Outgoing, Player, Room, World, WorldMap } from "../world/world.ts";

/** What quests need from outside the sim. */
export interface QuestDeps {
  /** Wall-clock milliseconds (cooldowns, records). */
  now: number;
  rng: Rng;
  loadMap(name: string): WorldMap | null;
  casino: CasinoDeps;
}

const say = (p: Player, text: string): Outgoing => ({
  to: p.id,
  msg: { t: "chat", text, color: CHAT_COLOR.normal },
});

/** What a quest's conditions read of `p`. */
export function subjectOf(world: World, p: Player): ConditionSubject {
  return {
    level: p.char.vitals.level,
    skills: p.char.skills,
    classCode: p.char.classCode,
    faction: p.char.faction.key,
    counters: world.counters,
    ...logSubject(p.quests),
  };
}

/** The quests NPC `npc` lists for `p`, as the Bio window shows them. */
export function npcQuestList(world: World, p: Player, npc: string, now: number): NpcQuestView[] {
  return npcQuests(npc, p.quests, subjectOf(world, p), p.char.bag, now).map((l) => ({
    id: l.quest.id,
    name: l.quest.name,
    state: l.state,
  }));
}

/** The NPC in `p`'s open Bio window, when it is still standing in its slot and `p` can talk. */
function bioNpc(world: World, p: Player): string | null {
  // Dead (or drawing a new map), nobody is talked to: a window left open through a death counts
  // for nothing.
  if (!p.bio || p.deadLock > 0 || p.loading > 0) {
    return null;
  }
  const live = world.rooms.get(p.map.name)?.map.slots[p.bio.slot - 1]?.live;
  return live && lingoEq(live.name, p.bio.npc) ? live.name : null;
}

/** The open journal's view, or none when it is closed. */
export function journalOut(world: World, p: Player, open = false): Outgoing[] {
  if (!open && !p.journalOpen) {
    return [];
  }
  if (open) {
    p.journalOpen = true;
  }
  const quests = journalView(p);
  p.lastJournal = JSON.stringify([quests, world.questsActiveMax]);
  return [
    {
      to: p.id,
      msg: { t: "journal", quests, max: world.questsActiveMax, ...(open ? { open: true } : {}) },
    },
  ];
}

function journalView(p: Player): JournalQuestView[] {
  return p.quests.active.flatMap((a) => {
    const q = content().quest(a.quest);
    return q ? [{ ...questView(q, a, p.char.bag), ready: objectivesMet(q, a, p.char.bag) }] : [];
  });
}

/**
 * The open journal once a tick, sent when what it shows changed in a way no quest event said (an
 * item picked up or used that a quest collects, a publish that changed a target or the cap).
 */
export function journalTick(world: World, p: Player): Outgoing[] {
  if (!p.journalOpen) {
    return [];
  }
  const key = JSON.stringify([journalView(p), world.questsActiveMax]);
  return key === p.lastJournal ? [] : journalOut(world, p);
}

/** Ready lines for quests that a change just made ready. */
function readyLines(p: Player, before: Set<string>): Outgoing[] {
  const out: Outgoing[] = [];
  for (const a of p.quests.active) {
    const q = content().quest(a.quest);
    if (q && !before.has(a.quest) && objectivesMet(q, a, p.char.bag)) {
      out.push(say(p, QUEST_TEXT.ready(q.name)));
    }
  }
  return out;
}

function readyNow(p: Player): Set<string> {
  return new Set(
    p.quests.active.flatMap((a) => {
      const q = content().quest(a.quest);
      return q && objectivesMet(q, a, p.char.bag) ? [a.quest] : [];
    }),
  );
}

/**
 * After a click opened an NPC's Bio window for `p` (`clickNpc`'s `out`): every speak objective
 * naming the NPC is met, and the window lists the NPC's quests for `p`.
 */
export function npcOpened(world: World, p: Player, out: Outgoing[], now: number): Outgoing[] {
  const bio = out.find((o) => o.to === p.id && o.msg.t === "bio");
  if (!bio || bio.msg.t !== "bio" || content().authoredQuests.quests.length === 0) {
    return out;
  }
  const npc = p.bio?.npc ?? bio.msg.name;
  const before = readyNow(p);
  const credits = creditSpeak(p.quests, npc);
  const extra: Outgoing[] = [];
  if (credits.length > 0) {
    p.questsDirty = true;
    extra.push(...credits.map((c) => say(p, creditText(c))), ...readyLines(p, before));
    extra.push(...journalOut(world, p));
  }
  const quests = npcQuestList(world, p, npc, now);
  if (quests.length > 0) {
    bio.msg = { ...bio.msg, quests };
  }
  return [...out, ...extra];
}

/**
 * `npcReopen`: the Quest window, opened from an NPC's Bio window, closed. The Bio window comes back,
 * drawn afresh with the NPC's quest list as it is now, when the window's session still stands (the
 * same NPC in its slot on `p`'s map, `p` alive); otherwise the session ends and its windows close.
 * The open NPC was kept while the Quest window showed, so accepting and turning in were checked
 * against it all along.
 */
export function npcReopen(world: World, p: Player, now: number): Outgoing[] {
  const npc = bioNpc(world, p);
  const room = world.rooms.get(p.map.name);
  if (!npc || !room || !p.bio) {
    // Always answered, so the client's held window lets go of the keys, even when the session had
    // already ended (a turn-in's warp, a map drawn again): unless a shop or the vault is open, which
    // `npcClosed` would close too.
    closeBio(p);
    if (p.shop || p.vaultOpen) {
      return [];
    }
    return [{ to: p.id, msg: { t: "npcClosed" } }];
  }
  return npcOpened(world, p, [openBio(room, p, p.bio.slot, npc)], now);
}

/**
 * What NPC `npc` says about `q` for `p` now, and in which state: its offer until accepted; then the
 * turn-in NPC's progress or ready line. The giver of a quest turned in elsewhere repeats its offer.
 */
function textFor(
  q: AuthoredQuest,
  p: Player,
  npc: string,
): { state: QuestTextState; text: string } {
  const a = activeQuest(p.quests, q.id);
  if (!a) {
    return { state: "offer", text: q.offer };
  }
  const ready = objectivesMet(q, a, p.char.bag);
  if (!lingoEq(npc, turnInNpc(q))) {
    return { state: "progress", text: q.offer };
  }
  return ready ? { state: "ready", text: q.ready } : { state: "progress", text: q.progress };
}

function textOut(
  p: Player,
  npc: string,
  q: AuthoredQuest,
  t: { state: QuestTextState; text: string },
): Outgoing {
  return {
    to: p.id,
    msg: {
      t: "questText",
      npc: monsterLabel(npc),
      state: t.state,
      text: t.text,
      quest: questView(q, activeQuest(p.quests, q.id), p.char.bag),
    },
  };
}

/** `questOpen`: a quest the open Bio window lists, with what its NPC says about it now. */
export function questOpen(world: World, p: Player, id: string, now: number): Outgoing[] {
  const npc = bioNpc(world, p);
  const q = content().quest(id);
  if (!npc || !q || !npcQuestList(world, p, npc, now).some((l) => l.id === id)) {
    return [say(p, QUEST_TEXT.notOffered)];
  }
  return [textOut(p, npc, q, textFor(q, p, npc))];
}

function listOut(world: World, p: Player, npc: string, now: number): Outgoing {
  return {
    to: p.id,
    msg: { t: "npcQuests", npc: monsterLabel(npc), quests: npcQuestList(world, p, npc, now) },
  };
}

/**
 * `questAccept`: the quest goes into `p`'s journal when its giver's Bio window is open, it is
 * available (not in hand, not finished unless it repeats and its cooldown is up, every
 * prerequisite met) and the journal has room.
 */
export function questAccept(world: World, p: Player, id: string, deps: QuestDeps): Outgoing[] {
  const q = content().quest(id);
  const npc = bioNpc(world, p);
  if (!q || !npc || !lingoEq(npc, q.giver)) {
    return [say(p, QUEST_TEXT.notOffered)];
  }
  const standing = questStanding(q, p.quests, subjectOf(world, p), deps.now);
  if (standing.kind === "locked") {
    const unmet = firstUnmetCondition(q.requires, subjectOf(world, p));
    return [say(p, unmet?.refusal ?? QUEST_TEXT.notOffered)];
  }
  if (standing.kind !== "available") {
    return [say(p, QUEST_TEXT.notOffered)];
  }
  if (p.quests.active.length >= world.questsActiveMax) {
    return [say(p, QUEST_TEXT.full(world.questsActiveMax))];
  }
  const before = readyNow(p);
  p.quests.active.push({ quest: q.id, counts: {}, startedAt: deps.now });
  p.questsDirty = true;
  logActivity(world, p, "quest", { other: npc, details: { quest: q.id, step: "accepted" } });
  const out: Outgoing[] = [say(p, QUEST_TEXT.accepted(q.name))];
  // A quest whose objectives are already met (none, or items already carried) is ready at once.
  out.push(...readyLines(p, before));
  out.push(textOut(p, npc, q, textFor(q, p, npc)), listOut(world, p, npc, deps.now));
  out.push(...journalOut(world, p));
  return out;
}

/**
 * `questTurnIn`: at the quest's turn-in NPC (its Bio window open), every objective is checked
 * again, then the picked reward, then the whole turn-in is planned on copies: the collected items
 * taken, every reward and the pick added. Only a plan that stands is made; a refusal changes
 * nothing and the quest stays ready. A warp reward moves the character last.
 */
export function questTurnIn(
  world: World,
  p: Player,
  id: string,
  choice: number | null,
  deps: QuestDeps,
  picked: string | null = null,
): Outgoing[] {
  const q = content().quest(id);
  const a = q ? activeQuest(p.quests, q.id) : undefined;
  if (!q || !a) {
    return [say(p, QUEST_TEXT.gone)];
  }
  const npc = bioNpc(world, p);
  if (!npc || !lingoEq(npc, turnInNpc(q))) {
    return [say(p, QUEST_TEXT.notHere)];
  }
  // A branch shut since it was accepted (its other branch finished meanwhile) cannot be finished:
  // a quest's not-finished conditions hold at turn-in too. Its other prerequisites were read when
  // it was accepted, and are not read again.
  const shut = (q.requires ?? []).find(
    (c) => "questNotDone" in c && questRecord(p.quests, c.questNotDone) !== undefined,
  );
  if (shut) {
    return [say(p, shut.refusal ?? QUEST_TEXT.shut)];
  }
  const refused = turnInRefusal(q, a, p.char.bag, choice, picked);
  if (refused) {
    // A pick from an older list shows the quest as it is now.
    return refused === QUEST_TEXT.rewardsChanged
      ? [say(p, refused), textOut(p, npc, q, textFor(q, p, npc))]
      : [say(p, refused)];
  }
  const taken = turnInTakes(q);
  // A carried container a quest collects goes empty or not at all: its storage would be lost.
  for (const t of taken) {
    const full = p.char.bag.find(
      (l) =>
        l !== null &&
        l.item.includes("#") &&
        lingoEq(displayName(l.item).trim(), t.item.trim()) &&
        (world.containers.get(l.item)?.length ?? 0) > 0,
    );
    if (full) {
      return [say(p, QUEST_TEXT.emptyFirst(itemLabel(full.item)))];
    }
  }
  const work = p.char.bag.map((l) => (l ? { ...l } : null));
  for (const t of taken) {
    if (!takeFromBag(work, t.item, t.qty)) {
      return [say(p, QUEST_TEXT.notReady)];
    }
  }
  const pick = choice === null ? [] : [q.choose?.[choice]].filter((e) => e !== undefined);
  const effects = [...(q.rewards ?? []), ...pick];
  const r = planEffects(effects, { bag: work, gold: p.char.gold }, world.counters, deps.rng, (n) =>
    world.containers.has(n),
  );
  if (!r.ok) {
    return [say(p, QUEST_TEXT.bagFull)];
  }
  // The jail holds its prisoners: a reward that would send one away refuses the turn-in, as an
  // exit, a portal or a map edge refuses them.
  if (r.plan.warp && isJailMap(p.map.name, world.jail.map)) {
    return [say(p, QUEST_TEXT.jailed)];
  }
  const to = r.plan.warp ? deps.loadMap(r.plan.warp.map) : null;
  if (r.plan.warp && !to) {
    return [say(p, QUEST_TEXT.notReady)];
  }
  // The plan stands: everything from here is made.
  const out: Outgoing[] = [textOut(p, npc, q, { state: "done", text: q.done })];
  p.quests.active = p.quests.active.filter((x) => x !== a);
  const rec = questRecord(p.quests, q.id);
  if (rec) {
    rec.times += 1;
    rec.lastAt = deps.now;
  } else {
    p.quests.done.push({ quest: q.id, times: 1, lastAt: deps.now });
  }
  p.questsDirty = true;
  if (taken.length > 0) {
    out.push(
      say(
        p,
        QUEST_TEXT.itemsGone(taken.map((t) => countedText(t.qty, itemLabel(t.item))).join(", ")),
      ),
    );
  }
  out.push(say(p, QUEST_TEXT.finished(q.name)), ...makeEffects(world, p, r.plan));
  logActivity(world, p, "quest", {
    other: npc,
    details: { quest: q.id, step: "turned in", ...(choice === null ? {} : { choice }) },
  });
  out.push(listOut(world, p, npc, deps.now), ...journalOut(world, p));
  if (r.plan.warp && to) {
    // The NPC stays behind: its window's session ends.
    closeBio(p);
    out.push(...warp(world, p, to, r.plan.warp.x, r.plan.warp.y, deps.casino, "quest"));
  }
  return out;
}

/**
 * `questAbandon`: the quest leaves the journal with its progress, and the quest items it collects
 * that no other quest in hand needs leave the bag.
 */
export function questAbandon(world: World, p: Player, id: string): Outgoing[] {
  const a = activeQuest(p.quests, id);
  if (!a) {
    return [say(p, QUEST_TEXT.gone)];
  }
  const items = abandonedItems(p.quests, id);
  p.quests.active = p.quests.active.filter((x) => x !== a);
  p.questsDirty = true;
  const gone: string[] = [];
  for (const item of items) {
    // Worn copies too: a quest item put on never outlives its quest.
    const worn = takeAllWorn(p.char.equip, item);
    if (worn > 0) {
      p.lookDirty = true;
    }
    const n = takeAll(p.char.bag, item) + worn;
    if (n > 0) {
      gone.push(countedText(n, itemLabel(item)));
      logActivity(world, p, "quest", { item, qty: -n, details: { quest: id, step: "abandoned" } });
    }
  }
  if (gone.length > 0) {
    p.invDirty = true;
  }
  const name = content().quest(id)?.name ?? id;
  const out = [say(p, QUEST_TEXT.abandoned(name))];
  if (gone.length > 0) {
    out.push(say(p, QUEST_TEXT.itemsGone(gone.join(", "))));
  }
  return [...out, ...journalOut(world, p)];
}

/**
 * A monster of species `monster` killed by `p`, the player its XP goes to (the killing melee hit,
 * arrow or spell): each kill objective naming it moves on, and each quest-only drop the kill may
 * make for `p` is rolled. A drop goes into the bag (`p` alone can get it), or onto `p`'s tile when
 * the bag is full.
 */
export function questKill(world: World, p: Player, monster: string, rng: Rng): Outgoing[] {
  if (p.quests.active.length === 0) {
    return [];
  }
  const before = readyNow(p);
  const out: Outgoing[] = [];
  const credits = creditKill(p.quests, monster);
  if (credits.length > 0) {
    p.questsDirty = true;
    out.push(...credits.map((c) => say(p, creditText(c))));
  }
  for (const d of questDropsFor(p.quests, monster, p.char.bag)) {
    if (rng.random(d.oneIn) !== 1) {
      continue;
    }
    const r = invAdd(p.char, d.item, 1, rng, (n) => world.containers.has(n));
    if (r.kind === "full") {
      out.push(say(p, QUEST_TEXT.dropLost(itemLabel(d.item))));
      continue;
    }
    p.invDirty = true;
    logActivity(world, p, "loot", {
      item: d.item,
      qty: 1,
      other: monster,
      details: { quest: d.quest },
    });
    out.push(say(p, QUEST_TEXT.drop(itemLabel(d.item))));
  }
  out.push(...readyLines(p, before));
  if (out.length > 0) {
    out.push(...journalOut(world, p));
  }
  return out;
}

/** A harvest (or a catch) by `p` with skill `skill` on layer-2 tile `tile`. */
export function questGather(
  world: World,
  p: Player,
  skill: string,
  tile: string | null,
): Outgoing[] {
  if (p.quests.active.length === 0) {
    return [];
  }
  const before = readyNow(p);
  const credits = creditGather(p.quests, skill, tile);
  if (credits.length === 0) {
    return [];
  }
  p.questsDirty = true;
  return [
    ...credits.map((c) => say(p, creditText(c))),
    ...readyLines(p, before),
    ...journalOut(world, p),
  ];
}

/**
 * `p`'s log after the quests changed (a publish, or a login after one): quests deleted are
 * cancelled (their records stay), progress follows the objectives by id.
 */
export function reconcileQuests(world: World, p: Player): Outgoing[] {
  if (p.quests.active.length === 0) {
    return [];
  }
  const r = reconcileLog(p.quests);
  if (!r.changed) {
    return [];
  }
  p.questsDirty = true;
  const out = r.cancelled.map((id) => say(p, QUEST_TEXT.cancelled(id)));
  // A deleted quest's quest items could never be turned in, abandoned or dropped: they go with it.
  if (r.cancelled.length > 0) {
    const gone: string[] = [];
    for (const item of orphanedBoundItems(p.char.bag, p.char.equip)) {
      const worn = takeAllWorn(p.char.equip, item);
      const n = takeAll(p.char.bag, item) + worn;
      if (worn > 0) {
        p.lookDirty = true;
      }
      if (n > 0) {
        gone.push(countedText(n, itemLabel(item)));
        logActivity(world, p, "quest", { item, qty: -n, details: { step: "quest removed" } });
      }
    }
    if (gone.length > 0) {
      p.invDirty = true;
      out.push(say(p, QUEST_TEXT.itemsGone(gone.join(", "))));
    }
  }
  return [...out, ...journalOut(world, p)];
}

/**
 * The markers over the NPCs in `room`'s four slots for `p`, or null when nothing changed since the
 * last ones sent (a world without authored quests sends none).
 */
export function questMarks(
  world: World,
  p: Player,
  room: Room,
  now: number,
): QuestMarksEvent | null {
  if (content().authoredQuests.quests.length === 0 && p.lastQuestMarks === undefined) {
    return null;
  }
  const npcs = questNpcs();
  const subject = subjectOf(world, p);
  const marks = room.map.slots.slice(0, 4).map((s) => {
    const name = s.live?.name;
    return name && npcs.has(name.trim().toLowerCase())
      ? npcMarker(name, p.quests, subject, p.char.bag, now)
      : null;
  });
  const key = JSON.stringify(marks);
  if (key === p.lastQuestMarks) {
    return null;
  }
  p.lastQuestMarks = key;
  return { e: "questMarks", marks };
}

/**
 * After a publish: an open Bio window lists its NPC's quests as the new store has them (`npcQuests`
 * to the open window), or nothing when no Bio window is open.
 */
export function bioRefresh(world: World, p: Player, now: number): Outgoing[] {
  const npc = bioNpc(world, p);
  return npc ? [listOut(world, p, npc, now)] : [];
}
