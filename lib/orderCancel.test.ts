import { describe, expect, it } from 'vitest'
import { ORDER_CANCEL_WINDOW_MS, withinCancelWindow } from './orderCancel'

describe('withinCancelWindow', () => {
  const t = Date.parse('2026-12-14T05:00:00Z')
  it('5분 안이면 허용, 넘으면 거절', () => {
    expect(withinCancelWindow('2026-12-14T05:00:00Z', t + ORDER_CANCEL_WINDOW_MS)).toBe(true)
    expect(withinCancelWindow('2026-12-14T05:00:00Z', t + ORDER_CANCEL_WINDOW_MS + 1)).toBe(false)
  })
  it('잘못된 시각은 거절', () => {
    expect(withinCancelWindow('nope', t)).toBe(false)
  })
})
