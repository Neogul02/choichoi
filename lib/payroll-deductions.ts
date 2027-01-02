// 급여 세부의 "바로 공제" — 기본급에 비율을 곱해 공제 조정 항목(음수 금액)을 만든다.
// 공제는 저장 시점의 기본급으로 금액이 고정된다. 근무가 바뀌면 화면이 어긋남을 표시하고 다시 계산한다.

/**
 * 사업소득 원천징수 소득세율(%) — **지급일** 기준. 근무일이 아니다.
 * 2027-01-01 이후 지급분부터 3% → 2%(소득세법 제129조①3호, 법률 제22151호 부칙 제16조).
 * 그래서 2026년 12월 근무분도 2027년 1월에 주면 2.2%다.
 */
const WITHHOLDING_SCHEDULE: { from: string; incomePercent: number }[] = [
  { from: '2026-01-01', incomePercent: 3 },
  { from: '2027-01-01', incomePercent: 2 },
]

/**
 * 4대보험 근로자 부담 요율 — **근무한 달** 기준(보험료는 달마다 매겨진다).
 * 2027년: 국민연금 10%의 절반(기준소득월액 41만~659만 원, 2027-06까지 고시값 — 매년 7월 바뀐다),
 * 건강보험 7.19% 동결, 장기요양 0.9994% ÷ 7.19% = 건강보험료의 13.9%, 고용보험(실업급여) 2.0%의 절반.
 */
export interface InsuranceRates {
  from: string
  pension: number
  pensionBaseMin: number
  pensionBaseMax: number
  health: number
  /** 건강보험료 대비 % */
  longTermCare: number
  employment: number
}
const INSURANCE_SCHEDULE: InsuranceRates[] = [
  { from: '2026-01-01', pension: 4.75, pensionBaseMin: 400_000, pensionBaseMax: 6_370_000, health: 3.595, longTermCare: 13.14, employment: 0.9 },
  { from: '2027-01-01', pension: 5, pensionBaseMin: 410_000, pensionBaseMax: 6_590_000, health: 3.595, longTermCare: 13.9, employment: 1 },
]

function rateOn<T extends { from: string }>(schedule: T[], date: string): T {
  return [...schedule].reverse().find(s => s.from <= date) ?? schedule[0]
}

/** 지급일(YYYY-MM-DD)의 사업소득 소득세율(%) */
export const withholdingIncomePercent = (payDate: string): number => rateOn(WITHHOLDING_SCHEDULE, payDate).incomePercent
/** 근무일(YYYY-MM-DD)이 속한 해의 4대보험 요율 */
export const insuranceRatesOn = (workDate: string): InsuranceRates => rateOn(INSURANCE_SCHEDULE, workDate)

/** 사업소득 원천징수 — 소득세 + 지방소득세(소득세의 10%). 각각 10원 미만 절사(국고금관리법 소액 절사) */
export function businessWithholding(base: number, incomePercent: number): { incomeTax: number; localTax: number; total: number } {
  const b = Math.max(0, base)
  const incomeTax = Math.floor((b * incomePercent) / 100 / 10) * 10
  const localTax = Math.floor(incomeTax / 10 / 10) * 10
  return { incomeTax, localTax, total: incomeTax + localTax }
}

/** 비율(%) 공제 — 원 미만 절사. 고용보험 근로자 부담분(0.9%)도 이 규칙이다 */
export function percentDeduction(base: number, percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0
  // 0.9 같은 소수 비율의 부동소수 오차(343750 × 0.009 = 3093.7499…)를 피하려고 만분율 정수로 계산
  const basisPoints = Math.round(percent * 100)
  return Math.floor((Math.max(0, base) * basisPoints) / 10000)
}

/** 국민연금 근로자 부담분 — 기준소득월액(천 원 미만 절사, 하한·상한 적용) × 요율, 10원 미만 절사. 가입 판정은 lib/nationalPension.ts */
export function nationalPensionEmployee(pay: number, rates: InsuranceRates): number {
  if (pay <= 0) return 0
  const base = Math.min(rates.pensionBaseMax, Math.max(rates.pensionBaseMin, Math.floor(pay / 1000) * 1000))
  return Math.floor((base * Math.round(rates.pension * 100)) / 10000 / 10) * 10
}

/** 건강보험 근로자 부담분 — 보수월액(세전 월 급여) 기준, 10원 미만 절사 */
export function healthInsuranceEmployee(pay: number, rates: InsuranceRates): number {
  if (pay <= 0) return 0
  return Math.floor((pay * Math.round(rates.health * 1000)) / 100000 / 10) * 10
}

