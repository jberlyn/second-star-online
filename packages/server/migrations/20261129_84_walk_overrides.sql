-- Per-map walkability overrides: cells forced walkable or blocked on foot whatever their tiles say,
-- as a JSON list of { x, y, walk }. Only the overridden cells are kept; '[]' is none.
ALTER TABLE maps ADD COLUMN walk_overrides TEXT NOT NULL DEFAULT '[]';
