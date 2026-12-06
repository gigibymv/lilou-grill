ALTER TABLE orders ADD COLUMN guestSessionHash TEXT;
ALTER TABLE orders ADD COLUMN paymentSource TEXT CHECK (paymentSource IN ('customer', 'staff'));
ALTER TABLE orders ADD COLUMN refundRecordedAt TEXT;
