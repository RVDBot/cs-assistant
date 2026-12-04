'use client'

import type { LightboxItem } from './Lightbox'

// Photos sent together, as one block like WhatsApp shows them: two side by side, three as
// one wide and two small, four in a square; from five on the last tile says how many more.
export default function PhotoAlbum({ items, onOpen }: { items: LightboxItem[]; onOpen: (index: number) => void }) {
  const shown = items.slice(0, 4)
  const more = items.length - shown.length
  const tile = (i: number) =>
    items.length === 2 ? 'aspect-[3/4]' : items.length === 3 && i === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-square'
  return (
    <div className="grid grid-cols-2 gap-0.5 w-60 sm:w-72 max-w-full rounded-md overflow-hidden">
      {shown.map((item, i) => (
        <button
          key={item.src}
          type="button"
          onClick={() => onOpen(i)}
          aria-label={`Foto ${i + 1} van ${items.length} vergroten`}
          className={`relative block bg-surface-2 hover:opacity-90 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${tile(i)}`}
        >
          <img src={item.src} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          {more > 0 && i === shown.length - 1 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white text-2xl font-semibold">+{more}</span>
          )}
        </button>
      ))}
    </div>
  )
}
