-- Player kills, counted where a world counts them (`social.murder.pvpKills`): one for each kill that
-- flagged the character wanted for murder. 0 for none.
ALTER TABLE characters ADD COLUMN pvp_kills INTEGER NOT NULL DEFAULT 0;
