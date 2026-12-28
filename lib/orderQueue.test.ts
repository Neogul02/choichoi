import { describe, expect, it } from 'vitest'
import { LATE_ORDER_MAX_MS, addToQueue, isAcceptablePaidAt, parseQueue, removeFromQueue, type QueuedOrder } from './orderQueue'

const order = (requestId: string, paidAt = '2026-12-28T05:00:00.000Z'): QueuedOrder => ({
  requestId, popupId: '1', items: [{ id: 1, name: '딸기산도', price: 9500, count: 1 }], totalPrice: 9500, paidAt,
})

describe('저장 대기 주문', () => {
  it('저장했다 읽어도 그대로, 깨진 값은 버린다', () => {
    expect(parseQueue(JSON.stringify([order('a'), { requestId: 'b' }, null]))).toEqual([order('a')])
    expect(parseQueue('{')).toEqual([])
    expect(parseQueue('{"a":1}')).toEqual([])
    expect(parseQueue(null)).toEqual([])
  })
  it('같은 주문은 한 번만, 처음 결제 시각을 지킨다', () => {
    const q = addToQueue([order('a')], order('a', '2026-12-28T06:00:00.000Z'))
    expect(q).toEqual([order('a')])
    expect(removeFromQueue(addToQueue(q, order('b')), 'a')).toEqual([order('b')])
  })
  it('결제 시각은 7일 안의 과거만 받는다', () => {
    const now = Date.parse('2026-12-28T05:00:00Z')
    expect(isAcceptablePaidAt('2026-12-28T04:00:00Z', now)).toBe(true)
    expect(isAcceptablePaidAt('2026-12-28T05:00:30Z', now)).toBe(true)
    expect(isAcceptablePaidAt('2026-12-28T05:05:00Z', now)).toBe(false)
    expect(isAcceptablePaidAt(new Date(now - LATE_ORDER_MAX_MS - 1).toISOString(), now)).toBe(false)
    expect(isAcceptablePaidAt('어제', now)).toBe(false)
  })
})
