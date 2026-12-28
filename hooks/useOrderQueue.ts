'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ORDER_QUEUE_KEY, addToQueue, parseQueue, postOrder, removeFromQueue, type QueuedOrder } from '@/lib/orderQueue'

const RETRY_MS = 15_000

/**
 * 저장 대기 주문 — 보관하고, 연결되면(online·화면 복귀·15초마다) 차례로 저장한다.
 * onSaved는 한 번에 저장된 건수를 알린다.
 */
export function useOrderQueue(onSaved: (count: number) => void) {
  const [queue, setQueue] = useState<QueuedOrder[]>([])
  const [flushing, setFlushing] = useState(false)
  // 서버가 거절한 이유(로그인 만료 등) — 자동으로 풀리지 않을 수 있어 화면에 보여준다
  const [rejected, setRejected] = useState<string | null>(null)
  const flushingRef = useRef(false)
  const onSavedRef = useRef(onSaved)
  useEffect(() => { onSavedRef.current = onSaved }, [onSaved])

  // 원본은 localStorage — 다른 탭에서 바꿨어도 읽고 나서 고쳐 쓴다
  const update = useCallback((fn: (q: QueuedOrder[]) => QueuedOrder[]) => {
    let next: QueuedOrder[] = []
    try {
      next = fn(parseQueue(localStorage.getItem(ORDER_QUEUE_KEY)))
      if (next.length) localStorage.setItem(ORDER_QUEUE_KEY, JSON.stringify(next))
      else localStorage.removeItem(ORDER_QUEUE_KEY)
    } catch { return false }
    setQueue(next)
    return true
  }, [])

  const flush = useCallback(async () => {
    if (flushingRef.current) return
    let pending: QueuedOrder[] = []
    try { pending = parseQueue(localStorage.getItem(ORDER_QUEUE_KEY)) } catch { /* ignore */ }
    if (!pending.length) return
    flushingRef.current = true
    setFlushing(true)
    let saved = 0
    let reason: string | null = null
    for (const order of pending) {
      try {
        const res = await postOrder(order)
        if (res.success) { update((q) => removeFromQueue(q, order.requestId)); saved++ }
        else reason = res.error ?? '저장하지 못했어요'
      } catch { reason = null; break } // 아직 연결이 안 됐다 — 다음 차례에 다시
    }
    setRejected(reason)
    flushingRef.current = false
    setFlushing(false)
    if (saved) onSavedRef.current(saved)
  }, [update])

  useEffect(() => {
    update((q) => q)
    void flush()
    const onVisible = () => { if (document.visibilityState === 'visible') void flush() }
    const onStorage = (e: StorageEvent) => { if (e.key === ORDER_QUEUE_KEY) setQueue(parseQueue(e.newValue)) }
    const onOnline = () => { void flush() }
    window.addEventListener('online', onOnline)
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [flush, update])

  const hasQueue = queue.length > 0
  useEffect(() => {
    if (!hasQueue) return undefined
    const id = window.setInterval(() => { void flush() }, RETRY_MS)
    return () => window.clearInterval(id)
  }, [hasQueue, flush])

  return {
    queue, flushing, rejected, flush,
    /** 보관에 실패하면(저장 공간 막힘) false — 부르는 쪽이 장바구니를 되돌린다 */
    enqueue: useCallback((order: QueuedOrder) => update((q) => addToQueue(q, order)), [update]),
    discard: useCallback((requestId: string) => update((q) => removeFromQueue(q, requestId)), [update]),
  }
}
