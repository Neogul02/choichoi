import { describe, it, expect } from 'vitest'
import { rollupSales, rollupTotal } from './salesRollup'

const days = [
  { date: '2026-04-03', revenue: 1_000_000, orders: 50 },
  { date: '2026-04-04', revenue: 2_000_000, orders: 80 },
  { date: '2026-05-01', revenue: 500_000, orders: 20 },
  { date: '2026-05-02', revenue: 0, orders: 0 },
  { date: '2027-01-02', revenue: 300_000, orders: 10 },
]
const popupDays = [
  { date: '2026-04-03', popupId: 1, revenue: 1_000_000 },
  { date: '2026-04-04', popupId: 1, revenue: 1_500_000 },
  { date: '2026-04-04', popupId: 2, revenue: 500_000 },
  { date: '2026-05-01', popupId: null, revenue: 500_000 },
  { date: '2027-01-02', popupId: 1, revenue: 300_000 },
]
const fee = new Map<number, number | null>([[1, 20], [2, null]])

describe('rollupSales', () => {
  it('월별: 매출·주문·영업일·팝업 수·정산(수수료 미설정 분리)', () => {
    const rows = rollupSales(days, popupDays, fee, 'month')
    expect(rows.map(r => r.key)).toEqual(['2026-04', '2026-05', '2027-01'])
    expect(rows[0]).toEqual({ key: '2026-04', revenue: 3_000_000, orders: 130, days: 2, popups: 2, settlement: 2_000_000, noFeeRevenue: 500_000 })
    expect(rows[1]).toMatchObject({ revenue: 500_000, days: 1, popups: 0, settlement: 0, noFeeRevenue: 500_000 })
  })
  it('연도별 + 합계', () => {
    const rows = rollupSales(days, popupDays, fee, 'year')
    expect(rows.map(r => [r.key, r.revenue])).toEqual([['2026', 3_500_000], ['2027', 300_000]])
    expect(rollupTotal(rows)).toEqual({ revenue: 3_800_000, orders: 160, days: 4, settlement: 2_240_000, noFeeRevenue: 1_000_000 })
  })
})
