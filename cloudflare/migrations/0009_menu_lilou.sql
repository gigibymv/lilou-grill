-- Apply the current menu while preserving product IDs, photos and order snapshots.
UPDATE products SET price = 2000, promoPrice = NULL WHERE id = 'maquereau-braise';
UPDATE products SET price = 4000, promoPrice = NULL WHERE id = 'maquereau-braise-3000';
UPDATE products SET price = 3000, promoPrice = NULL WHERE id = 'carpe-braise';
UPDATE products SET price = 5000, promoPrice = NULL WHERE id = 'carpe-braise-3000';
UPDATE products SET name = 'Saucisse grillée', portion = '1 saucisse', price = 1000, promoPrice = NULL WHERE id = 'saucisses-grillees';
UPDATE products SET portion = '1 brochette', price = 1000, promoPrice = NULL WHERE id = 'brochettes-grillees';

INSERT INTO products (id, name, portion, description, image, price, promoPrice, available, category, family, subcategory, categoryLabel) VALUES
  ('sol-braise', 'Sol braisé', '1 poisson', 'Sur commande via WhatsApp', '', 4000, NULL, 0, 'main', 'Poissons', 'Sol', ''),
  ('sol-braise-7000', 'Sol braisé', '1 poisson', 'Sur commande via WhatsApp', '', 7000, NULL, 0, 'main', 'Poissons', 'Sol', ''),
  ('assiette-saucisse-pommes', 'Assiette de saucisse', 'Avec pommes de terre', '', '', 1500, NULL, 1, 'main', 'Grillades', 'Assiette de saucisse', ''),
  ('assiette-saucisse-plantain', 'Assiette de saucisse', 'Avec plantain', '', '', 1500, NULL, 1, 'main', 'Grillades', 'Assiette de saucisse', ''),
  ('quart-poulet-2500', 'Quart de poulet', '1 quart de poulet', '', '', 2500, NULL, 1, 'main', 'Grillades', 'Quart de poulet', ''),
  ('quart-poulet-3000', 'Quart de poulet', '1 quart de poulet', '', '', 3000, NULL, 1, 'main', 'Grillades', 'Quart de poulet', ''),
  ('plantain', 'Plantain', '1 portion', '', '', 1000, NULL, 1, 'side', '', '', ''),
  ('33-export', '33 Export', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Bières', '', 'Boissons'),
  ('petite-guinness', 'Petite Guinness', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Bières', '', 'Boissons'),
  ('isenbeck', 'Isenbeck', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Bières', '', 'Boissons'),
  ('grande-guinness', 'Grande Guinness', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Bières', '', 'Boissons'),
  ('jus-top', 'Jus TOP', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Sans alcool', '', 'Boissons'),
  ('djino', 'Djino', '1 bouteille', '', '', 1000, NULL, 1, 'main', 'Sans alcool', '', 'Boissons')
ON CONFLICT(id) DO NOTHING;
