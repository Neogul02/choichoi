/** 근무 가능일 표시 — 행이 없으면 미응답(null) */
export type AvailabilityMark = boolean | null

/** 달력에서 누를 때마다 미응답 → 가능 → 불가 → 미응답 */
export function nextAvailabilityMark(current: AvailabilityMark): AvailabilityMark {
  if (current === null) return true
  if (current === true) return false
  return null
}

/** 오늘 이후(오늘 포함)만 제출·수정할 수 있다 — 지난 날은 이미 배정이 끝났다 */
export function canEditAvailability(dateStr: string, todayKst: string): boolean {
  return dateStr >= todayKst
}
