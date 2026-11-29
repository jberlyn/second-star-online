/**
 * Each character's authored quests (migrations/20261129_83_character_quests.sql): the quests in
 * hand, with progress by objective id, and the quests finished. Plain functions over the database;
 * callers own transactions (a turn-in's record is written with the bag it took from).
 */
import type { ActiveQuest, QuestLog, QuestRecord } from "@secondstaronline/shared";

import type { Db } from "./database.ts";

/** Progress as saved: a JSON object of whole numbers; anything else reads as none. */
function counts(text: string): Record<string, number> {
  try {
    const v = JSON.parse(text) as unknown;
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).filter(
        (e): e is [string, number] => typeof e[1] === "number" && Number.isInteger(e[1]),
      ),
    );
  } catch {
    return {};
  }
}

export function loadQuestLog(db: Db, characterId: string): QuestLog {
  const active = db
    .query<{ quest: string; counts: string; started_at: number }, [string]>(
      "SELECT quest, counts, started_at FROM character_quests WHERE character_id = ? ORDER BY started_at, quest",
    )
    .all(characterId)
    .map(
      (r): ActiveQuest => ({ quest: r.quest, counts: counts(r.counts), startedAt: r.started_at }),
    );
  const done = db
    .query<{ quest: string; times: number; last_at: number }, [string]>(
      "SELECT quest, times, last_at FROM character_quest_records WHERE character_id = ? ORDER BY quest",
    )
    .all(characterId)
    .map((r): QuestRecord => ({ quest: r.quest, times: r.times, lastAt: r.last_at }));
  return { active, done };
}

/** Replaces the character's saved quests with `log`. */
export function saveQuestLog(db: Db, characterId: string, log: QuestLog): void {
  db.prepare("DELETE FROM character_quests WHERE character_id = ?").run(characterId);
  db.prepare("DELETE FROM character_quest_records WHERE character_id = ?").run(characterId);
  const active = db.prepare(
    "INSERT INTO character_quests (character_id, quest, counts, started_at) VALUES (?, ?, ?, ?)",
  );
  for (const a of log.active) {
    active.run(characterId, a.quest, JSON.stringify(a.counts), a.startedAt);
  }
  const done = db.prepare(
    "INSERT INTO character_quest_records (character_id, quest, times, last_at) VALUES (?, ?, ?, ?)",
  );
  for (const d of log.done) {
    done.run(characterId, d.quest, d.times, d.lastAt);
  }
}
