import { describe, expect, it } from 'vitest'
import { buildAdminTodos, monthPeriodKey, unpaidCounts, type AdminTodoSource } from './adminTodo'
import type { RosterShift } from '@/types/database'

const today = '2026-12-28'
const empty: AdminTodoSource = {
  popups: [], contracts: [], endedAssignments: [], payments: [], shiftRequests: [],
  hiring: { popups: [], shifts: [], assignments: [], requirements: [], closedDays: [] },
}

describe('buildAdminTodos', () => {
  it('할 일이 없으면 빈 목록', () => {
    expect(buildAdminTodos(empty, today)).toEqual([])
  })

  it('근무 변경 요청은 맨 위에, 무엇을 바꾸는지 보여 준다', () => {
    const [todo] = buildAdminTodos({ ...empty, shiftRequests: [{ id: 7, name: '이캐셔', kind: 'time', work_date: '2026-12-30', start_time: '10:00', end_time: '16:00', want_start: '12:00', want_end: '18:00', reason: '병원' }] }, today)
    expect(todo).toMatchObject({ kind: 'shift-request', requestId: 7, title: '이캐셔 님 근무 변경 요청', sub: '12/30(수) 10:00~16:00 → 12:00~18:00 · 병원' })
  })

  it('30일 안에 여는 꺼진 팝업만 알린다', () => {
    const p = (id: number, start_date: string, is_active: boolean, end_date = '2027-03-01') => ({ id, name: `P${id}`, start_date, end_date, is_active })
    const todos = buildAdminTodos({ ...empty, popups: [p(1, '2027-01-15', false), p(2, '2027-02-01', false), p(3, '2027-01-02', true), p(4, '2026-12-01', false, '2026-12-20')] }, today)
    expect(todos.map(t => t.kind === 'popup-off' && t.popupId)).toEqual([1])
    expect(todos[0].sub).toContain('1/15(금) 시작')
  })

  it('이번 주 빈자리만, 같은 날 두 파트는 하루로 합쳐 센다', () => {
    const shift = (id: number) => ({ id, name: `S${id}`, popup_id: 1, staff_role: 'cashier', start_time: '10:00', end_time: '15:00', weekday_required: 1, weekend_required: 1, sort_order: id, active_from: '2026-12-01', active_to: '2027-01-31' }) as unknown as RosterShift
    const popup = { id: 1, name: '대구', start_date: '2026-12-01', end_date: '2027-01-31' }
    const assignments = [1, 2].flatMap(id => ['2026-12-28', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'].map(work_date => ({ work_date, shift_id: id })))
    const [todo] = buildAdminTodos({ ...empty, hiring: { ...empty.hiring, popups: [popup], shifts: [shift(1), shift(2)], assignments } }, today)
    expect(todo).toMatchObject({ kind: 'openings', title: '대구 근무 빈자리 2개', sub: '12/29 2명' })
  })

  it('끝난 팝업에 지급 전인 사람이 있으면 알리고, 60일이 지나면 알리지 않는다', () => {
    const popups = [
      { id: 7, name: '잠실', start_date: '2026-12-20', end_date: '2026-12-25', is_active: true },
      { id: 8, name: '옛날', start_date: '2026-07-20', end_date: '2026-07-30', is_active: true },
    ]
    const endedAssignments = [{ popup_id: 7, staff_id: 1, work_date: '2026-12-21' }, { popup_id: 8, staff_id: 1, work_date: '2026-07-21' }]
    const todos = buildAdminTodos({ ...empty, popups, endedAssignments }, today)
    expect(todos).toHaveLength(1)
    expect(todos[0]).toMatchObject({ kind: 'payroll', title: '잠실 급여 1명 지급 전', href: '/hr?tab=payroll&popup=7' })
  })
})

describe('unpaidCounts', () => {
  const work = [
    { popup_id: 7, staff_id: 1, work_date: '2026-11-30' },
    { popup_id: 7, staff_id: 1, work_date: '2026-12-01' },
  ]
  it('달 키는 0부터 센다', () => expect(monthPeriodKey('2026-12-01')).toBe('month:2026-11'))
  it('팝업별 지급 표시면 끝', () => expect(unpaidCounts(work, [{ period_key: 'popup:7', staff_id: 1 }]).get(7)).toBe(0))
  it('두 달에 걸친 근무는 두 달 모두 지급돼야 끝', () => {
    expect(unpaidCounts(work, [{ period_key: 'month:2026-10', staff_id: 1 }]).get(7)).toBe(1)
    expect(unpaidCounts(work, [{ period_key: 'month:2026-10', staff_id: 1 }, { period_key: 'month:2026-11', staff_id: 1 }]).get(7)).toBe(0)
  })
})
