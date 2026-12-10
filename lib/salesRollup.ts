// 통계탭 '월별·연도별 매출' — 날짜별 매출(get_day_sales, 수기 정정 반영)을 달·해 단위로 묶는다.
// 매출·주문은 달력·누적 합계와 같은 숫자다. 정산 예상은 팝업별 매출(get_popup_day_sales) × (1 − 그 팝업 수수료)이고,
// 수수료를 정하지 않은 팝업 몫은 정산에서 빠진다(noFeeRevenue로 따로 센다).
import { afterFee } from './popupSettlement'

export type RollupUnit = 'month' | 'year'

export interface DaySale { date: string; revenue: number; orders: number }
export interface PopupDaySale { date: string; popupId: number | null; revenue: number }

export interface RollupRow {
  /** 'YYYY-MM' 또는 'YYYY' */
  key: string
  revenue: number
  orders: number
  /** 매출이 있던 날 수 */
  days: number
  /** 그 기간에 판 팝업 수(미지정 제외) */
  popups: number
  settlement: number
  /** 수수료 미설정 팝업·미지정 매출 — 정산에 들어가지 않은 몫 */
  noFeeRevenue: number
}

const keyOf = (date: string, unit: RollupUnit) => (unit === 'month' ? date.slice(0, 7) : date.slice(0, 4))

/** 기간 순(오래된 것 먼저). 매출이 없는 날은 세지 않는다 */
export function rollupSales(
  days: DaySale[],
  popupDays: PopupDaySale[],
  feeById: Map<number, number | null>,
  unit: RollupUnit,
): RollupRow[] {
  const rows = new Map<string, RollupRow & { popupSet: Set<number> }>()
  const row = (key: string) => {
    let r = rows.get(key)
    if (!r) { r = { key, revenue: 0, orders: 0, days: 0, popups: 0, settlement: 0, noFeeRevenue: 0, popupSet: new Set() }; rows.set(key, r) }
    return r
  }
  for (const d of days) {
    if (d.revenue <= 0 && d.orders <= 0) continue
    const r = row(keyOf(d.date, unit))
    r.revenue += d.revenue
    r.orders += d.orders
    if (d.revenue > 0) r.days += 1
  }
  // 정산은 팝업·기간별 합에 수수료를 한 번 적용한다(날마다 반올림하면 끝전이 쌓인다)
  const byPopup = new Map<string, number>()
  for (const p of popupDays) {
    if (p.revenue <= 0) continue
    const k = `${keyOf(p.date, unit)}|${p.popupId ?? ''}`
    byPopup.set(k, (byPopup.get(k) ?? 0) + p.revenue)
  }
  for (const [k, revenue] of byPopup) {
    const [key, id] = k.split('|')
    const r = row(key)
    const popupId = id === '' ? null : Number(id)
    if (popupId != null) r.popupSet.add(popupId)
    const fee = popupId != null ? feeById.get(popupId) ?? null : null
    if (fee == null) r.noFeeRevenue += revenue
    else r.settlement += afterFee(revenue, fee)
  }
  return [...rows.values()]
    .map(({ popupSet, ...r }) => ({ ...r, popups: popupSet.size }))
    .sort((a, b) => a.key.localeCompare(b.key))
}

export function rollupTotal(rows: RollupRow[]): Omit<RollupRow, 'key' | 'popups'> {
  return rows.reduce(
    (t, r) => ({ revenue: t.revenue + r.revenue, orders: t.orders + r.orders, days: t.days + r.days, settlement: t.settlement + r.settlement, noFeeRevenue: t.noFeeRevenue + r.noFeeRevenue }),
    { revenue: 0, orders: 0, days: 0, settlement: 0, noFeeRevenue: 0 },
  )
}
