'use client'

import { useEffect, useRef, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { buildEmailSrcDoc, hasRemoteImages } from '@/lib/email-frame'

// Shows an email's HTML in a sandboxed frame. No 'allow-scripts': nothing in the email
// can run, and its styling cannot reach the app around it. 'allow-same-origin' only lets
// this component measure the content height. Links open in a new tab via <base target>.
// Remote images (tracking pixels) stay blocked until the reader asks for them.
export default function EmailFrame({ html }: { html: string }) {
  const [loadImages, setLoadImages] = useState(false)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const remote = hasRemoteImages(html)

  function attach() {
    const frame = frameRef.current
    const doc = frame?.contentDocument
    if (!frame || !doc?.body) return
    const resize = () => { frame.style.height = `${doc.documentElement.scrollHeight}px` }
    resize()
    observer.current?.disconnect()
    observer.current = new ResizeObserver(resize)
    observer.current.observe(doc.body)
  }

  useEffect(() => () => observer.current?.disconnect(), [])

  return (
    <div className="space-y-1">
      {remote && !loadImages && (
        <button
          type="button"
          onClick={() => setLoadImages(true)}
          className="flex items-center gap-1 text-[11px] text-text-tertiary hover:text-text-primary"
        >
          <ImageIcon className="w-3 h-3" /> Afbeeldingen laden
        </button>
      )}
      <iframe
        key={loadImages ? 'images' : 'plain'}
        ref={frameRef}
        title="E-mail"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={buildEmailSrcDoc(html, { loadRemoteImages: loadImages })}
        onLoad={attach}
        className="w-full block border-0"
        style={{ height: 40 }}
      />
    </div>
  )
}
