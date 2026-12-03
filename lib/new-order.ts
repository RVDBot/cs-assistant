// Builds a WooCommerce order for a shipping to-do: the team adds the product in WordPress and
// saves. Without imports, so tests/ can load this file directly with `node --test`.

/** Same shape as ShipAddress in lib/shipping.ts. */
interface Address {
  name: string
  address_1: string
  postcode: string
  city: string
  country: string
}

/** A billing address as WooCommerce returns it on an order. */
export interface WooBilling {
  first_name: string
  last_name: string
  address_1: string
  address_2: string
  city: string
  postcode: string
  country: string
  email?: string
  phone?: string
}

export function splitName(name: string): { first_name: string; last_name: string } {
  const [first = '', ...rest] = name.trim().split(/\s+/)
  return { first_name: first, last_name: rest.join(' ') }
}

function wooAddress(a: Address) {
  return { ...splitName(a.name), address_1: a.address_1, address_2: '', postcode: a.postcode, city: a.city, country: a.country }
}

// WooCommerce refuses an empty email, so empty contact fields are left out
function withContact<T extends object>(address: T, email: string, phone: string): T & { email?: string; phone?: string } {
  return { ...address, ...(email ? { email } : {}), ...(phone ? { phone } : {}) }
}

/**
 * Pending, so WooCommerce does not mail the customer yet. Ships to the to-do address; the
 * billing comes from the customer's newest order, else it is the shipping address.
 */
export function newOrderBody(input: { shipping: Address; billing: WooBilling | null; email: string; phone: string; customerId: number }) {
  const shipping = wooAddress(input.shipping)
  const b = input.billing
  const billing = b
    ? withContact(b, b.email || input.email, b.phone || input.phone)
    : withContact(shipping, input.email, input.phone)
  return {
    status: 'pending' as const,
    ...(input.customerId > 0 ? { customer_id: input.customerId } : {}),
    billing,
    shipping,
  }
}

export function orderNote(product: string): string {
  const p = product.trim()
  return p ? `Aangemaakt vanuit de CS-app. Mee te sturen: ${p}.` : 'Aangemaakt vanuit de CS-app.'
}
