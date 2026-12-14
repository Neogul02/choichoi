import { describe, expect, it } from 'vitest'
import { canEditAvailability, nextAvailabilityMark } from './availability'

describe('nextAvailabilityMark', () => {
  it('미응답 → 가능 → 불가 → 미응답', () => {
    expect(nextAvailabilityMark(null)).toBe(true)
    expect(nextAvailabilityMark(true)).toBe(false)
    expect(nextAvailabilityMark(false)).toBe(null)
  })
})

describe('canEditAvailability', () => {
  it('오늘부터만', () => {
    expect(canEditAvailability('2026-12-13', '2026-12-14')).toBe(false)
    expect(canEditAvailability('2026-12-14', '2026-12-14')).toBe(true)
    expect(canEditAvailability('2027-01-02', '2026-12-14')).toBe(true)
  })
})
