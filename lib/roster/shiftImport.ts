import type { PopupEvent, RosterShift } from '@/types/database'

export interface ImportSource {
  popup: Pick<PopupEvent, 'id' | 'name' | 'start_date' | 'end_date'>
  shifts: RosterShift[]
}

/**
 * 다른 팝업 캐셔 파트를 "불러오기" 후보로 묶는다.
 * 현재 팝업·주방·팝업 없는 파트는 빼고, 파트가 있는 팝업만 최신 시작일 순으로 돌려준다.
 */
export function buildImportSources(
  allShifts: RosterShift[],
  popups: Pick<PopupEvent, 'id' | 'name' | 'start_date' | 'end_date'>[],
  currentPopupId: number,
): ImportSource[] {
  const byPopup = new Map<number, RosterShift[]>()
  for (const s of allShifts) {
    if (s.staff_role !== 'cashier' || s.popup_id == null || s.popup_id === currentPopupId) continue
    const list = byPopup.get(s.popup_id) ?? []
    list.push(s)
    byPopup.set(s.popup_id, list)
  }
  return popups
    .filter(p => byPopup.has(p.id))
    .sort((a, b) => b.start_date.localeCompare(a.start_date) || b.id - a.id)
    .map(p => ({
      popup: p,
      shifts: [...byPopup.get(p.id)!].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    }))
}

const normName = (name: string) => name.trim().toLowerCase()

/** 지금 팝업에 같은 이름 파트가 이미 있는 원본 id — 기본 선택에서 빠진다 */
export function duplicateNameIds(source: RosterShift[], existing: Pick<RosterShift, 'name'>[]): Set<number> {
  const names = new Set(existing.map(s => normName(s.name)))
  return new Set(source.filter(s => names.has(normName(s.name))).map(s => s.id))
}
