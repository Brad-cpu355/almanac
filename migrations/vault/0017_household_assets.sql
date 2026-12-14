CREATE TABLE household_assets (
 id TEXT PRIMARY KEY NOT NULL,
 owner_email TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('Vehicle','Home','Pet','Appliance','Family member','Other')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 registration TEXT,
 notes TEXT NOT NULL DEFAULT '',
 UNIQUE(owner_email,registration),
 CHECK((kind='Vehicle')=(registration IS NOT NULL))
);
CREATE INDEX household_owner ON household_assets(owner_email,kind,name);
CREATE TABLE asset_documents (
 asset_id TEXT NOT NULL REFERENCES household_assets(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES vault_documents(id) ON DELETE CASCADE,
 PRIMARY KEY(asset_id,document_id)
);
CREATE TABLE asset_reminders (
 asset_id TEXT NOT NULL REFERENCES household_assets(id) ON DELETE CASCADE,
 renewal_id TEXT PRIMARY KEY NOT NULL REFERENCES renewals(id) ON DELETE CASCADE
);
CREATE TABLE asset_expenses (
 id TEXT PRIMARY KEY NOT NULL,
 asset_id TEXT NOT NULL REFERENCES household_assets(id) ON DELETE CASCADE,
 description TEXT NOT NULL,
 spent_on TEXT NOT NULL,
 cost_ore INTEGER NOT NULL CHECK(cost_ore>0)
);
CREATE INDEX expense_asset ON asset_expenses(asset_id,spent_on);

-- Keep registered obligations on their owner's vehicle even after a document update.
INSERT INTO household_assets(id,owner_email,kind,name,registration)
 SELECT lower(hex(randomblob(16))),owner_email,'Vehicle',vehicle_registration,vehicle_registration
 FROM renewals WHERE vehicle_registration IS NOT NULL GROUP BY owner_email,vehicle_registration;

CREATE TRIGGER asset_vehicle_created AFTER INSERT ON renewals
WHEN NEW.vehicle_registration IS NOT NULL
BEGIN
 INSERT INTO household_assets(id,owner_email,kind,name,registration)
 VALUES(lower(hex(randomblob(16))),NEW.owner_email,'Vehicle',NEW.vehicle_registration,NEW.vehicle_registration)
 ON CONFLICT(owner_email,registration) DO NOTHING;
END;
CREATE TRIGGER asset_vehicle_identified AFTER UPDATE OF vehicle_registration ON renewals
WHEN NEW.vehicle_registration IS NOT NULL AND NEW.vehicle_registration IS NOT OLD.vehicle_registration
BEGIN
 DELETE FROM asset_reminders WHERE renewal_id=NEW.id;
 INSERT INTO household_assets(id,owner_email,kind,name,registration)
 VALUES(lower(hex(randomblob(16))),NEW.owner_email,'Vehicle',NEW.vehicle_registration,NEW.vehicle_registration)
 ON CONFLICT(owner_email,registration) DO NOTHING;
END;
CREATE VIEW household_obligations AS
 SELECT a.id AS asset_id,r.id AS renewal_id FROM household_assets a JOIN renewals r
 ON r.owner_email=a.owner_email AND r.vehicle_registration=a.registration
 UNION ALL
 SELECT l.asset_id,l.renewal_id FROM asset_reminders l JOIN renewals r ON r.id=l.renewal_id
 JOIN household_assets a ON a.id=l.asset_id AND a.owner_email=r.owner_email
 WHERE r.vehicle_registration IS NULL;
