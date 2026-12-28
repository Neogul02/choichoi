import type { OrderItemInput } from './supabase'
import type { SaveOrderResponse } from '@/types/api'

// 인터넷이 끊긴 동안 받은 결제를 기기에 보관했다가, 연결되면 결제한 시각 그대로 저장한다.
// localStorage라 새로고침·앱 종료·로그아웃 뒤에도 남는다. 같은 requestId로 다시 보내므로 두 번 저장되지 않는다.
export const ORDER_QUEUE_KEY = 'choichoi_order_queue'
/** 결제 응답을 기다리는 한도 — 넘기면 보관하고 다음 손님을 받는다 */
export const ORDER_TIMEOUT_MS = 12_000
/** 서버가 받아 주는 보관 기간 — 이보다 오래된 결제 시각은 거절한다 */
export const LATE_ORDER_MAX_MS = 7 * 24 * 60 * 60 * 1000

export interface PosOrder {
  requestId: string
  popupId: string
  items: OrderItemInput[]
  totalPrice: number
  cashierName?: string
  /** 보관했다 보내는 주문만 — 실제 결제 시각(ISO). 비우면 서버가 지금 시각을 쓴다 */
  paidAt?: string
}
export type QueuedOrder = PosOrder & { paidAt: string }

/** 결제 저장 요청. 연결 실패·시간 초과·서버 장애는 throw, 서버가 거절한 이유가 있으면 { success: false } */
export async function postOrder(order: PosOrder): Promise<SaveOrderResponse> {
  const r = await fetch('/api/pos/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(order),
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
  })
  if (!r.headers.get('content-type')?.includes('application/json')) throw new Error(`결제 저장 실패 (${r.status})`)
  return r.json()
}

export function parseQueue(raw: string | null): QueuedOrder[] {
  if (!raw) return []
  try {
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list)) return []
    return list.filter((o): o is QueuedOrder =>
      !!o && typeof o.requestId === 'string' && typeof o.popupId === 'string' && typeof o.paidAt === 'string'
      && typeof o.totalPrice === 'number' && Array.isArray(o.items) && o.items.length > 0)
  } catch {
    return []
  }
}

/** 이미 있는 주문은 다시 넣지 않는다(처음 결제한 시각을 지킨다) */
export const addToQueue = (queue: QueuedOrder[], order: QueuedOrder) =>
  queue.some((o) => o.requestId === order.requestId) ? queue : [...queue, order]

export const removeFromQueue = (queue: QueuedOrder[], requestId: string) => queue.filter((o) => o.requestId !== requestId)

/** 보관했던 주문의 결제 시각이 쓸 만한지 — 미래(기기 시계 오차 1분 허용)이거나 너무 오래됐으면 거절 */
export function isAcceptablePaidAt(paidAt: string, nowMs: number): boolean {
  const t = Date.parse(paidAt)
  return Number.isFinite(t) && t <= nowMs + 60_000 && nowMs - t <= LATE_ORDER_MAX_MS
}
