import type { PopupEvent, StaffProfile } from '@/types/database'

/** 직원 id → 근무하는(했던) 팝업 id들 — staff_popup_assignments를 가공한 것 */
export type StaffPopupMap = Map<number, Set<number>>

/**
 * 이 팝업에서 일하는 캐셔인가 — 대표 소속(popup_id)과 팝업별 배정 이력 중 하나만 걸려도 그렇다.
 * 직원 목록과 근무표 후보가 같은 기준을 써야 한다. 예전에는 근무표만 대표 소속으로 걸러서,
 * '기존 근무자 추가'로 넣은 사람이 목록에는 보이는데 근무표 후보에는 없었다.
 */
export function worksAtPopup(staff: Pick<StaffProfile, 'id' | 'popup_id'>, popupId: number, map: StaffPopupMap): boolean {
  return staff.popup_id === popupId || (map.get(staff.id)?.has(popupId) ?? false)
}

/**
 * 팝업에 새로 들어간 뒤의 대표 소속 — 소속이 없거나 소속 팝업이 끝났을 때만 새 팝업으로 옮긴다.
 * 아직 운영 중이거나 예정인 팝업에 있으면 그대로 두고, 이미 끝난 팝업의 지난 기록을 채울 때도 바꾸지 않는다.
 */
export function homePopupAfterJoin(
  current: number | null,
  target: Pick<PopupEvent, 'id' | 'end_date'>,
  popups: Pick<PopupEvent, 'id' | 'end_date'>[],
  today: string,
): number | null {
  if (current === target.id || target.end_date < today) return current
  const home = current == null ? undefined : popups.find(p => p.id === current)
  return !home || home.end_date < today ? target.id : current
}

/** 배정 기본 기간 — 운영 중이면 오늘부터(지난 날까지 채우면 급여가 바뀐다), 예정·종료는 운영 기간 전체 */
export function assignRangeOf(popup: Pick<PopupEvent, 'start_date' | 'end_date'>, today: string): { from: string; to: string } {
  const running = popup.start_date <= today && today <= popup.end_date
  return { from: running ? today : popup.start_date, to: popup.end_date }
}

/** 선호 파트는 고를 때의 팝업 파트라, 다른 팝업에서는 뜻이 없다 — 지금 파트에 있는 것만 남긴다(없으면 모든 파트 가능) */
export function withUnitPreferences(staff: StaffProfile, shiftIds: Set<number>): StaffProfile {
  if (staff.preferred_shift_ids.length === 0) return staff
  const kept = staff.preferred_shift_ids.filter(id => shiftIds.has(id))
  return kept.length === staff.preferred_shift_ids.length ? staff : { ...staff, preferred_shift_ids: kept }
}
