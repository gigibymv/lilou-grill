UPDATE products
SET name = 'Une Saucisse simple'
WHERE id = 'saucisses-grillees';

UPDATE products
SET name = 'Combo saucisse et complément',
    subcategory = 'Combo saucisse et complément',
    description = 'Une saucisse avec des pommes de terre ou du plantain.'
WHERE id IN ('assiette-saucisse-pommes', 'assiette-saucisse-plantain');
