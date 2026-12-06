import { demoProducts, demoSides } from '../seed.mjs'
import { productFields, productValues } from '../api-shared.mjs'

function sqlValue(value) {
  if (value === null) return 'NULL'
  return typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value)
}

const products = process.argv.includes('--sides-only') ? demoSides : demoProducts
const rows = products.map((product) =>
  `  (${[product.id, ...productValues(product)].map(sqlValue).join(', ')})`)

console.log(`INSERT INTO products (${productFields}) VALUES
${rows.join(',\n')}
ON CONFLICT(id) DO NOTHING;`)
