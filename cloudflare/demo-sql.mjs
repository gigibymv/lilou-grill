import { demoProducts, demoSides } from '../seed.mjs'

function sqlValue(value) {
  if (value === null) return 'NULL'
  return typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value)
}

const products = process.argv.includes('--sides-only') ? demoSides : demoProducts
const rows = products.map(({ id, name, portion, description, image, price, promoPrice, available, category }) => {
  const values = [id, name, portion, description, image, price, promoPrice, Number(available), category]
  return `  (${values.map(sqlValue).join(', ')})`
})

console.log(`INSERT INTO products (id, name, portion, description, image, price, promoPrice, available, category) VALUES
${rows.join(',\n')}
ON CONFLICT(id) DO NOTHING;`)
