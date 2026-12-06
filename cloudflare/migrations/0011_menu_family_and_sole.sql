UPDATE products
SET family = 'Viandes'
WHERE category = 'main' AND lower(trim(family)) = 'grillades';

UPDATE products
SET name = 'Sole braisée', subcategory = 'Sole'
WHERE id IN ('sol-braise', 'sol-braise-7000');
