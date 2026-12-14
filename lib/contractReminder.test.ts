import { describe, expect, it } from 'vitest'
import { daysWaitingForSign, overdueUnsigned } from './contractReminder'

describe('daysWaitingForSign', () => {
  it('KST 날짜 기준으로 센다 — UTC 15시 이후 발급은 다음 날', () => {
    expect(daysWaitingForSign('2026-12-10T14:59:00Z', '2026-12-10')).toBe(0)
    expect(daysWaitingForSign('2026-12-10T15:00:00Z', '2026-12-11')).toBe(0)
    expect(daysWaitingForSign('2026-12-10T03:00:00Z', '2026-12-13')).toBe(3)
  })
  it('미래 발급은 0', () => {
    expect(daysWaitingForSign('2026-12-20T03:00:00Z', '2026-12-13')).toBe(0)
  })
})

describe('overdueUnsigned', () => {
  it('서명한 것과 기준 미만은 빼고 오래된 순', () => {
    const list = [
      { id: 'a', worker_signed_at: null, issued_at: '2026-12-12T03:00:00Z' },
      { id: 'b', worker_signed_at: '2026-12-01T00:00:00Z', issued_at: '2026-11-01T03:00:00Z' },
      { id: 'c', worker_signed_at: null, issued_at: '2026-12-01T03:00:00Z' },
      { id: 'd', worker_signed_at: null, issued_at: '2026-12-11T03:00:00Z' },
    ]
    expect(overdueUnsigned(list, '2026-12-13').map(c => [c.id, c.waitingDays])).toEqual([['c', 12], ['d', 2]])
  })
})
