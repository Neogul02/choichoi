import { formatTimeRange, resolveBreakMinutes } from '@/lib/workhours'
import { formatBreakMinutes, formatPhoneNumber } from '@/lib/utils'

/**
 * 근무 안내 복사(일간·주간) 공용 문구 만들기 — 두 곳이 같은 형식을 쓰도록 한 곳에 둔다.
 * 휴게는 급여 계산과 같은 규칙(resolveBreakMinutes)으로 정한다.
 */
type ShiftLike = { start_time: string; end_time: string; break_minutes: number | null }
type AssignmentLike = {
  start_time: string | null
  end_time: string | null
  break_minutes: number | null
  staff_profiles?: { name: string; phone?: string | null } | null
}

export interface NoticeOptions {
  phone: boolean
  breaks: boolean
  /** 켜면 모든 사람 옆에 시간을 적고, 끄면 파트 줄과 다른 사람만 적는다 */
  everyTime: boolean
}
export const DEFAULT_NOTICE_OPTIONS: NoticeOptions = { phone: true, breaks: true, everyTime: false }

export interface NoticePart { shiftId: number; label: string; shift: ShiftLike; assigned: AssignmentLike[] }
export interface RosterNotice {
  title: string
  /** heading은 주간 안내의 날짜 줄, closed는 휴무 줄 */
  days: { heading?: string; closed?: string; parts: NoticePart[] }[]
}

const breakLabel = (min: number) => (min === 0 ? '휴게 없음' : `휴게 ${formatBreakMinutes(min)}`)

/** 그 사람이 실제로 일하는 시간·휴게 — 개별 수정이 없으면 파트 값 */
function actualTimes(a: AssignmentLike, shift: ShiftLike) {
  return {
    start_time: (a.start_time ?? shift.start_time).slice(0, 5),
    end_time: (a.end_time ?? shift.end_time).slice(0, 5),
    break_minutes: resolveBreakMinutes(a.break_minutes, shift.break_minutes),
  }
}

/** 파트 줄에 적을 시간·휴게 — 배정된 전원이 똑같이 수정됐으면 그 값, 아니면 파트 기본값 */
function headerTimes(shift: ShiftLike, assigned: AssignmentLike[]) {
  const base = {
    start_time: shift.start_time.slice(0, 5),
    end_time: shift.end_time.slice(0, 5),
    break_minutes: resolveBreakMinutes(null, shift.break_minutes),
  }
  if (assigned.length === 0) return base
  const all = assigned.map(a => actualTimes(a, shift))
  const first = all[0]
  const sameTime = all.every(t => t.start_time === first.start_time && t.end_time === first.end_time)
  const sameBreak = all.every(t => t.break_minutes === first.break_minutes)
  return {
    ...(sameTime ? first : base),
    break_minutes: sameBreak ? first.break_minutes : base.break_minutes,
  }
}

/** `[오전] 10:00~18:00 · 휴게 1시간` */
function partLine({ label, shift, assigned }: NoticePart, opts: NoticeOptions): string {
  const head = headerTimes(shift, assigned)
  return `[${label}] ${formatTimeRange(head.start_time, head.end_time)}${opts.breaks ? ` · ${breakLabel(head.break_minutes)}` : ''}`
}

/** `· 홍길동 010-1234-5678 (15:00~18:30, 휴게 없음)` */
function personLine(a: AssignmentLike, { shift, assigned }: NoticePart, opts: NoticeOptions): string {
  const head = headerTimes(shift, assigned)
  const mine = actualTimes(a, shift)
  const timeChanged = mine.start_time !== head.start_time || mine.end_time !== head.end_time
  const extras = [
    opts.everyTime || timeChanged ? formatTimeRange(mine.start_time, mine.end_time) : '',
    opts.breaks && mine.break_minutes !== head.break_minutes ? breakLabel(mine.break_minutes) : '',
  ].filter(Boolean)
  const phone = opts.phone ? a.staff_profiles?.phone : null
  return `· ${a.staff_profiles?.name ?? ''}${phone ? ` ${formatPhoneNumber(phone)}` : ''}${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`
}

/** 안내 전체 문구 — hiddenShiftIds는 창에서 뺀 파트. 적을 게 없는 날은 건너뛴다 */
export function buildRosterNotice(notice: RosterNotice, opts: NoticeOptions, hiddenShiftIds: number[] = []): string {
  const blocks = notice.days.flatMap(day => {
    const parts = day.parts
      .filter(p => p.assigned.length > 0 && !hiddenShiftIds.includes(p.shiftId))
      .map(p => [partLine(p, opts), ...p.assigned.map(a => personLine(a, p, opts))].join('\n'))
    if (parts.length === 0 && !day.closed) return []
    // 주간은 날짜 아래에 파트를 붙여 적고, 일간은 파트 사이를 한 줄 띄운다
    return day.heading
      ? [[day.heading, day.closed, ...parts].filter(Boolean).join('\n')]
      : [day.closed, ...parts].filter((b): b is string => Boolean(b))
  })
  return [notice.title, ...(blocks.length > 0 ? blocks : ['배정된 근무자가 없습니다.'])].join('\n\n')
}
