ALTER TABLE orders ADD COLUMN cancelledFrom TEXT CHECK (cancelledFrom IN ('received', 'preparing', 'ready'));
ALTER TABLE orders ADD COLUMN statusVersion INTEGER NOT NULL DEFAULT 0;