/** 장기요양보험 — 근로자 건강보험료에 비율을 곱한다, 10원 미만 절사 */
export function longTermCareEmployee(pay: number, rates: InsuranceRates): number {
  return Math.floor((healthInsuranceEmployee(pay, rates) * Math.round(rates.longTermCare * 100)) / 10000 / 10) * 10
}

/** 바로 공제 라벨 한 벌 — 라벨에 요율이 들어 있고, 저장된 항목은 그 라벨의 요율로만 다시 계산한다 */
export interface DeductionLabels {
  withholding: string
  employment: string
  pension: string
  health: string
  longTermCare: string
}

/** 2.2000000000000002 같은 꼬리 없이 '2.2' */
const pct = (v: number) => String(Math.round(v * 1000) / 1000)

/**
 * 새로 넣을 공제의 라벨. 원천징수는 지급일, 4대보험은 근무한 달로 요율을 고른다.
 * 장기요양은 2026년까지 요율 없이 '장기요양보험'으로 저장해 왔다 — 요율 없는 라벨은 2026년 요율로 읽는다.
 */
export function deductionLabels(payDate: string, workDate: string): DeductionLabels {
  const r = insuranceRatesOn(workDate)
  return {
    withholding: `원천징수 ${pct(withholdingIncomePercent(payDate) * 1.1)}%`,
    employment: `고용보험 ${pct(r.employment)}%`,
    pension: `국민연금 ${pct(r.pension)}%`,
    health: `건강보험 ${pct(r.health)}%`,
    longTermCare: r.from < '2027-01-01' ? '장기요양보험' : `장기요양보험 ${pct(r.longTermCare)}%`,
  }
}

/** 국민연금·건강보험 가입 대상(lib/nationalPension 판정)이면 넣는 공제 — 장기요양은 건강보험에 딸려 같이 뗀다 */
export const socialInsuranceLabels = (l: DeductionLabels): string[] => [l.pension, l.health, l.longTermCare]

/**
 * 직원별 기본 공제(staff_profiles.default_deduction). DB 값 'withholding33'은 이름만 그대로 두고
 * '사업소득 원천징수'라는 뜻으로 쓴다 — 실제 세율은 지급일이 정한다.
 */
export const DEFAULT_DEDUCTION_KINDS = ['withholding33', 'employment_insurance'] as const
export type DefaultDeduction = (typeof DEFAULT_DEDUCTION_KINDS)[number]

export const defaultDeductionLabel = (v: DefaultDeduction, l: DeductionLabels): string =>
  v === 'withholding33' ? l.withholding : l.employment

export const isDefaultDeduction = (v: unknown): v is DefaultDeduction =>
  (DEFAULT_DEDUCTION_KINDS as readonly unknown[]).includes(v)

/**
 * 바로 공제의 종류 — 저장된 조정 항목은 라벨 문자열뿐이라 라벨로 종류를 알아낸다.
 * 요율이 바뀌면 라벨도 바뀌므로(원천징수 3.3% → 2.2%) 종류로 맞춰야 두 번 빼지 않는다.
 */
export type DeductionKind = 'withholding' | 'employment' | 'pension' | 'health' | 'longTermCare'

const KIND_PATTERNS: [DeductionKind, RegExp][] = [
  // 8.8%(기타소득) 같은 직접 입력은 사업소득 원천징수가 아니다
  ['withholding', /^원천징수 (3\.3|2\.2)%$/],
  ['employment', /^고용보험( [\d.]+%)?$/],
  ['pension', /^국민연금( [\d.]+%)?$/],
  ['health', /^건강보험( [\d.]+%)?$/],
  ['longTermCare', /^장기요양(보험)?( [\d.]+%)?$/],
]

export function deductionKind(label: string): DeductionKind | null {
  const t = label.trim()
  return KIND_PATTERNS.find(([, re]) => re.test(t))?.[0] ?? null
}

/** 두 라벨이 같은 바로 공제인지 — 종류가 없는 항목(수당·직접 입력)은 문자열이 같을 때만 */
export function isSameDeduction(a: string, b: string): boolean {
  const ka = deductionKind(a)
  return ka != null ? ka === deductionKind(b) : a === b
}

/**
 * 빠른 공제 항목의 조정 금액(음수) — **라벨에 적힌 요율**로 계산한다.
 * 오늘 요율로 계산하면 이미 지급한 달의 공제가 '금액이 다르다'고 나와 과거 정산을 바꾸게 된다.
 */
