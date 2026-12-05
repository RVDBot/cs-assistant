'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Loader2, X } from 'lucide-react'
import { renderScale } from '@/lib/pdf-view'

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

// pdf.js is only loaded when a pdf is opened; the legacy build also runs on older iPhones
let pdfjsLoading: Promise<PdfJs> | null = null
function loadPdfJs(): Promise<PdfJs> {
  pdfjsLoading ??= import('pdfjs-dist/legacy/build/pdf.mjs')
    .then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(
        new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url),
        { type: 'module' },
      )
      return pdfjs
    })
    .catch(e => { pdfjsLoading = null; throw e })
  return pdfjsLoading
}

// A pdf full screen inside the app, with its own close button: in the app on a phone there
// is no browser bar, so a pdf opened as a page could not be closed again.
export default function PdfViewer({ src, filename, onClose }: { src: string; filename: string; onClose: () => void }) {
  const pagesRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const box = pagesRef.current
    if (!box) return
    let cancelled = false
    let destroy: (() => void) | null = null
    box.replaceChildren()
    setState('loading')

    ;(async () => {
      try {
        const pdfjs = await loadPdfJs()
        const task = pdfjs.getDocument({ url: src })
        destroy = () => { void task.destroy() }
        const doc = await task.promise
        for (let n = 1; n <= doc.numPages; n++) {
          if (cancelled) return
          const page = await doc.getPage(n)
          const base = page.getViewport({ scale: 1 })
          const scale = renderScale({ pageWidth: base.width, pageHeight: base.height, boxWidth: box.clientWidth, pixelRatio: window.devicePixelRatio })
          const viewport = page.getViewport({ scale })
          const canvas = document.createElement('canvas')
          canvas.width = Math.floor(viewport.width)
          canvas.height = Math.floor(viewport.height)
          canvas.className = 'block w-full h-auto bg-white rounded-sm shadow-lg'
          canvas.setAttribute('aria-label', `Pagina ${n} van ${doc.numPages}`)
          box.appendChild(canvas)
          await page.render({ canvas, viewport }).promise
          // Show the first page as soon as it is there; the rest follows below it
          if (n === 1 && !cancelled) setState('ready')
        }
      } catch (e) {
        if (!cancelled) {
          console.error('[pdf] Tonen mislukt:', e)
          setState('error')
        }
      }
    })()

    return () => { cancelled = true; destroy?.() }
  }, [src])

  const button = 'p-2 rounded-full text-white hover:bg-white/15 transition-colors'

  return (
    <div role="dialog" aria-modal="true" aria-label={filename} className="fixed inset-0 z-[60] flex flex-col bg-neutral-800">
      <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] bg-black/70 text-white shrink-0">
        <FileText className="w-4 h-4 shrink-0 text-white/70" />
        <span className="flex-1 min-w-0 truncate text-sm">{filename}</span>
        <a href={src} download={filename} className={button} title="Download" aria-label="Download">
          <Download className="w-5 h-5" />
        </a>
        <button type="button" onClick={onClose} className={button} title="Sluiten" aria-label="Sluiten">
          <X className="w-6 h-6" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-2 py-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div ref={pagesRef} className={`mx-auto w-full max-w-3xl space-y-3 ${state === 'error' ? 'hidden' : ''}`} />
        {state === 'loading' && (
          <div className="flex items-center justify-center gap-2 py-16 text-white/70 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> Pdf laden…
          </div>
        )}
        {state === 'error' && (
          <div className="flex flex-col items-center gap-3 py-16 text-center text-white/80 text-sm">
            <p>Deze pdf kan hier niet getoond worden.</p>
            <a href={src} download={filename} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/15 hover:bg-white/25 text-white">
              <Download className="w-4 h-4" /> Download
            </a>
          </div>
        )}
      </div>
    </div>
  )
}
