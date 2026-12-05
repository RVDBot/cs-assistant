'use client'

import type { ShipAddress } from '@/lib/shipping'

// No width here: a width in the shared classes would clash with the narrow fields' own width
// (w-full beats w-28 in the stylesheet), pushing the postcode/country row out of the sheet
const input = 'h-11 bg-surface-2 text-text-primary text-base md:text-sm px-3 rounded-lg outline-none border border-border focus:border-accent'

// The delivery address for a label: one street line (street + house number), like WooCommerce.
export default function AddressFields({ value, onChange }: { value: ShipAddress; onChange: (a: ShipAddress) => void }) {
  const set = (key: keyof ShipAddress) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [key]: e.target.value })
  return (
    <div className="space-y-2">
      <input aria-label="Naam" placeholder="Naam" autoComplete="off" value={value.name} onChange={set('name')} className={`${input} w-full`} />
      <input aria-label="Straat en huisnummer" placeholder="Straat en huisnummer" autoComplete="off" value={value.address_1} onChange={set('address_1')} className={`${input} w-full`} />
      <div className="flex gap-2">
        <input aria-label="Postcode" placeholder="Postcode" autoComplete="off" value={value.postcode} onChange={set('postcode')} className={`${input} w-28 shrink-0`} />
        <input aria-label="Plaats" placeholder="Plaats" autoComplete="off" value={value.city} onChange={set('city')} className={`${input} flex-1 min-w-0`} />
        <input aria-label="Land" placeholder="NL" autoComplete="off" maxLength={2} value={value.country}
          onChange={e => onChange({ ...value, country: e.target.value.toUpperCase() })} className={`${input} w-14 shrink-0 text-center`} />
      </div>
    </div>
  )
}
