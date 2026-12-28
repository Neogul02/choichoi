import type { PopupEvent, RosterShift } from '@/types/database'

export interface PrepItem {
  key: 'active' | 'fee' | 'menu' | 'shifts' | 'roster' | 'closed'
  label: string
  detail: string
  /** done 끝남 · todo 해야 함 · check 정답이 없어 눈으로 확인할 것 */
  state: 'done' | 'todo' | 'check'
}

export interface PrepSource {
  popup: Pick<PopupEvent, 'is_active' | 'fee_percent'>
  sellingCount: number
  hiddenCount: number
  priceCount: number
  shifts: Pick<RosterShift, 'name' | 'start_time' | 'end_time'>[]
  totalRequired: number
  totalShort: number
  closedCount: number
}

/** 팝업을 만들 때 자동으로 넣는 '종일' 파트 — 실제 근무 시간이 아니라 자리만 잡아 둔 것 */
export const isPlaceholderShift = (s: Pick<RosterShift, 'name' | 'start_time' | 'end_time'>) =>
  s.name === '종일' && s.start_time.slice(0, 5) === '00:00' && s.end_time.slice(0, 5) === '24:00'

export function popupPrepItems(src: PrepSource): PrepItem[] {
  const real = src.shifts.filter(s => !isPlaceholderShift(s))
  const custom = src.hiddenCount + src.priceCount > 0
  return [
    src.popup.is_active !== false
      ? { key: 'active', label: '팝업 켜기', detail: 'POS와 근무 배정에 보여요', state: 'done' }
      : { key: 'active', label: '팝업 켜기', detail: '꺼져 있어서 POS와 근무 배정에 안 보여요', state: 'todo' },
    src.popup.fee_percent != null
      ? { key: 'fee', label: '수수료', detail: `${Number(src.popup.fee_percent)}%`, state: 'done' }
      : { key: 'fee', label: '수수료', detail: '아직 입력하지 않았어요', state: 'todo' },
    {
      key: 'menu', label: '메뉴와 가격', state: custom ? 'done' : 'check',
      detail: custom
        ? `${src.sellingCount}개 판매${src.priceCount > 0 ? `, 이 팝업 가격 ${src.priceCount}개` : ''}`
        : `${src.sellingCount}개 모두 기본 가격으로 팔아요`,
    },
    real.length > 0
      ? { key: 'shifts', label: '근무 파트', detail: real.map(s => s.name).join(', '), state: 'done' }
      : { key: 'shifts', label: '근무 파트', detail: src.shifts.length > 0 ? "자동으로 만든 '종일' 파트만 있어요" : '파트가 없어요', state: 'todo' },
    src.totalRequired > 0 && src.totalShort === 0
      ? { key: 'roster', label: '근무 배정', detail: '빈자리가 없어요', state: 'done' }
      : { key: 'roster', label: '근무 배정', detail: src.totalRequired === 0 ? '필요 인원을 아직 정하지 않았어요' : `빈자리 ${src.totalShort}개`, state: 'todo' },
    { key: 'closed', label: '휴무일', detail: src.closedCount > 0 ? `${src.closedCount}일` : '정한 휴무일이 없어요', state: src.closedCount > 0 ? 'done' : 'check' },
  ]
}
