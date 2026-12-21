-- Retain an appliance-to-inventory relationship even when its physical plug moves.
CREATE TABLE IF NOT EXISTS device_smart_plug_links (
  owner TEXT NOT NULL, device TEXT NOT NULL, appliance TEXT,
  PRIMARY KEY(owner,device), UNIQUE(owner,appliance)
) WITHOUT ROWID;

-- Link the existing workstation history once, preserving any explicit user choice.
INSERT OR IGNORE INTO device_smart_plug_links(owner,device,appliance)
SELECT a.owner,'main-pc',a.id FROM smart_plug_appliances a
WHERE lower(trim(a.label)) IN ('main workstation','main pc - main workstation')
   OR (a.id='main-pc' AND lower(trim(a.label))='main pc')
ORDER BY CASE lower(trim(a.label)) WHEN 'main workstation' THEN 0 WHEN 'main pc - main workstation' THEN 1 ELSE 2 END,a.id;
