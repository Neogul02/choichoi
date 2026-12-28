import { describe, it, expect } from 'vitest'
import { computePayslip } from './payslip'
import { WITHHOLDING_LABEL } from './payroll-deductions'
import type { StaffDayDetail, StaffPayEstimateInfo } from '@/app/actions/payroll'

const day = (date: string, paidMinutes: number): StaffDayDetail => ({
  assignmentId: 1, date, shiftName: '오전', startTime: '10:00', endTime: '18:00', hours: paidMinutes / 60,
  rawMinutes: paidMinutes + 60, breakMinutes: 60, paidMinutes, isCustomTime: false, isCustomBreak: false,
})
const info = (o: Partial<StaffPayEstimateInfo> = {}): StaffPayEstimateInfo =>
  ({ hourlyRate: 12_500, adjustments: [], defaultDeduction: null, paid: false, pension: null, ...o })

describe('computePayslip', () => {
  it('기본급 = 유급 시간 × 시급', () => {
    const r = computePayslip([day('2026-12-14', 420), day('2026-12-15', 420)], info(), false)
    expect(r.totalHours).toBe(14)
    expect(r.basePay).toBe(175_000)
    expect(r.finalPay).toBe(175_000)
    expect(r.rateFormula).toBe('14h × 12,500원')
  })
  it('3.3% 켜면 공제 줄이 붙고, 저장된 3.3%는 두 번 빼지 않는다', () => {
    const on = computePayslip([day('2026-12-14', 600)], info(), true)
    expect(on.lines.map(l => l.label)).toEqual([WITHHOLDING_LABEL])
    expect(on.finalPay).toBeLessThan(125_000)
    const saved = computePayslip([day('2026-12-14', 600)], info({ adjustments: [{ id: 1, label: WITHHOLDING_LABEL, amount: -4120 } as never] }), false)
    expect(saved.withholdingSaved).toBe(true)
    expect(saved.lines).toHaveLength(1)
  })
  it('시급이 없으면 금액 없음', () => {
    expect(computePayslip([day('2026-12-14', 600)], info({ hourlyRate: null }), false).finalPay).toBeNull()
  })
})
