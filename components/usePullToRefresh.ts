'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { dragAxis } from '@/lib/carousel'
import { pullOffset, PULL_TRIGGER } from '@/lib/pull-refresh'

/**
 * Pull down at the top of a scroll box to refresh (touch screens). Returns how far the box
 * is pulled down, whether the finger is still on it, and whether a refresh is running.
 * The box should have `overscroll-y-none`, so the phone's own bounce does not take the pull.
 */
export function usePullToRefresh(scrollRef: RefObject<HTMLElement | null>, onRefresh: () => Promise<void>) {
  const [pull, setPull] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const refreshRef = useRef(onRefresh)
  refreshRef.current = onRefresh

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let start: { x: number; y: number } | null = null
    let axis: 'x' | 'y' | null = null
    let offset = 0
    let busy = false

    const reset = () => { start = null; axis = null; offset = 0; setDragging(false) }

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
    }
    const onEnd = async () => {
      if (!start) return
      const pulled = axis === 'y' ? offset : 0
      reset()
      if (pulled < PULL_TRIGGER) { setPull(0); return }
      busy = true
      setRefreshing(true)
      setPull(PULL_TRIGGER)
      try {
        await refreshRef.current()
      } finally {
        busy = false
        setRefreshing(false)
        setPull(0)
      }
    }
    const onCancel = () => { if (start) { reset(); setPull(0) } }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [scrollRef])

  return { pull, dragging, refreshing }
}
