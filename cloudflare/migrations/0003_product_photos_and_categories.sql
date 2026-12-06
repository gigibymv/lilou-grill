ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'main' CHECK (category IN ('main', 'side'));
ALTER TABLE products ADD COLUMN photo TEXT;
