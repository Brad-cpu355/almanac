-- One-time physical label correction. Keep appliance IDs, assignments and counters.
CREATE TABLE IF NOT EXISTS smart_plug_migrations (name TEXT PRIMARY KEY);
UPDATE smart_plug_plugs SET label='SmartPlug 1'
WHERE id='main-pc' AND label IN ('Main PC','Main PC - Main Workstation')
AND NOT EXISTS (SELECT 1 FROM smart_plug_migrations WHERE name='physical-label-1');
INSERT OR IGNORE INTO smart_plug_migrations(name) VALUES('physical-label-1');
