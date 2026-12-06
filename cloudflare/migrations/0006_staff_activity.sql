CREATE INDEX IF NOT EXISTS orders_created_at ON orders (createdAt);

CREATE TABLE IF NOT EXISTS customer_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customerId INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  requestId TEXT NOT NULL,
  text TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  UNIQUE (customerId, requestId)
);

CREATE INDEX IF NOT EXISTS customer_note_history ON customer_notes (customerId, id DESC);
