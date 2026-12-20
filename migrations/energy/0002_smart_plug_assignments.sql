-- Physical meters retain their identity while the measured appliance changes.
CREATE TABLE IF NOT EXISTS smart_plug_appliances (
  owner TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL,
  PRIMARY KEY(owner,id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS smart_plug_plugs (
  owner TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL,
  appliance TEXT, assigned_at INTEGER NOT NULL,
  last_ts INTEGER, last_counter REAL, last_source TEXT, last_assignment_at INTEGER,
  PRIMARY KEY(owner,id),
  UNIQUE(owner,appliance)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS smart_plug_assignment_history (
  owner TEXT NOT NULL, plug TEXT NOT NULL, assigned_at INTEGER NOT NULL,
  appliance TEXT,
  PRIMARY KEY(owner,plug,assigned_at)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS smart_plug_assignment_appliance
  ON smart_plug_assignment_history(owner,appliance);
CREATE TRIGGER IF NOT EXISTS smart_plug_initial_assignment
AFTER INSERT ON smart_plug_plugs BEGIN
  INSERT INTO smart_plug_assignment_history(owner,plug,assigned_at,appliance)
  VALUES(NEW.owner,NEW.id,NEW.assigned_at,NEW.appliance);
END;
CREATE TRIGGER IF NOT EXISTS smart_plug_changed_assignment
AFTER UPDATE OF appliance ON smart_plug_plugs
WHEN OLD.appliance IS NOT NEW.appliance BEGIN
  INSERT INTO smart_plug_assignment_history(owner,plug,assigned_at,appliance)
  VALUES(NEW.owner,NEW.id,NEW.assigned_at,NEW.appliance);
END;

-- Register existing appliance history and preserve each legacy meter's last
-- counter. Rerunning the migration must never reinstate an old assignment.
INSERT OR IGNORE INTO smart_plug_appliances(owner,id,label)
SELECT owner,device,max(label) FROM (
  SELECT owner,device,label FROM smart_plug_daily
  UNION ALL SELECT owner,device,label FROM smart_plug_imports
) GROUP BY owner,device;
INSERT OR IGNORE INTO smart_plug_plugs(
  owner,id,label,appliance,assigned_at,last_ts,last_counter,last_source,last_assignment_at
)
SELECT d.owner,d.device,d.label,d.device,0,d.latest_ts,s.counter,s.source,0
FROM smart_plug_daily d
LEFT JOIN smart_plug_samples s ON s.owner=d.owner AND s.device=d.device AND s.ts=d.latest_ts
WHERE d.latest_ts=(
  SELECT max(latest_ts) FROM smart_plug_daily
  WHERE owner=d.owner AND device=d.device
)
AND NOT EXISTS (
  SELECT 1 FROM smart_plug_assignment_history h
  WHERE h.owner=d.owner AND h.appliance=d.device
);
