ALTER TABLE orders ADD COLUMN orangeMoneyNumber TEXT;
ALTER TABLE orders ADD COLUMN paymentReference TEXT;
ALTER TABLE orders ADD COLUMN paymentConfirmedAt TEXT;

CREATE UNIQUE INDEX confirmed_payment_reference
ON orders (paymentReference) WHERE paymentConfirmedAt IS NOT NULL;