export function quickDeductionAmount(label: string, base: number): number | null {
  const kind = deductionKind(label)
  if (kind == null) return null
  const percent = Number(/([\d.]+)%$/.exec(label.trim())?.[1] ?? NaN)
  const first = INSURANCE_SCHEDULE[0]
  const or = (fallback: number) => (Number.isFinite(percent) ? percent : fallback)
  switch (kind) {
    case 'withholding': return -businessWithholding(base, percent === 3.3 ? 3 : 2).total
    case 'employment': return -percentDeduction(base, or(first.employment))
    case 'pension': {
      // 하한·상한은 그 요율을 쓰던 해의 값
      const rates = INSURANCE_SCHEDULE.find(r => r.pension === percent) ?? first
      return -nationalPensionEmployee(base, { ...rates, pension: or(first.pension) })
    }
    case 'health': return -healthInsuranceEmployee(base, { ...first, health: or(first.health) })
    case 'longTermCare': return -longTermCareEmployee(base, { ...first, longTermCare: or(first.longTermCare) })
  }
}

/**
 * 한 사람의 국민연금·건강보험·장기요양을 그 사람의 월 보수 합계로 한 번 계산해, 프로필(주방·캐셔)별 보수 비율로 나눈다.
 * 프로필마다 따로 계산하면 적은 쪽에도 국민연금 하한(40만 원)이 걸려 실제 보험료보다 더 뗀다.
 * 나눈 끝전은 보수가 가장 큰 프로필이 가진다 — 합계가 사람 단위 보험료와 정확히 같다.
 */
export function splitSocialInsurance(profilePays: { staffId: number; pay: number }[], labels: DeductionLabels): Record<number, { label: string; amount: number }[]> {
  const total = profilePays.reduce((s, p) => s + Math.max(0, p.pay), 0)
  const out: Record<number, { label: string; amount: number }[]> = {}
  for (const p of profilePays) out[p.staffId] = []
  if (total <= 0 || profilePays.length === 0) return out
  const largest = profilePays.reduce((a, b) => (b.pay > a.pay ? b : a))
  for (const label of socialInsuranceLabels(labels)) {
    const whole = -(quickDeductionAmount(label, total) ?? 0)
    let given = 0
    for (const p of profilePays) {
      if (p === largest) continue
      const share = Math.floor((whole * Math.max(0, p.pay)) / total / 10) * 10
      given += share
      if (share > 0) out[p.staffId].push({ label, amount: -share })
    }
    if (whole - given > 0) out[largest.staffId].push({ label, amount: -(whole - given) })
  }
  return out
}

export interface PayEstimateLine {
  label: string
  amount: number
  /** 관리자가 아직 넣지 않은 기본 공제를 미리 계산해 보여주는 줄 — 확정 전이라는 표시용 */
  estimated: boolean
}

/**
 * 근무자 화면의 예상 급여 — 급여정산 상세(PayrollDetailModal)와 같은 식이다: 기본급 + 저장된 조정 항목.
 * deductions에 든 바로 공제(직원 기본 공제, 화면에서 켠 원천징수, 국민연금·건강보험 대상이면 그 보험료)가 이 구간에 아직
 * 저장돼 있지 않으면(관리자 정산 전) 미리 계산해 넣는다. 같은 종류의 항목이 이미 있으면 그 저장값을 쓴다 — 두 번 빼지 않는다.
 * 금액을 함께 준 항목(사람 단위로 나눈 4대보험, splitSocialInsurance)은 그 금액을 그대로 쓴다.
 */
export function estimatePay(
  basePay: number,
  adjustments: { label: string; amount: number }[],
  deductions: (string | { label: string; amount: number })[],
): { lines: PayEstimateLine[]; finalPay: number } {
  const lines: PayEstimateLine[] = adjustments.map(a => ({ label: a.label, amount: a.amount, estimated: false }))
  const seen = new Set<string>()
  for (const d of deductions) {
    const label = typeof d === 'string' ? d : d.label
    const key = deductionKind(label) ?? label
    if (seen.has(key)) continue
    seen.add(key)
    const amount = typeof d === 'string' ? quickDeductionAmount(label, basePay) : d.amount
    if (amount != null && amount !== 0 && !adjustments.some(a => isSameDeduction(a.label, label))) {
      lines.push({ label, amount, estimated: true })
    }
  }
  return { lines, finalPay: basePay + lines.reduce((s, l) => s + l.amount, 0) }
}
