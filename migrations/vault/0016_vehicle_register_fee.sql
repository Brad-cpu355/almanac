-- Widen the inline kind constraint without replacing renewals or its child rows.
ALTER TABLE renewals ADD COLUMN new_vehicle_kind TEXT CHECK(new_vehicle_kind IN ('inspection','tax','register_fee'));
UPDATE renewals SET new_vehicle_kind=vehicle_kind WHERE vehicle_kind IS NOT NULL;
DROP INDEX renewals_vehicle_identity;
ALTER TABLE renewals DROP COLUMN vehicle_kind;
ALTER TABLE renewals RENAME COLUMN new_vehicle_kind TO vehicle_kind;
CREATE UNIQUE INDEX renewals_vehicle_identity ON renewals(owner_email,vehicle_registration,vehicle_kind) WHERE vehicle_registration IS NOT NULL AND vehicle_kind IS NOT NULL;
