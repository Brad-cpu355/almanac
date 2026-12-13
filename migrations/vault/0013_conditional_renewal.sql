ALTER TABLE renewals ADD COLUMN renewal_conditional INTEGER NOT NULL DEFAULT 0 CHECK (renewal_conditional IN (0,1));
