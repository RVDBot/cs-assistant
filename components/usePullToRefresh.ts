'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { dragAxis } from '@/lib/carousel'
import { pullOffset, wheelStep, PULL_TRIGGER, WHEEL_GESTURE_GAP, WHEEL_IDLE, type WheelPull } from '@/lib/pull-refresh'

/**
 * Pull down at the top of a scroll box to refresh: with a finger on a touch screen, or by
 * scrolling up further at the top with a trackpad or mouse wheel. Returns how far the box
 * is pulled down, whether the finger is still on it, whether it was pulled far enough to
 * refresh on letting go (as on iOS, the spinner turns from then on) and whether a refresh runs.
 * The box should have `overscroll-y-none`, so the phone's own bounce does not take the pull.
 */
export function usePullToRefresh(scrollRef: RefObject<HTMLElement | null>, onRefresh: () => Promise<void>) {
  const [pull, setPull] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [armed, setArmed] = useState(false)
  const refreshRef = useRef(onRefresh)
  refreshRef.current = onRefresh

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let start: { x: number; y: number } | null = null
    let axis: 'x' | 'y' | null = null
    let offset = 0
    let reached = false
    let busy = false
    let wheel: WheelPull = WHEEL_IDLE
    let wheelSettle: ReturnType<typeof setTimeout> | null = null

    const reset = () => { start = null; axis = null; offset = 0; reached = false; setDragging(false); setArmed(false) }

    const refresh = async () => {
      busy = true
      setDragging(false)
      setRefreshing(true)
      setPull(PULL_TRIGGER)
      try {
        await refreshRef.current()
      } finally {
        busy = false
        setPull(0)
        // The spinner keeps turning while the list slides back up (300 ms) and fades out
        setTimeout(() => setRefreshing(false), 300)
      }
    }

    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || el.scrollTop > 0) { start = null; return }
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      axis = null
      offset = 0
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1) { reset(); setPull(0); return }
      const dx = e.touches[0].clientX - start.x
      const dy = e.touches[0].clientY - start.y
      if (!axis) {
        axis = dragAxis(dx, dy)
        if (!axis) return
        // Only straight down from the very top: anything else is normal scrolling
        if (axis !== 'y' || dy < 0 || el.scrollTop > 0) { start = null; return }
        setDragging(true)
      }
      offset = pullOffset(dy)
      if (e.cancelable) e.preventDefault()
      setPull(offset)
      // Once far enough it refreshes on letting go, also when pulled back up a little
      if (!reached && offset >= PULL_TRIGGER) { reached = true; setArmed(true) }
    }
    const onEnd = async () => {
      if (!start) return
      const go = axis === 'y' && reached
      reset()
      if (!go) { setPull(0); return }
      await refresh()
    }
    const onCancel = () => { if (start) { reset(); setPull(0) } }

    // Trackpad or mouse wheel: no letting go, so it refreshes as soon as it is far enough
    const onWheel = (e: WheelEvent) => {
      const now = performance.now()
      if (busy) { wheel = { ...WHEEL_IDLE, lastAt: now }; return } // the rest of this scroll is ignored
      wheel = wheelStep(wheel, { now, deltaY: e.deltaY, atTop: el.scrollTop <= 0, deltaMode: e.deltaMode })
      if (wheelSettle) { clearTimeout(wheelSettle); wheelSettle = null }
      if (wheel.offset <= 0) { if (!start) setPull(0); return }
      if (wheel.offset >= PULL_TRIGGER) {
        wheel = { ...WHEEL_IDLE, lastAt: now }
        void refresh()
        return
      }
      setDragging(true)
      setPull(wheel.offset)
      // Not far enough and the scrolling stopped: spring back
      wheelSettle = setTimeout(() => { wheel = WHEEL_IDLE; setDragging(false); setPull(0) }, WHEEL_GESTURE_GAP)
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    el.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      if (wheelSettle) clearTimeout(wheelSettle)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [scrollRef])

  return { pull, dragging, armed, refreshing }
}
