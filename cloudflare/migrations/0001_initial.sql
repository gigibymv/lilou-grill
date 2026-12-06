CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  portion TEXT NOT NULL,
  description TEXT NOT NULL,
  image TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),
  promoPrice INTEGER CHECK (promoPrice > 0 AND promoPrice < price),
  available INTEGER NOT NULL CHECK (available IN (0, 1))
);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  salt BLOB NOT NULL,
  passwordHash BLOB NOT NULL
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  requestId TEXT NOT NULL UNIQUE,
  requestHash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('received', 'preparing', 'ready', 'collected', 'cancelled')),
  total INTEGER NOT NULL,
  items TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  customerId INTEGER REFERENCES customers(id)
);
CREATE INDEX order_customer_history ON orders (customerId, id DESC);

CREATE TABLE sessions (
  tokenHash TEXT PRIMARY KEY,
  expiresAt INTEGER NOT NULL
);

CREATE TABLE customer_sessions (
  tokenHash TEXT PRIMARY KEY,
  customerId INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX customer_session_expiry ON customer_sessions (expiresAt);
