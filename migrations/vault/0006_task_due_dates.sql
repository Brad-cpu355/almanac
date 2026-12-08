-- Match the Almanac task schema on the existing development database.
ALTER TABLE tasks ADD COLUMN due_date TEXT DEFAULT NULL;
