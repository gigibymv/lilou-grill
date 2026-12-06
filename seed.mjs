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
  {
    id: 'plantain',
    name: 'Plantains frits',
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
  {
    id: 'maquereau-braise', name: 'Maquereau braisé', subcategory: 'Maquereau',
    image: '/images/maquereau-braise.webp', prices: [2000, 4000], secondId: 'maquereau-braise-3000', available: true,
  },
  {
    id: 'carpe-braise', name: 'Carpe braisée', subcategory: 'Carpe',
    image: '/images/carpe-braise.webp', prices: [3000, 5000], secondId: 'carpe-braise-3000', available: true,
  },
  {
    id: 'sol-braise', name: 'Sole braisée', subcategory: 'Sole', image: '',
    prices: [4000, 7000], secondId: 'sol-braise-7000', available: false, description: 'Sur commande via WhatsApp',
  },
].flatMap(({ id, prices, secondId, description = '', ...fish }) => prices.map((price, index) => ({
  ...fish,
  id: index === 0 ? id : secondId,
  portion: '1 poisson',
  description,
  price,
  promoPrice: null,
  category: 'main',
  family: 'Poissons',
})))

const sausageComboName = 'Combo saucisse et complément'
const sausageComboDescription = 'Une saucisse avec des pommes de terre ou des plantains frits.'
const sausageGroup = 'Saucisse'

const demoMeats = [
  {
    id: 'saucisses-grillees',
    name: 'Une Saucisse simple',
    subcategory: sausageGroup,
    portion: '1 saucisse',
    image: '/images/saucisses-grillees.webp',
    price: 1000,
  },
  {
    id: 'brochettes-grillees',
    name: 'Brochettes de bœuf',
    portion: '1 brochette',
    image: '/images/brochettes-grillees.webp',
    price: 1000,
  },
  {
    id: 'assiette-saucisse-pommes',
    name: sausageComboName,
    subcategory: sausageGroup,
    description: sausageComboDescription,
    portion: 'Avec pommes de terre',
    price: 1500,
  },
  {
    id: 'assiette-saucisse-plantain',
    name: sausageComboName,
    subcategory: sausageGroup,
    description: sausageComboDescription,
    portion: 'Avec plantains frits',
    price: 1500,
  },
  {
    id: 'quart-poulet-2500',
    name: 'Quart de poulet',
    subcategory: 'Quart de poulet',
    portion: '1 quart de poulet',
    price: 2500,
  },
  {
    id: 'quart-poulet-3000',
    name: 'Quart de poulet',
    subcategory: 'Quart de poulet',
    portion: '1 quart de poulet',
    price: 3000,
  },
].map((product) => ({
  description: '', image: '', promoPrice: null, available: true, category: 'main', family: 'Viandes', ...product,
}))

const demoDrinks = [
  { id: '33-export', name: '33 Export', family: 'Bières' },
  { id: 'petite-guinness', name: 'Petite Guinness', family: 'Bières' },
  { id: 'isenbeck', name: 'Isenbeck', family: 'Bières' },
  { id: 'grande-guinness', name: 'Grande Guinness', family: 'Bières' },
  { id: 'jus-top', name: 'Jus TOP', family: 'Sans alcool' },
  { id: 'djino', name: 'Djino', family: 'Sans alcool' },
].map((product) => ({
  ...product, portion: '1 bouteille', description: '', image: '', price: 1000, promoPrice: null,
  available: true, category: 'main', categoryLabel: 'Boissons',
}))

export const demoProducts = [...demoFish, ...demoMeats, ...demoSides, ...demoDrinks]
