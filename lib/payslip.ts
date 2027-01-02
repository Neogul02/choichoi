import { minutesToHours } from '@/lib/workhours'
import { ymdToDateStr } from '@/lib/date'
import { expectedPayDate } from '@/lib/insuranceReport'
import { basePayByDate, type PaySegment } from '@/lib/wagePolicy'
import { estimatePay, deductionKind, deductionLabels, defaultDeductionLabel, type PayEstimateLine } from '@/lib/payroll-deductions'
import type { StaffDayDetail, StaffPayEstimateInfo } from '@/app/actions/payroll'

export interface PayslipNumbers {
  rawMinutes: number
  breakMinutes: number
  totalHours: number
  hourlyRate: number | null
  basePay: number | null
  segments: PaySegment[]
  /** "62h × 12,500원" 또는 시급이 바뀐 달이면 구간별 합 */
  rateFormula: string
  lines: PayEstimateLine[]
  finalPay: number | null
  paid: boolean
  insuranceEligible: boolean
  /** 관리자가 원천징수를 이미 정산에 넣었는지 — 화면 스위치를 끌 수 없다 */
  withholdingSaved: boolean
  /** '원천징수 2.2%' — 저장된 항목이 있으면 그 라벨, 없으면 지급일 기준 */
  withholdingLabel: string
}

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`

/**
 * 내 근무의 예상 급여와 급여명세서가 같은 숫자를 쓰도록 계산을 한 곳에 둔다.
 * 급여정산 상세(PayrollDetailModal)와 같은 식: 유급 시간 × 시급 = 기본급 + 조정 항목 − 공제.
 * month는 0부터. 아직 지급 전이면 그 달 급여일(다음 달 25일)에 준다고 보고 원천징수 세율을 고른다.
 */
export function computePayslip(details: StaffDayDetail[], payInfo: StaffPayEstimateInfo | null, withholdingOn: boolean, year: number, month: number): PayslipNumbers {
  const adjustments = payInfo?.adjustments ?? []
  const savedWithholding = adjustments.find(a => deductionKind(a.label) === 'withholding')
  const withholdingSaved = savedWithholding != null
  const labels = deductionLabels(payInfo?.paidOn ?? expectedPayDate(year, month), ymdToDateStr(year, month, 1))
  const withholdingLabel = savedWithholding?.label ?? labels.withholding
  const rawMinutes = details.reduce((s, d) => s + d.rawMinutes, 0)
  const breakMinutes = details.reduce((s, d) => s + d.breakMinutes, 0)
  const totalHours = minutesToHours(details.reduce((s, d) => s + d.paidMinutes, 0))
  const hourlyRate = payInfo?.hourlyRate ?? null
  const { pay: basePay, segments } = basePayByDate(details.map(d => ({ date: d.date, paidMinutes: d.paidMinutes })), hourlyRate)
  const rateFormula = segments.length > 1
    ? segments.map(s => `${s.hours}h × ${won(s.rate)}`).join(' + ')
    : `${totalHours}h × ${won(segments[0]?.rate ?? hourlyRate ?? 0)}`

  const deductions: (string | { label: string; amount: number })[] = []
  if (payInfo?.defaultDeduction && payInfo.defaultDeduction !== 'withholding33') deductions.push(defaultDeductionLabel(payInfo.defaultDeduction, labels))
  if (withholdingSaved || withholdingOn) deductions.push(withholdingLabel)
  // 이 달 국민연금·건강보험 가입 대상이면 근로자 몫을 미리 뺀다 — 서버가 사람 단위로 계산해 이 프로필 몫으로 나눈 금액
  const insuranceEligible = payInfo?.pension?.status === 'eligible'
  if (insuranceEligible) deductions.push(...payInfo!.pension!.deductions)
  const estimate = basePay != null ? estimatePay(basePay, adjustments, deductions) : null

  return {
    rawMinutes,
    breakMinutes,
    totalHours,
    hourlyRate,
    basePay,
    segments,
    rateFormula,
    lines: estimate?.lines ?? [],
    finalPay: estimate?.finalPay ?? null,
    paid: payInfo?.paid ?? false,
    insuranceEligible,
    withholdingSaved,
    withholdingLabel,
  }
}
