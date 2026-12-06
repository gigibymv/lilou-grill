-- Reuse the existing Bière, Jus and Eau IDs. Orders store their own item snapshots.
INSERT INTO products (
  id, name, portion, description, image, price, promoPrice, available,
  category, family, subcategory, categoryLabel
) VALUES
  ('8c79e79c-2487-4c08-9633-629c1b0ae892', 'Bière', '1 bouteille', '', '', 1000, NULL, 1, 'main', '', '', 'Boissons'),
  ('61acdc24-2828-448a-b038-1b87c659d3dd', 'Jus Brasseries', '1 bouteille', '', '', 600, NULL, 1, 'main', '', '', 'Boissons'),
  ('autres-jus-et-malta', 'Autres jus et Malta', '1 bouteille', '', '', 800, NULL, 1, 'main', '', '', 'Boissons'),
  ('dc1e421c-198f-4c91-b38e-44a7679ba1f7', 'Eau', '1 bouteille', '', '', 500, NULL, 1, 'main', '', '', 'Boissons')
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name,
  price = excluded.price,
  promoPrice = NULL;

DELETE FROM products
WHERE categoryLabel = 'Boissons' AND id IN (
  '33-export',
  'petite-guinness',
  'isenbeck',
  'grande-guinness',
  'jus-top',
  'djino',
  '96675c9c-f7c6-472a-a362-deb0d00b61c9',
  '441807e8-40bc-4077-9da0-cd4ae5671a14',
  'e601e0ac-bc35-448c-b8eb-2143fc4b6e61',
  'a9189327-6cbb-4885-b88d-5a5faecaddb7'
);
