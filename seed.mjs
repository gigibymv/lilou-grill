export const legacyDemoProductsSnapshot = [
  {
    id: 'dorade-royale',
    name: 'Dorade royale',
    description: 'Dorade entière grillée, marinade citronnée et herbes fraîches.',
    portion: '1 poisson · env. 500 g',
    price: 7500,
    promoPrice: 5500,
    available: true,
  },
  {
    id: 'capitaine-braise',
    name: 'Capitaine braisé',
    description: 'Filet épais de capitaine saisi à la braise, avec une touche de piment doux.',
    portion: '1 portion · env. 350 g',
    price: 8000,
    promoPrice: 6500,
    available: true,
  },
  {
    id: 'tilapia-grille',
    name: 'Tilapia grillé',
    description: 'Tilapia entier à la peau croustillante, mariné aux épices maison.',
    portion: '1 poisson · env. 400 g',
    price: 6000,
    promoPrice: 4500,
    available: true,
  },
  {
    id: 'thiof-grille',
    name: 'Thiof grillé',
    description: 'Mérou grillé à la chair ferme, relevé de persil et de citron vert.',
    portion: '1 portion · env. 400 g',
    price: 8500,
    promoPrice: null,
    available: true,
  },
  {
    id: 'brochettes-thon',
    name: 'Brochettes de thon',
    description: 'Deux brochettes de thon aux épices, cuites sur la braise.',
    portion: '2 brochettes · env. 300 g',
    price: 6500,
    promoPrice: null,
    available: true,
  },
  {
    id: 'bar-entier',
    name: 'Bar entier',
    description: 'Bar entier délicatement grillé, accompagné de citron et d’herbes.',
    portion: '1 poisson · env. 550 g',
    price: 9000,
    promoPrice: null,
    available: false,
  },
].map((product) => ({ ...product, image: `/images/${product.id}.webp` }))

export const demoSides = [
  {
    id: 'baton-de-manioc',
    name: 'Bâton de manioc',
    description: '',
    portion: '1 bâton',
    image: '',
    price: 500,
    promoPrice: null,
    available: true,
    category: 'side',
  },
  {
    id: 'frites-de-pommes-de-terre',
    name: 'Frites de pommes de terre',
    description: '',
    portion: '1 portion',
    image: '',
    price: 1000,
    promoPrice: null,
    available: true,
    category: 'side',
  },
]

const demoFish = [
  { id: 'maquereau-braise', name: 'Maquereau braisé', subcategory: 'Maquereau' },
  { id: 'carpe-braise', name: 'Carpe braisée', subcategory: 'Carpe' },
].flatMap(({ id, ...fish }) => [2500, 3000].map((price) => ({
  ...fish,
  id: price === 2500 ? id : `${id}-3000`,
  image: `/images/${id}.webp`,
  portion: '1 poisson',
  description: '',
  price,
  promoPrice: null,
  available: true,
  category: 'main',
  family: 'Poissons',
})))

const demoGrillades = [
  {
    id: 'saucisses-grillees',
    name: 'Saucisses grillées',
    description: '',
    portion: '2 saucisses',
    price: 2500,
    promoPrice: null,
    available: true,
  },
  {
    id: 'brochettes-grillees',
    name: 'Brochette de bœuf',
    description: '',
    portion: '2 brochettes',
    price: 3500,
    promoPrice: 3000,
    available: true,
  },
].map((product) => ({ ...product, image: `/images/${product.id}.webp`, category: 'main', family: 'Grillades' }))

export const demoProducts = [...demoFish, ...demoGrillades, ...demoSides]
