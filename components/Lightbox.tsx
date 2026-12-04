'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'

export interface LightboxItem {
  src: string
  filename: string
}

// A photo full screen. With more photos (an album): arrows and the arrow keys on desktop,
// swiping on a phone. Escape or a tap next to the photo closes it.
export default function Lightbox({ items, start, onClose }: { items: LightboxItem[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), items.length - 1))
  const touchX = useRef<number | null>(null)
  const many = items.length > 1
  const go = useCallback((step: number) => setIndex(i => (i + step + items.length) % items.length), [items.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (many && e.key === 'ArrowLeft') go(-1)
      else if (many && e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, many, onClose])

  const item = items[index]
  if (!item) return null
  const button = 'p-2 bg-black/60 rounded-full text-white hover:bg-black/80 transition-colors'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={many ? `Foto ${index + 1} van ${items.length}` : 'Foto'}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 select-none"
      onClick={onClose}
      onTouchStart={e => { touchX.current = e.touches[0].clientX }}
      onTouchEnd={e => {
        const from = touchX.current
        touchX.current = null
        if (!many || from === null) return
        const dx = e.changedTouches[0].clientX - from
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1)
      }}
    >
      <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <span className="text-white/80 text-sm tabular-nums">{many ? `${index + 1} / ${items.length}` : ''}</span>
        <div className="flex gap-2">
          <a href={item.src} download={item.filename} onClick={e => e.stopPropagation()} className={button} title="Download" aria-label="Download">
            <Download className="w-5 h-5" />
          </a>
          <button type="button" onClick={onClose} className={button} title="Sluiten" aria-label="Sluiten">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <img
        key={item.src}
        src={item.src}
        alt={many ? `Foto ${index + 1} van ${items.length}` : 'Foto'}
        className="max-w-[92vw] max-h-[80vh] md:max-w-[80vw] md:max-h-[85vh] object-contain rounded-lg"
        onClick={e => e.stopPropagation()}
      />

      {many && (
        <>
          <button
            type="button"
            onClick={e => { e.stopPropagation(); go(-1) }}
            aria-label="Vorige foto"
            className={`hidden md:flex absolute left-4 top-1/2 -translate-y-1/2 ${button}`}
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={e => { e.stopPropagation(); go(1) }}
            aria-label="Volgende foto"
            className={`hidden md:flex absolute right-4 top-1/2 -translate-y-1/2 ${button}`}
          >
            <ChevronRight className="w-6 h-6" />
          </button>
          <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1.5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {items.map((it, i) => (
              <span key={it.src} className={`w-1.5 h-1.5 rounded-full ${i === index ? 'bg-white' : 'bg-white/35'}`} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
