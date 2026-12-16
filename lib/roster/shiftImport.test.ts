import { describe, it, expect } from 'vitest'
import type { RosterShift } from '@/types/database'
import { buildImportSources, duplicateNameIds } from './shiftImport'

const shift = (o: Partial<RosterShift>): RosterShift => ({
  id: 1, staff_role: 'cashier', popup_id: 1, name: '오픈', start_time: '10:00', end_time: '15:00',
  weekday_required: 1, weekend_required: 2, active_from: null, active_to: null, break_minutes: 0,
  sort_order: 0, created_at: '2026-01-01', ...o,
} as RosterShift)
const popup = (id: number, start_date: string) => ({ id, name: `팝업${id}`, start_date, end_date: start_date })

describe('다른 팝업 파트 불러오기 후보', () => {
  const shifts = [
    shift({ id: 1, popup_id: 1, sort_order: 1, name: '마감' }),
    shift({ id: 2, popup_id: 1, sort_order: 0, name: '오픈' }),
    shift({ id: 3, popup_id: 2 }),
    shift({ id: 4, popup_id: 3 }),
    shift({ id: 5, popup_id: null, staff_role: 'kitchen' }),
    shift({ id: 6, popup_id: 4, staff_role: 'kitchen' }),
  ]
  const popups = [popup(1, '2026-03-01'), popup(2, '2026-09-01'), popup(3, '2026-12-01'), popup(4, '2026-11-01'), popup(5, '2026-10-01')]

  it('현재 팝업·주방·파트 없는 팝업은 빼고 최신순', () => {
    const r = buildImportSources(shifts, popups, 3)
    expect(r.map(s => s.popup.id)).toEqual([2, 1])
  })
  it('파트는 sort_order 순', () => {
    const r = buildImportSources(shifts, popups, 3)
    expect(r[1].shifts.map(s => s.name)).toEqual(['오픈', '마감'])
  })
  it('같은 이름(공백·대소문자 무시)은 중복으로 표시', () => {
    const dup = duplicateNameIds([shift({ id: 1, name: ' 오픈 ' }), shift({ id: 2, name: 'Close' })], [{ name: '오픈' }, { name: 'close' }])
    expect([...dup].sort()).toEqual([1, 2])
    expect(duplicateNameIds([shift({ id: 9, name: '마감' })], [{ name: '오픈' }]).size).toBe(0)
  })
})
