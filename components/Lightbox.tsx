'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react'
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { dragAxis, dragOffset, settleIndex } from '@/lib/carousel'

export interface LightboxItem {
  src: string
  filename: string
}

interface Drag {
  pointerId: number
  x: number
  y: number
  t: number
  axis: 'x' | 'y' | null
}

// A photo full screen. With more photos (an album) they sit side by side on a strip: it follows
// the finger (or mouse) and slides on to the next photo or back on release. Arrows and the arrow
// keys on desktop. Escape or a tap next to the photo closes it.
export default function Lightbox({ items, start, onClose }: { items: LightboxItem[]; start: number; onClose: () => void }) {
  const count = items.length
  const many = count > 1
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), count - 1))
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  // A drag ends with a click on some browsers; that click must not close the viewer
  const swallowClick = useRef(false)

  const go = useCallback((step: number) => setIndex(i => Math.min(Math.max(i + step, 0), count - 1)), [count])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, onClose])

  const stopDrag = () => {
    drag.current = null
    setDragging(false)
    setDx(0)
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    swallowClick.current = false
    if (drag.current) { stopDrag(); return } // a second finger (pinch): no swipe
    if (!many || (e.pointerType === 'mouse' && e.button !== 0)) return
    drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, axis: null }
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    const moveX = e.clientX - d.x
    if (!d.axis) {
      d.axis = dragAxis(moveX, e.clientY - d.y)
      if (!d.axis) return
      swallowClick.current = true
      if (d.axis === 'x') {
        rootRef.current?.setPointerCapture(e.pointerId)
        setDragging(true)
      }
    }
    if (d.axis === 'x') setDx(dragOffset({ index, count, dx: moveX }))
  }

  const onPointerUp = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (d.axis === 'x') {
      const width = rootRef.current?.clientWidth || window.innerWidth
      setIndex(settleIndex({ index, count, dx: e.clientX - d.x, width, ms: e.timeStamp - d.t }))
    }
    stopDrag()
  }

  const onBackdropClick = (e: ReactMouseEvent) => {
    if (swallowClick.current) { swallowClick.current = false; e.stopPropagation(); return }
    onClose()
  }

  const item = items[index]
  if (!item) return null
  const button = 'p-2 bg-black/60 rounded-full text-white hover:bg-black/80 transition-colors'

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={many ? `Foto ${index + 1} van ${count}` : 'Foto'}
      className="fixed inset-0 z-[60] bg-black/90 select-none overflow-hidden touch-none"
      onClick={onBackdropClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={stopDrag}
    >
      <div
        className={`absolute inset-0 flex ${dragging ? '' : 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'}`}
        style={{ transform: `translate3d(calc(${-index * 100}% + ${dx}px), 0, 0)` }}
      >
        {items.map((it, i) => (
          <div key={it.src} className="w-full h-full shrink-0 flex items-center justify-center" aria-hidden={i !== index}>
            {/* Only this photo and its neighbours, so the next one is there when it slides in */}
            {Math.abs(i - index) <= 1 && (
              <img
                src={it.src}
                alt={many ? `Foto ${i + 1} van ${count}` : 'Foto'}
                draggable={false}
                className="max-w-[92vw] max-h-[80vh] md:max-w-[80vw] md:max-h-[85vh] object-contain rounded-lg"
                onClick={e => e.stopPropagation()}
              />
            )}
          </div>
        ))}
      </div>

      <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <span className="text-white/80 text-sm tabular-nums">{many ? `${index + 1} / ${count}` : ''}</span>
        <div className="flex gap-2">
          <a href={item.src} download={item.filename} onClick={e => e.stopPropagation()} className={button} title="Download" aria-label="Download">
            <Download className="w-5 h-5" />
          </a>
          <button type="button" onClick={e => { e.stopPropagation(); onClose() }} className={button} title="Sluiten" aria-label="Sluiten">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {many && (
        <>
          {index > 0 && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); go(-1) }}
              aria-label="Vorige foto"
              className={`hidden md:flex absolute left-4 top-1/2 -translate-y-1/2 ${button}`}
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}
          {index < count - 1 && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); go(1) }}
              aria-label="Volgende foto"
              className={`hidden md:flex absolute right-4 top-1/2 -translate-y-1/2 ${button}`}
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
          <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1.5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none">
            {items.map((it, i) => (
              <span key={it.src} className={`h-1.5 rounded-full transition-all duration-300 ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/35'}`} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
