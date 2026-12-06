UPDATE products SET subcategory = 'Saucisse'
WHERE id IN ('saucisses-grillees', 'assiette-saucisse-pommes', 'assiette-saucisse-plantain');

UPDATE products SET name = 'Brochettes de bœuf'
WHERE id = 'brochettes-grillees';

UPDATE products SET name = 'Plantains frits'
WHERE id = 'plantain';

UPDATE products SET portion = 'Avec plantains frits'
WHERE id = 'assiette-saucisse-plantain';

UPDATE products SET description = 'Une saucisse avec des pommes de terre ou des plantains frits.'
WHERE id IN ('assiette-saucisse-pommes', 'assiette-saucisse-plantain');
