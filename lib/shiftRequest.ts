/** 근무 변경 요청 — 직원이 요청하고 관리자가 승인해야 근무표가 바뀐다 */
export type ShiftRequestKind = 'off' | 'time'
export type ShiftRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface ShiftRequest {
  id: number
  assignment_id: number | null
  staff_id: number
  work_date: string
  start_time: string
  end_time: string
  kind: ShiftRequestKind
  want_start: string | null
  want_end: string | null
  reason: string
  status: ShiftRequestStatus
}

export const SHIFT_REQUEST_COLUMNS = 'id, assignment_id, staff_id, work_date, start_time, end_time, kind, want_start, want_end, reason, status'

const hm = (t: string) => t.slice(0, 5)

/** 아직 DB에 표가 없으면(적용 전 배포) 기능만 숨긴다 — 화면이 오류로 막히지 않게 */
export const isMissingTable = (error: { code?: string } | null | undefined) => error?.code === '42P01' || error?.code === 'PGRST205'

/** 요청할 수 없는 이유, 괜찮으면 null. 당일 근무는 앱 요청이 늦게 보일 수 있어 받지 않는다 */
export function shiftRequestProblem(input: {
  kind: ShiftRequestKind; workDate: string; today: string
  startTime: string; endTime: string; wantStart?: string | null; wantEnd?: string | null
}): string | null {
  if (input.workDate <= input.today) return '오늘이나 지난 근무는 관리자에게 직접 연락해 주세요.'
  if (input.kind === 'off') return null
  if (!input.wantStart || !input.wantEnd) return '원하는 시간을 골라 주세요.'
  if (input.wantStart === input.wantEnd) return '시작과 끝 시간이 같아요.'
  if (hm(input.wantStart) === hm(input.startTime) && hm(input.wantEnd) === hm(input.endTime)) return '지금 근무 시간과 같아요.'
  return null
}

/** 승인할 때 근무표가 요청 때와 그대로인지 — 다르면 관리자가 이미 손댄 것이라 덮어쓰지 않는다 */
export function sameShift(req: Pick<ShiftRequest, 'staff_id' | 'work_date' | 'start_time' | 'end_time'>, now: { staff_id: number; work_date: string; start_time: string; end_time: string }): boolean {
  return req.staff_id === now.staff_id && req.work_date === now.work_date && hm(req.start_time) === hm(now.start_time) && hm(req.end_time) === hm(now.end_time)
}

/** '쉬고 싶어요' · '10:00~16:00 → 12:00~18:00' */
export function shiftRequestSummary(r: Pick<ShiftRequest, 'kind' | 'start_time' | 'end_time' | 'want_start' | 'want_end'>): string {
  const now = `${hm(r.start_time)}~${hm(r.end_time)}`
  return r.kind === 'off' ? `${now} 근무 빼기` : `${now} → ${hm(r.want_start ?? '')}~${hm(r.want_end ?? '')}`
}
