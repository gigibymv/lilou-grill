ALTER TABLE products ADD COLUMN family TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN subcategory TEXT NOT NULL DEFAULT '';

UPDATE products
SET family = 'Poissons',
    subcategory = CASE id WHEN 'maquereau-braise' THEN 'Maquereau' ELSE 'Carpe' END,
    price = 2500,
    promoPrice = NULL
WHERE category = 'main' AND id IN ('maquereau-braise', 'carpe-braise');

INSERT INTO products (id, name, portion, description, image, price, promoPrice, available, category, family, subcategory, photo)
SELECT id || '-3000', name, portion, description,
       CASE WHEN photo IS NOT NULL
            THEN replace(image, '/api/product-photos/' || id || '/', '/api/product-photos/' || id || '-3000/')
            ELSE image END,
       3000, NULL, available, category, family, subcategory, photo
FROM products
WHERE category = 'main' AND id IN ('maquereau-braise', 'carpe-braise')
ON CONFLICT(id) DO NOTHING;

UPDATE products SET family = 'Grillades' WHERE category = 'main' AND id = 'saucisses-grillees';
UPDATE products SET family = 'Grillades', name = 'Brochette de bœuf'
WHERE category = 'main' AND id = 'brochettes-grillees';
