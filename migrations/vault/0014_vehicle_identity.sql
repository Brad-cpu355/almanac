ALTER TABLE renewals ADD COLUMN vehicle_registration TEXT;
ALTER TABLE renewals ADD COLUMN vehicle_kind TEXT CHECK(vehicle_kind IN ('inspection','tax'));
CREATE UNIQUE INDEX renewals_vehicle_identity ON renewals(owner_email,vehicle_registration,vehicle_kind) WHERE vehicle_registration IS NOT NULL AND vehicle_kind IS NOT NULL;
CREATE TABLE renewal_document_updates (id TEXT PRIMARY KEY, renewal_id TEXT NOT NULL REFERENCES renewals(id) ON DELETE CASCADE, previous_renewal_date TEXT NOT NULL, previous_cost_ore INTEGER, recorded_at TEXT NOT NULL, notes TEXT NOT NULL);
