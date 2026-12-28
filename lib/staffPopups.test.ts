import { describe, expect, it } from 'vitest'
import { assignRangeOf, homePopupAfterJoin, withUnitPreferences, worksAtPopup } from './staffPopups'
import type { StaffProfile } from '@/types/database'

const TODAY = '2026-12-28'
const ended = { id: 1, start_date: '2026-10-01', end_date: '2026-10-15' }
const running = { id: 2, start_date: '2026-12-18', end_date: '2026-12-31' }
const coming = { id: 3, start_date: '2027-01-02', end_date: '2027-01-17' }
const all = [ended, running, coming]

describe('worksAtPopup', () => {
  it('대표 소속이나 배정 이력 중 하나만 있어도 그 팝업 직원이다', () => {
    const map = new Map([[7, new Set([3])]])
    expect(worksAtPopup({ id: 7, popup_id: 2 }, 2, map)).toBe(true)
    expect(worksAtPopup({ id: 7, popup_id: 2 }, 3, map)).toBe(true)
    expect(worksAtPopup({ id: 7, popup_id: 2 }, 1, map)).toBe(false)
    expect(worksAtPopup({ id: 8, popup_id: null }, 3, map)).toBe(false)
  })
})

describe('homePopupAfterJoin', () => {
  it('소속이 없거나 끝난 팝업이면 새 팝업으로 옮긴다', () => {
    expect(homePopupAfterJoin(null, coming, all, TODAY)).toBe(3)
    expect(homePopupAfterJoin(1, coming, all, TODAY)).toBe(3)
    expect(homePopupAfterJoin(99, coming, all, TODAY)).toBe(3)
  })
  it('운영 중인 팝업에 있으면 그대로 둔다', () => {
    expect(homePopupAfterJoin(2, coming, all, TODAY)).toBe(2)
  })
  it('끝난 팝업의 지난 근무를 채워도 소속은 바뀌지 않는다', () => {
    expect(homePopupAfterJoin(2, ended, all, TODAY)).toBe(2)
    expect(homePopupAfterJoin(null, ended, all, TODAY)).toBeNull()
  })
})

describe('assignRangeOf', () => {
  it('운영 중이면 오늘부터, 아니면 운영 기간 전체', () => {
    expect(assignRangeOf(running, TODAY)).toEqual({ from: TODAY, to: '2026-12-31' })
    expect(assignRangeOf(coming, TODAY)).toEqual({ from: '2027-01-02', to: '2027-01-17' })
    expect(assignRangeOf(ended, TODAY)).toEqual({ from: '2026-10-01', to: '2026-10-15' })
  })
})

describe('withUnitPreferences', () => {
  it('다른 팝업에서 고른 선호 파트는 무시한다', () => {
    const s = { id: 1, preferred_shift_ids: [10, 20] } as StaffProfile
    expect(withUnitPreferences(s, new Set([20, 30])).preferred_shift_ids).toEqual([20])
    expect(withUnitPreferences(s, new Set([30])).preferred_shift_ids).toEqual([])
    expect(withUnitPreferences(s, new Set([10, 20]))).toBe(s)
  })
})
