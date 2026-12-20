-- Additive, isolated from existing whole-home readings.
CREATE TABLE IF NOT EXISTS smart_plug_samples (
  owner TEXT NOT NULL, device TEXT NOT NULL, ts INTEGER NOT NULL,
  day TEXT NOT NULL, label TEXT NOT NULL, counter REAL, power REAL,
  voltage REAL, current REAL,
  source TEXT NOT NULL, kwh REAL, cost REAL,
  quality TEXT NOT NULL,
  PRIMARY KEY(owner,device,ts)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS smart_plug_samples_ts ON smart_plug_samples(ts);
CREATE TABLE IF NOT EXISTS smart_plug_daily (
  owner TEXT NOT NULL, device TEXT NOT NULL, day TEXT NOT NULL,
  label TEXT NOT NULL, kwh REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0, priced_kwh REAL NOT NULL DEFAULT 0,
  intervals INTEGER NOT NULL DEFAULT 0, priced_intervals INTEGER NOT NULL DEFAULT 0,
  gaps INTEGER NOT NULL DEFAULT 0, latest_ts INTEGER NOT NULL,
  PRIMARY KEY(owner,device,day)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS smart_plug_imports (
  owner TEXT NOT NULL, device TEXT NOT NULL, day TEXT NOT NULL,
  label TEXT NOT NULL, kwh REAL NOT NULL, cost REAL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner,device,day)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS smart_plug_prices (
  day TEXT PRIMARY KEY, slots TEXT NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS smart_plug_summarise
AFTER INSERT ON smart_plug_samples BEGIN
  INSERT INTO smart_plug_daily(owner,device,day,label,kwh,cost,priced_kwh,intervals,priced_intervals,gaps,latest_ts)
  VALUES(NEW.owner,NEW.device,NEW.day,NEW.label,coalesce(NEW.kwh,0),coalesce(NEW.cost,0),
    CASE WHEN NEW.cost IS NOT NULL THEN NEW.kwh ELSE 0 END,
    NEW.kwh IS NOT NULL,NEW.cost IS NOT NULL,NEW.kwh IS NULL,NEW.ts)
  ON CONFLICT(owner,device,day) DO UPDATE SET
    label=excluded.label,kwh=kwh+excluded.kwh,cost=cost+excluded.cost,
    priced_kwh=priced_kwh+excluded.priced_kwh,intervals=intervals+excluded.intervals,
    priced_intervals=priced_intervals+excluded.priced_intervals,gaps=gaps+excluded.gaps,
    latest_ts=max(latest_ts,excluded.latest_ts);
END;
CREATE INDEX IF NOT EXISTS smart_plug_daily_owner_day ON smart_plug_daily(owner,day,device);
CREATE INDEX IF NOT EXISTS smart_plug_imports_owner_day ON smart_plug_imports(owner,day,device);
CREATE TABLE IF NOT EXISTS energy_settings (
  owner TEXT PRIMARY KEY, extra REAL NOT NULL CHECK (extra >= 0 AND extra <= 100)
);
