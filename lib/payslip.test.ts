import { describe, it, expect } from 'vitest'
import { computePayslip } from './payslip'
import type { StaffDayDetail, StaffPayEstimateInfo } from '@/app/actions/payroll'

const day = (date: string, paidMinutes: number): StaffDayDetail => ({
  assignmentId: 1, date, shiftName: '오전', startTime: '10:00', endTime: '18:00', hours: paidMinutes / 60,
  rawMinutes: paidMinutes + 60, breakMinutes: 60, paidMinutes, isCustomTime: false, isCustomBreak: false,
})
const info = (o: Partial<StaffPayEstimateInfo> = {}): StaffPayEstimateInfo =>
  ({ hourlyRate: 12_500, adjustments: [], defaultDeduction: null, paid: false, paidOn: null, pension: null, ...o })

describe('computePayslip', () => {
  it('기본급 = 유급 시간 × 시급', () => {
    const r = computePayslip([day('2026-12-14', 420), day('2026-12-15', 420)], info(), false, 2026, 11)
    expect(r.totalHours).toBe(14)
    expect(r.basePay).toBe(175_000)
    expect(r.finalPay).toBe(175_000)
    expect(r.rateFormula).toBe('14h × 12,500원')
  })
  it('원천징수를 켜면 공제 줄이 붙고(12월 근무는 1월 지급이라 2.2%), 저장된 3.3%는 두 번 빼지 않는다', () => {
    const on = computePayslip([day('2026-12-14', 600)], info(), true, 2026, 11)
    expect(on.lines.map(l => l.label)).toEqual(['원천징수 2.2%'])
    expect(on.finalPay).toBe(122_250)
    const saved = computePayslip([day('2026-12-14', 600)], info({ adjustments: [{ id: 1, label: '원천징수 3.3%', amount: -4120 } as never] }), false, 2026, 11)
    expect(saved.withholdingSaved).toBe(true)
    expect(saved.lines).toHaveLength(1)
    expect(saved.withholdingLabel).toBe('원천징수 3.3%')
  })
  it('12월에 이미 지급했거나 11월 이전 근무면 3.3%', () => {
    const d = [day('2026-12-14', 600)]
    expect(computePayslip(d, info({ paid: true, paidOn: '2026-12-28' }), true, 2026, 11).lines[0].label).toBe('원천징수 3.3%')
    expect(computePayslip([day('2026-11-14', 600)], info(), true, 2026, 10).lines[0].label).toBe('원천징수 3.3%')
  })
  it('시급이 없으면 금액 없음', () => {
    expect(computePayslip([day('2026-12-14', 600)], info({ hourlyRate: null }), false, 2026, 11).finalPay).toBeNull()
  })
})
