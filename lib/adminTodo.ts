import { addDays, dayOfWeek } from '@/lib/date'
import { DAY_NAMES } from '@/lib/staffing'
import { computeOpenings, formatOpeningDates, type HiringSource } from '@/lib/roster/hiring'
import { shiftRequestSummary, type ShiftRequest } from '@/lib/shiftRequest'
import type { PopupEvent } from '@/types/database'

/** 통계 맨 위 '오늘 할 일' — 지금 손대지 않으면 문제가 되는 것만 모은다. 매출 대조·마감 관련 항목은 넣지 않는다 */
export type AdminTodo =
  /** 직원의 근무 변경 요청 — 여기서 바로 승인·거절한다 */
  | { kind: 'shift-request'; requestId: number; title: string; sub: string; href: string }
  /** 곧 여는데 꺼져 있는 팝업 — 켜야 POS 근무지 선택과 근무 배정에 보인다 */
  | { kind: 'popup-off'; popupId: number; title: string; sub: string; href: string }
  | { kind: 'openings' | 'payroll' | 'contracts'; key: string; title: string; sub: string; href: string }

export type TodoPopup = Pick<PopupEvent, 'id' | 'name' | 'start_date' | 'end_date' | 'is_active'>

/** 꺼진 팝업을 시작 며칠 전부터 알릴지 */
export const POPUP_OFF_NOTICE_DAYS = 30
/** 빈자리를 며칠 앞까지 볼지(오늘 포함) */
export const OPENING_NOTICE_DAYS = 7
/** 끝난 지 이보다 오래된 팝업은 급여 할 일로 띄우지 않는다 — 예전 정산은 앱 밖에서 끝났을 수 있다 */
export const PAYROLL_NOTICE_DAYS = 60

export interface AdminTodoSource {
  /** 기다리는 근무 변경 요청 — 빠른 근무부터 */
  shiftRequests: (Pick<ShiftRequest, 'id' | 'kind' | 'work_date' | 'start_time' | 'end_time' | 'want_start' | 'want_end' | 'reason'> & { name: string })[]
  popups: TodoPopup[]
  hiring: HiringSource
  contracts: { name: string; waitingDays: number }[]
  /** 끝난 팝업의 캐셔 배정 (팝업·직원·날짜) */
  endedAssignments: { popup_id: number; staff_id: number; work_date: string }[]
  payments: { period_key: string; staff_id: number }[]
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`
const mdDay = (d: string) => `${md(d)}(${DAY_NAMES[dayOfWeek(d)]})`

/** 정산 구간 키의 달은 0부터 센다 — 2026-12 → month:2026-11 */
export const monthPeriodKey = (date: string) => `month:${Number(date.slice(0, 4))}-${Number(date.slice(5, 7)) - 1}`

/** 끝난 팝업별 아직 지급 표시가 없는 사람 수 — 팝업별·월별 정산 어느 쪽으로 표시했어도 지급으로 본다 */
export function unpaidCounts(assignments: AdminTodoSource['endedAssignments'], payments: AdminTodoSource['payments']): Map<number, number> {
  const paid = new Set(payments.map(p => `${p.period_key}|${p.staff_id}`))
  const unpaid = new Map<number, Map<number, boolean>>()
  for (const a of assignments) {
    const staff = unpaid.get(a.popup_id) ?? unpaid.set(a.popup_id, new Map()).get(a.popup_id)!
    const done = paid.has(`popup:${a.popup_id}|${a.staff_id}`) || paid.has(`${monthPeriodKey(a.work_date)}|${a.staff_id}`)
    // 여러 달에 걸쳐 일했으면 모든 달이 지급돼야 끝난 것이다
    staff.set(a.staff_id, (staff.get(a.staff_id) ?? true) && done)
  }
  return new Map([...unpaid].map(([id, staff]) => [id, [...staff.values()].filter(ok => !ok).length]))
}

export function buildAdminTodos(src: AdminTodoSource, today: string): AdminTodo[] {
  const todos: AdminTodo[] = []

  for (const r of src.shiftRequests) {
    todos.push({
      kind: 'shift-request', requestId: r.id,
      title: `${r.name} 님 근무 변경 요청`,
      sub: `${mdDay(r.work_date)} ${shiftRequestSummary(r)}${r.reason ? ` · ${r.reason}` : ''}`,
      href: '/hr',
    })
  }

  const soon = addDays(today, POPUP_OFF_NOTICE_DAYS)
  for (const p of [...src.popups].sort((a, b) => a.start_date.localeCompare(b.start_date))) {
    if (p.is_active !== false || p.end_date < today || p.start_date > soon) continue
    todos.push({
      kind: 'popup-off', popupId: p.id,
      title: `${p.name} 팝업이 꺼져 있어요`,
      sub: `${mdDay(p.start_date)} ${p.start_date <= today ? '이미 시작했어요' : '시작'} · 켜야 POS와 근무 배정에 보여요`,
      href: `/settings?popup=${p.id}`,
    })
  }

  const until = addDays(today, OPENING_NOTICE_DAYS - 1)
  for (const o of computeOpenings(src.hiring, today)) {
    // 같은 날 두 파트가 비면 하루로 합쳐 센다
    const byDate = new Map<string, number>()
    for (const x of o.openings) if (x.date <= until) byDate.set(x.date, (byDate.get(x.date) ?? 0) + x.short)
    if (byDate.size === 0) continue
    const days = [...byDate].map(([date, short]) => ({ date, short }))
    todos.push({
      kind: 'openings', key: `openings-${o.popup.id}`,
      title: `${o.popup.name} 근무 빈자리 ${days.reduce((s, d) => s + d.short, 0)}개`,
      sub: formatOpeningDates(days),
      href: '/hr?tab=hiring',
    })
  }

  const unpaid = unpaidCounts(src.endedAssignments, src.payments)
  const oldest = addDays(today, -PAYROLL_NOTICE_DAYS)
  for (const p of [...src.popups].sort((a, b) => a.end_date.localeCompare(b.end_date))) {
    const n = unpaid.get(p.id) ?? 0
    if (n === 0 || p.end_date >= today || p.end_date < oldest) continue
    todos.push({
      kind: 'payroll', key: `payroll-${p.id}`,
      title: `${p.name} 급여 ${n}명 지급 전`,
      sub: `${mdDay(p.end_date)}에 끝난 팝업이에요`,
      href: `/hr?tab=payroll&popup=${p.id}`,
    })
  }

  if (src.contracts.length > 0) {
    const names = [...new Set(src.contracts.map(c => c.name))]
    todos.push({
      kind: 'contracts', key: 'contracts',
      title: `계약서 서명 대기 ${src.contracts.length}건`,
      sub: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` 외 ${names.length - 3}명` : ''} · 가장 오래된 것은 ${Math.max(...src.contracts.map(c => c.waitingDays))}일째`,
      href: '/hr?tab=contracts',
    })
  }
  return todos
}
