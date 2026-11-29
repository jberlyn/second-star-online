-- Authored quests: each character's quests in hand (progress by objective id, as JSON) and the
-- quests it has finished. A finished record stays when its quest is deleted, so later chapters
-- that need it stay reachable. A world without authored quests (Classic) never writes a row.
CREATE TABLE character_quests (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  quest TEXT NOT NULL,
  counts TEXT NOT NULL DEFAULT '{}',
  started_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, quest)
);

CREATE TABLE character_quest_records (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  quest TEXT NOT NULL,
  times INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, quest)
);
