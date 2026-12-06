// The fix proposal for an order error: a corrected address (by Claude) or in-stock alternatives.
import { suggestAddressFix } from './claude'
import { getProduct, getVariations, recentCompletedOrders, type WcOrder } from './woocommerce'
import { addressExamples, pickAlternatives, variantLabel, type OrderErrorSuggestion, type StockLine } from './order-error'
import type { OrderErrorRow } from './order-errors'

function meta(order: WcOrder, key: string): string {
  const v = order.meta_data?.find(m => m.key === key)?.value
  return v == null ? '' : String(v)
}

export async function buildSuggestion(item: OrderErrorRow, order: WcOrder): Promise<OrderErrorSuggestion | null> {
  if (item.kind === 'address') {
    const s = order.shipping
    let examples: { address_1: string; address_2: string }[] = []
    try {
      examples = addressExamples(await recentCompletedOrders(), s.country)
    } catch { /* without examples Claude still sees the order */ }
    const fix = await suggestAddressFix({
      message: item.message,
      shipping: { address_1: s.address_1, address_2: s.address_2, postcode: s.postcode, city: s.city, country: s.country },
      houseNumber: meta(order, '_shipping_house_number'),
      addition: meta(order, '_shipping_house_number_addition'),
      examples,
    })
    const { explanation, ...address } = fix
    return { type: 'address', address, explanation }
  }

  if (item.kind === 'stock') {
    const items: StockLine[] = []
    for (const sku of item.skus) {
      const line = order.line_items.find(l => l.sku === sku)
      if (!line) {
        items.push({ sku, name: sku, variant: '', quantity: 0, alternatives: [] })
        continue
      }
      const product = line.product_id ? await getProduct(line.product_id) : null
      const name = product?.name || line.name
      let variant = ''
      let alternatives: StockLine['alternatives'] = []
      if (line.variation_id > 0 && line.product_id) {
        const variations = await getVariations(line.product_id)
        variant = variantLabel(variations.find(v => v.id === line.variation_id)?.attributes || [])
        alternatives = pickAlternatives(name, variations, item.skus)
      }
      items.push({ sku, name, variant, quantity: line.quantity, alternatives })
    }
    return { type: 'stock', items }
  }

  return null
}
