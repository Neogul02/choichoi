'use server'

import { supabaseAdmin } from '@/lib/supabase-admin-client'
import type { ApiResponse } from '@/types/api'
import type { StaffRole } from '@/types/database'
import { paidMinutes, shiftRawMinutes, minutesToHours, resolveBreakMinutes, formatTimeRange } from '@/lib/workhours'
import { kstToday, utcToKstDateStr, ymdToDateStr } from '@/lib/date'
import { DAY_NAMES as DAY_KO } from '@/lib/staffing'
import { decryptResidentId } from '@/lib/pii-crypto'
import { deductionLabels, isDefaultDeduction, splitSocialInsurance, type DefaultDeduction } from '@/lib/payroll-deductions'
import { evaluatePension, type PensionResult } from '@/lib/nationalPension'
import { FEATURES } from '@/lib/features'
import { averageDailyHours, continuousStartDate, JOB_CODE } from '@/lib/insuranceReport'
import { selectAllRows } from '@/lib/selectAllRows'
import { basePayByDate, type PaySegment } from '@/lib/wagePolicy'
import { customFlags, type ShiftTimeSource } from '@/lib/roster/query-helpers'
import { getAuthUser, isNextInternalControlFlowError, requireAdmin, requireManagerOrAdmin, wrap } from './_base'

export interface PayrollRow {
  staffId: number
  name: string
  phone: string | null
  bankName: string | null
  bankAccount: string | null
  /** 프로필 시급(원본) — 실제 적용 시급은 근무일에 따라 다를 수 있어 appliedRates를 본다 */
  hourlyRate: number | null
  days: number
  totalHours: number
  totalPay: number | null
  /** 적용 시급별 시간·금액 — 2027년부터 13,000원 하한(lib/wagePolicy) 때문에 한 구간에 둘일 수 있다 */
  paySegments: PaySegment[]
}

export interface StaffWorkAssignment {
  date: string
  dayName: string
  shiftName: string
  startTime: string
  endTime: string
  /** 그날 휴게(분) — 배정 개별값 > 파트 기본(급여와 같은 규칙). 계약서 근로시간이 급여와 맞도록 */
  breakMinutes: number
}

export async function fetchStaffAssignmentsInRange(
  staffId: number,
  fromDate: string,
  toDate: string,
  popupId?: number | null,
): Promise<ApiResponse<StaffWorkAssignment[]>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }

    let query = supabaseAdmin
      .from('roster_assignments')
      .select('work_date, start_time, end_time, break_minutes, roster_shifts!roster_assignments_shift_id_fkey(name, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes)')
      .eq('staff_id', staffId)
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
    // popup_id가 있으면 그 팝업 근무만 — 캐셔가 겸직으로 다른 팝업 로스터에도 배정된 경우
    // (staff_profiles.popup_id는 단일값이라 한 row가 여러 팝업 스케줄을 가질 수 있음, CLAUDE.md 참고)
    // 계약서에 다른 팝업 스케줄이 섞여 들어가는 것을 막는다.
    if (popupId != null) query = query.eq('popup_id', popupId)
    const { data, error } = await query.order('work_date', { ascending: true })

    if (error) return { success: false, error: error.message }

    const results: StaffWorkAssignment[] = (data ?? []).map(a => {
      const shiftRaw = a.roster_shifts
      const shift = (Array.isArray(shiftRaw) ? shiftRaw[0] : shiftRaw) as { name: string; start_time: string; end_time: string; break_minutes: number | null } | null
      const d = new Date(a.work_date + 'T00:00:00')
      return {
        date: a.work_date,
        dayName: DAY_KO[d.getDay()],
        // 파트가 삭제·비활성됐으면 이름 대신 실제 근무 시간대를 보여준다 (예전엔 '파트 미정'으로만 표시)
        shiftName: shift?.name ?? formatTimeRange(a.start_time ?? '00:00', a.end_time ?? '00:00'),
        // 근로계약서에 들어가는 시간 — 개별 수정된 근무 시간이 있으면 그 값이 실제 근무 조건이다
        startTime: a.start_time ?? shift?.start_time ?? '00:00',
        endTime: a.end_time ?? shift?.end_time ?? '00:00',
        breakMinutes: resolveBreakMinutes(a.break_minutes, shift?.break_minutes),
      }
    })

    return { success: true, data: results }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export interface StaffDayDetail {
  /** 배정 id — 근무 변경 요청이 어느 근무인지 가리킨다 */
  assignmentId: number
  date: string
  shiftName: string
  startTime: string
  endTime: string
  /** 유급 시간 (휴게 차감 후, 0.1h 단위 반올림) */
  hours: number
  /** 실근무 분 (휴게 차감 전) */
  rawMinutes: number
  /** 휴게 차감 분 — 근무일별 오버라이드 > 파트 고정 휴게 > 기본 1시간 (resolveBreakMinutes) */
  breakMinutes: number
  /** 유급 분 — 월 합계는 이 값을 합산 후 시간 환산해야 fetchMonthlyPayroll과 일치 */
  paidMinutes: number
  /** 파트 기본 시간이 아닌 개별 수정 시간인지 */
  isCustomTime: boolean
  /** 기본 휴게시간(1시간)이 아닌 이 근무일만 개별 오버라이드된 값인지 */
  isCustomBreak: boolean
}

export async function fetchStaffMonthlyDetail(
  staffId: number,
  year: number,
  month: number, // 0-indexed
): Promise<ApiResponse<StaffDayDetail[]>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }
    if (user.role !== 'admin' && user.role !== 'manager') {
      const { data: own } = await supabaseAdmin
        .from('staff_profiles')
        .select('id')
        .eq('user_profile_id', user.id)
        .eq('id', staffId)
        .maybeSingle()
      if (!own) return { success: false, error: '권한이 없습니다.' }
    }

    const pad = (n: number) => String(n).padStart(2, '0')
    const from = `${year}-${pad(month + 1)}-01`
    const lastDay = new Date(year, month + 1, 0).getDate()
    const to = `${year}-${pad(month + 1)}-${pad(lastDay)}`

    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .select('id, work_date, shift_id, start_time, end_time, break_minutes, roster_shifts!roster_assignments_shift_id_fkey(name, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes), popup_events(start_date, end_date)')
      .eq('staff_id', staffId)
      .gte('work_date', from)
      .lte('work_date', to)
      .order('work_date', { ascending: true })

    if (error) return { success: false, error: error.message }

    // 팝업 이벤트 종료 후에도 남아있는 유령 배정(직원이 다른 팝업으로 재배정된 뒤 예전 팝업 배정이 삭제되지 않은 경우)이
    // 급여에 중복 반영되는 것을 막는다 — 배정일이 연결된 팝업 이벤트 기간 밖이면 제외. 주방 등 popup_id가 없는 배정은 그대로 포함.
    const validRows = (data ?? []).filter(a => {
      const peRaw = a.popup_events
      const pe = (Array.isArray(peRaw) ? peRaw[0] : peRaw) as { start_date: string; end_date: string } | null
      if (!pe) return true
      return a.work_date >= pe.start_date && a.work_date <= pe.end_date
    })

    const details: StaffDayDetail[] = mapAssignmentsToDetails(validRows)

    return { success: true, data: details }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

// 팝업(행사) 기간이 월 경계를 넘어가도(예: 8/21~9/3) 한 번에 조회할 때 사용 — 캐셔 전용, 주방은 팝업에 속하지 않는다
export async function fetchStaffPopupDetail(
  staffId: number,
  popupId: number,
): Promise<ApiResponse<StaffDayDetail[]>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }
    if (user.role !== 'admin' && user.role !== 'manager') {
      const { data: own } = await supabaseAdmin
        .from('staff_profiles')
        .select('id')
        .eq('user_profile_id', user.id)
        .eq('id', staffId)
        .maybeSingle()
      if (!own) return { success: false, error: '권한이 없습니다.' }
    }

    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .select('id, work_date, shift_id, start_time, end_time, break_minutes, roster_shifts!roster_assignments_shift_id_fkey(name, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes)')
      .eq('staff_id', staffId)
      .eq('popup_id', popupId)
      .order('work_date', { ascending: true })

    if (error) return { success: false, error: error.message }

    return { success: true, data: mapAssignmentsToDetails(data ?? []) }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

type AssignmentDetailRow = {
  id: number
  work_date: string
  start_time: string | null
  end_time: string | null
  break_minutes: number | null
  roster_shifts: ShiftDetailRow[] | ShiftDetailRow | null
}

type ShiftDetailRow = ShiftTimeSource & { name: string }

function mapAssignmentsToDetails(rows: AssignmentDetailRow[]): StaffDayDetail[] {
  return rows.map(a => {
    const shiftRaw = a.roster_shifts
    const shift = (Array.isArray(shiftRaw) ? shiftRaw[0] : shiftRaw) as ShiftDetailRow | null
    const startTime: string = a.start_time ?? shift?.start_time ?? '00:00'
    const endTime: string = a.end_time ?? shift?.end_time ?? '00:00'
    const rawMinutes = shiftRawMinutes(startTime, endTime)
    const breakMinutes = resolveBreakMinutes(a.break_minutes, shift?.break_minutes)
    const paid = paidMinutes(startTime, endTime, a.break_minutes, shift?.break_minutes)
    return {
      assignmentId: a.id,
      date: a.work_date,
      shiftName: shift?.name ?? formatTimeRange(startTime, endTime),
      startTime: startTime.slice(0, 5),
      endTime: endTime.slice(0, 5),
      hours: minutesToHours(paid),
      rawMinutes, breakMinutes, paidMinutes: paid,
      ...customFlags(startTime, endTime, breakMinutes, shift),
    }
  })
}

type ShiftTimeRow = { start_time: string; end_time: string; break_minutes: number | null }
type PayrollAssignmentRow = {
  staff_id: number
  start_time: string | null
  end_time: string | null
  break_minutes: number | null
  work_date: string
  roster_shifts: ShiftTimeRow[] | ShiftTimeRow | null
}

// 파트 시각·휴게는 배정 행에 조인해서 받는다 — 예전엔 roster_shifts 테이블 전체를 따로 읽어 맵으로 맞췄다.
// 조인 결과가 없어도(파트 삭제 등) 근무 사실은 유효하므로 건너뛰지 않는다. 시간·휴게는 배정 행의 확정값이 우선이다.
const PAYROLL_ASSIGNMENT_COLUMNS = 'staff_id, start_time, end_time, break_minutes, work_date, roster_shifts!roster_assignments_shift_id_fkey(start_time, end_time, break_minutes)'

type StaffPaidTotal = { days: number; minutes: number; byDate: { date: string; paidMinutes: number }[] }

function sumPaidByStaff(rows: PayrollAssignmentRow[]): Map<number, StaffPaidTotal> {
  const totals = new Map<number, StaffPaidTotal>()
  for (const a of rows) {
    const shift = (Array.isArray(a.roster_shifts) ? a.roster_shifts[0] : a.roster_shifts) ?? null
    const startStr = a.start_time ?? shift?.start_time
    const endStr = a.end_time ?? shift?.end_time
    if (!startStr || !endStr) continue // 시간이 전혀 없는 행은 계산 불가 — 백필 이후로는 존재하지 않는다
    const paidMin = paidMinutes(startStr, endStr, a.break_minutes, shift?.break_minutes)
    const prev = totals.get(a.staff_id) ?? { days: 0, minutes: 0, byDate: [] }
    prev.byDate.push({ date: a.work_date, paidMinutes: paidMin })
    totals.set(a.staff_id, { days: prev.days + 1, minutes: prev.minutes + paidMin, byDate: prev.byDate })
  }
  return totals
}

function buildPayrollRows(
  totals: Map<number, StaffPaidTotal>,
  staffMap: Map<number, { id: number; name: string; phone: string | null; bank_name: string | null; bank_account: string | null; hourly_rate: number | null }>,
): PayrollRow[] {
  const rows: PayrollRow[] = []
  for (const [staffId, { days, minutes, byDate }] of totals) {
    const staff = staffMap.get(staffId)
    if (!staff) continue
    const totalHours = minutesToHours(minutes)
    const { pay: totalPay, segments } = basePayByDate(byDate, staff.hourly_rate)
    rows.push({ staffId, name: staff.name, phone: staff.phone, bankName: staff.bank_name ?? null, bankAccount: staff.bank_account ?? null, hourlyRate: staff.hourly_rate, days, totalHours, totalPay, paySegments: segments })
  }
  rows.sort((a, b) => b.totalHours - a.totalHours)
  return rows
}

export async function fetchMonthlyPayroll(
  staffRole: StaffRole,
  year: number,
  month: number, // 0-indexed
): Promise<ApiResponse<PayrollRow[]>> {
  try {
    const user = await getAuthUser()
    if (!user || (user.role !== 'admin' && user.role !== 'manager')) return { success: false, error: '권한이 없습니다.' }

    const pad = (n: number) => String(n).padStart(2, '0')
    const from = `${year}-${pad(month + 1)}-01`
    const lastDay = new Date(year, month + 1, 0).getDate()
    const to = `${year}-${pad(month + 1)}-${pad(lastDay)}`

    const [assignRes, staffRes] = await Promise.all([
      supabaseAdmin
        .from('roster_assignments')
        .select(`${PAYROLL_ASSIGNMENT_COLUMNS}, popup_events(start_date, end_date)`)
        .eq('staff_role', staffRole)
        .gte('work_date', from)
        .lte('work_date', to),
      supabaseAdmin
        .from('staff_profiles')
        .select('id, name, phone, bank_name, bank_account, hourly_rate')
        .eq('staff_role', staffRole),
    ])

    if (assignRes.error) return { success: false, error: assignRes.error.message }

    const staffMap = new Map((staffRes.data ?? []).map(s => [s.id, s]))

    // 팝업 이벤트 종료 후 남은 유령 배정은 급여 합계에서 제외 (fetchStaffMonthlyDetail과 동일 기준)
    const valid = (assignRes.data ?? []).filter(a => {
      const peRaw = a.popup_events
      const pe = (Array.isArray(peRaw) ? peRaw[0] : peRaw) as { start_date: string; end_date: string } | null
      return !pe || (a.work_date >= pe.start_date && a.work_date <= pe.end_date)
    })

    return { success: true, data: buildPayrollRows(sumPaidByStaff(valid as PayrollAssignmentRow[]), staffMap) }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export interface PensionRow extends PensionResult {
  /** 같은 사람의 근무를 역할(주방·캐셔) 구분 없이 합친 값 */
  days: number
  hours: number
  /** 세전 보수 — 기본급 + 이 달 수당 + 캐셔 팝업 정산 수당 중 이 달 몫 */
  pay: number
  /** 이 프로필이 떼야 할 국민연금·건강보험·장기요양 — 사람 단위로 한 번 계산해 프로필별 보수 비율로 나눈 값(대상일 때만) */
  deductions: { label: string; amount: number }[]
}

/**
 * 국민연금 가입 대상 판정 — staffId → 판정. 판정 규칙은 lib/nationalPension.ts.
 * 같은 사람이 달마다 주방·캐셔 프로필을 오가므로 역할별 급여 목록이 아니라 사람 단위로 합친다
 * (계정 연결 → 전화번호 → 프로필 순으로 같은 사람을 묶는다). 그 사람의 모든 프로필 id에 같은 판정을 돌려준다.
 */
export async function fetchPensionStatus(year: number, month: number): Promise<ApiResponse<Record<number, PensionRow>>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    return computePensionStatusUnchecked(year, month)
  })
}

/** 같은 사람 묶기 — 계정 연결 → 전화번호 → 프로필. 국민연금 판정과 4대보험 자료가 같은 기준을 쓴다 */
function personKeyOf(staffId: number, s: { user_profile_id: string | null; phone: string | null } | undefined): string {
  if (s?.user_profile_id) return `user:${s.user_profile_id}`
  const digits = (s?.phone ?? '').replace(/\D/g, '')
  return digits ? `phone:${digits}` : `staff:${staffId}`
}

type PensionAssignmentRow = PayrollAssignmentRow & { work_date: string; popup_id: number | null; popup_events: unknown }

/** 팝업 기간 밖 유령 배정은 뺀다 — 급여와 같은 기준 */
function withinPopupPeriod(a: { work_date: string; popup_events: unknown }): boolean {
  const pe = (Array.isArray(a.popup_events) ? a.popup_events[0] : a.popup_events) as { start_date: string; end_date: string } | null
  return !pe || (a.work_date >= pe.start_date && a.work_date <= pe.end_date)
}

// 권한 검사 없는 내부 구현 — export하지 않는다(급여정산·직원 예상 급여가 각자 권한을 확인한 뒤 부른다).
// onlyStaffIds를 주면 그 프로필들(한 사람)만 읽는다 — 근무자 화면이 회사 전체를 매번 계산하지 않게.
async function computePensionStatusUnchecked(year: number, month: number, onlyStaffIds?: number[]): Promise<Record<number, PensionRow>> {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11) throw new Error('잘못된 달입니다.')
  if (onlyStaffIds && onlyStaffIds.length === 0) return {}
  const pad = (n: number) => String(n).padStart(2, '0')
  const py = month === 0 ? year - 1 : year
  const pm = month === 0 ? 11 : month - 1
  const prevFrom = `${py}-${pad(pm + 1)}-01`
  const from = `${year}-${pad(month + 1)}-01`
  const to = `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}`
  const cols = `${PAYROLL_ASSIGNMENT_COLUMNS}, popup_id, popup_events(start_date, end_date)`

  const [assignRows, staffRes, monthAdjRes] = await Promise.all([
    selectAllRows<PensionAssignmentRow>((a, b) => {
      let q = supabaseAdmin.from('roster_assignments').select(cols).gte('work_date', prevFrom).lte('work_date', to)
      if (onlyStaffIds) q = q.in('staff_id', onlyStaffIds)
      return q.order('id').range(a, b) as never
    }),
    onlyStaffIds
      ? supabaseAdmin.from('staff_profiles').select('id, phone, hourly_rate, user_profile_id').in('id', onlyStaffIds)
      : supabaseAdmin.from('staff_profiles').select('id, phone, hourly_rate, user_profile_id'),
    (onlyStaffIds
      ? supabaseAdmin.from('payroll_adjustments').select('staff_id, amount').eq('period_key', `month:${year}-${month}`).in('staff_id', onlyStaffIds)
      : supabaseAdmin.from('payroll_adjustments').select('staff_id, amount').eq('period_key', `month:${year}-${month}`)),
  ])
  if (staffRes.error) throw new Error(staffRes.error.message)
  if (monthAdjRes.error) throw new Error(monthAdjRes.error.message)

  const valid = assignRows.filter(withinPopupPeriod)
  const staff = new Map((staffRes.data ?? []).map(s => [s.id as number, s]))
  const personOf = (staffId: number) => personKeyOf(staffId, staff.get(staffId))
  const cur = valid.filter(a => a.work_date >= from)
  const prevPersons = new Set(valid.filter(a => a.work_date < from).map(a => personOf(a.staff_id)))

  // 수당(양수 조정) — 이 달 정산 구간 + 캐셔 팝업 정산 구간 중 이 달 몫(그 팝업 유급 분 중 이 달 비율)
  const bonus = new Map<number, number>()
  const addBonus = (staffId: number, amount: number) => bonus.set(staffId, (bonus.get(staffId) ?? 0) + amount)
  for (const a of monthAdjRes.data ?? []) if (a.amount > 0) addBonus(a.staff_id, a.amount)
  const curPopupIds = [...new Set(cur.map(a => a.popup_id).filter((v): v is number => v != null))]
  const curStaffIds = [...new Set(cur.map(a => a.staff_id))]
  if (curPopupIds.length > 0) {
    const { data: popupAdj, error } = await supabaseAdmin
      .from('payroll_adjustments').select('staff_id, amount, period_key')
      .in('period_key', curPopupIds.map(id => `popup:${id}`)).in('staff_id', curStaffIds).gt('amount', 0)
    if (error) throw new Error(error.message)
    if ((popupAdj ?? []).length > 0) {
      const popupRows = (await selectAllRows<PensionAssignmentRow>((a, b) => supabaseAdmin.from('roster_assignments').select(cols)
        .in('popup_id', curPopupIds).in('staff_id', curStaffIds).order('id').range(a, b) as never)).filter(withinPopupPeriod)
      for (const adj of popupAdj ?? []) {
        const popupId = Number(adj.period_key.slice('popup:'.length))
        const mine = popupRows.filter(r => r.staff_id === adj.staff_id && r.popup_id === popupId)
        const all = sumPaidByStaff(mine).get(adj.staff_id)?.minutes ?? 0
        const inMonth = sumPaidByStaff(mine.filter(r => r.work_date >= from && r.work_date <= to)).get(adj.staff_id)?.minutes ?? 0
        if (all > 0 && inMonth > 0) addBonus(adj.staff_id, Math.round((adj.amount * inMonth) / all))
      }
    }
  }

  // 유급 시간·기본급은 프로필별(시급이 프로필에 있다)로 급여와 같은 식으로 구한 뒤 사람 단위로 더한다
  type Person = { dates: Set<string>; minutes: number; profiles: { staffId: number; pay: number }[] }
  const persons = new Map<string, Person>()
  for (const [staffId, { minutes, byDate }] of sumPaidByStaff(cur)) {
    const key = personOf(staffId)
    const p = persons.get(key) ?? { dates: new Set<string>(), minutes: 0, profiles: [] }
    const rate = staff.get(staffId)?.hourly_rate ?? null
    p.minutes += minutes
    p.profiles.push({ staffId, pay: (basePayByDate(byDate, rate).pay ?? 0) + (bonus.get(staffId) ?? 0) })
    persons.set(key, p)
  }
  for (const a of cur) persons.get(personOf(a.staff_id))?.dates.add(a.work_date)

  // 4대보험 요율은 근무한 달이 정한다 — 지급일은 원천징수에만 쓰여 여기서는 상관없다
  const labels = deductionLabels(kstToday(), ymdToDateStr(year, month, 1))
  const out: Record<number, PensionRow> = {}
  for (const [key, p] of persons) {
    const hours = minutesToHours(p.minutes)
    const pay = p.profiles.reduce((s, x) => s + x.pay, 0)
    const result = evaluatePension({ days: p.dates.size, hours, pay, workedPrevMonth: prevPersons.has(key) })
    const split = result.status === 'eligible' ? splitSocialInsurance(p.profiles, labels) : {}
    for (const { staffId } of p.profiles) out[staffId] = { ...result, days: p.dates.size, hours, pay, deductions: split[staffId] ?? [] }
  }
  return out
}

/** 한 사람의 모든 프로필 id — 근무자 화면이 그 사람만 판정하도록(personKeyOf와 같은 묶음 기준) */
async function personStaffIds(staffId: number): Promise<number[]> {
  const { data: me, error } = await supabaseAdmin.from('staff_profiles').select('id, phone, user_profile_id').eq('id', staffId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!me) return []
  if (!me.user_profile_id && !(me.phone ?? '').replace(/\D/g, '')) return [staffId]
  const { data: all, error: allErr } = await supabaseAdmin.from('staff_profiles').select('id, phone, user_profile_id')
  if (allErr) throw new Error(allErr.message)
  const key = personKeyOf(me.id, me)
  return (all ?? []).filter(s => personKeyOf(s.id, s) === key).map(s => s.id)
}

export interface InsuranceReportRow {
  /** 같은 사람 묶음 키(personKeyOf) — 화면에서 사람을 가리는 키. 이름이 같은 두 사람도 다르다 */
  key: string
  name: string
  /** 복호화한 주민등록번호 — 계정에 등록하지 않았으면 null */
  residentId: string | null
  phone: string | null
  /** 주방·캐셔 — 둘 다 했으면 그 달 더 많이 일한 쪽 */
  staffRole: StaffRole
  /** 직종 부호(lib/insuranceReport JOB_CODE) — staffRole 기준 */
  jobCode: string
  /** 그 달 근무한 날(1~31) */
  workDays: number[]
  days: number
  hours: number
  avgDailyHours: number
  /** 세전 보수 — 기본급 + 수당 */
  pay: number
  /** 이번 달까지 끊김 없이 이어진 근무의 첫날(자격취득일) */
  startDate: string | null
  pension: PensionResult
}

/**
 * 세무사에게 보내는 월별 4대보험 자료 — 그 달 일한 모든 사람(주방·캐셔 합산)의 근무일·시간·보수와 국민연금·건강보험 판정.
 * 주민등록번호를 복호화하므로 admin만. 엑셀은 화면이 만든다(PayrollPanel).
 */
export async function fetchInsuranceReport(year: number, month: number): Promise<ApiResponse<InsuranceReportRow[]>> {
  return wrap(async () => {
    await requireAdmin()
    const pension = await computePensionStatusUnchecked(year, month)
    const pad = (n: number) => String(n).padStart(2, '0')
    const reportMonth = `${year}-${pad(month + 1)}`
    const to = `${reportMonth}-${pad(new Date(year, month + 1, 0).getDate())}`

    // 입사일 계산에 지난 근무 전체가 필요하다 — PostgREST 기본 1000행 제한에 걸리지 않게 나눠 읽는다
    const history = await selectAllRows<{ staff_id: number; work_date: string; staff_role: StaffRole; popup_events: unknown }>((a, b) =>
      supabaseAdmin.from('roster_assignments').select('staff_id, work_date, staff_role, popup_events(start_date, end_date)')
        .lte('work_date', to).order('id').range(a, b) as never)
    const valid = history.filter(withinPopupPeriod)

    const { data: staffRows, error: staffErr } = await supabaseAdmin.from('staff_profiles').select('id, name, phone, user_profile_id')
    if (staffErr) throw new Error(staffErr.message)
    const staff = new Map((staffRows ?? []).map(s => [s.id as number, s]))

    type Person = { staffIds: Set<number>; dates: Set<string>; monthDates: Set<string>; roleDays: Record<StaffRole, number> }
    const persons = new Map<string, Person>()
    for (const a of valid) {
      const key = personKeyOf(a.staff_id, staff.get(a.staff_id))
      const p = persons.get(key) ?? { staffIds: new Set<number>(), dates: new Set<string>(), monthDates: new Set<string>(), roleDays: { kitchen: 0, cashier: 0 } }
      p.dates.add(a.work_date)
      if (a.work_date.startsWith(reportMonth)) {
        p.staffIds.add(a.staff_id)
        p.monthDates.add(a.work_date)
        p.roleDays[a.staff_role] += 1
      }
      persons.set(key, p)
    }

    const userIds = [...new Set([...persons.values()].flatMap(p => [...p.staffIds].map(id => staff.get(id)?.user_profile_id).filter((v): v is string => !!v)))]
    const rrnByUser = new Map<string, string>()
    if (userIds.length > 0) {
      const { data, error } = await supabaseAdmin.from('user_profiles').select('id, resident_reg_no_enc').in('id', userIds)
      if (error) throw new Error(error.message)
      for (const u of data ?? []) if (u.resident_reg_no_enc) rrnByUser.set(u.id, decryptResidentId(u.resident_reg_no_enc))
    }

    const rows: InsuranceReportRow[] = []
    for (const [personKey, p] of persons) {
      if (p.monthDates.size === 0) continue
      const ids = [...p.staffIds]
      const pen = ids.map(id => pension[id]).find(Boolean)
      if (!pen) continue
      const profile = staff.get(ids[0])
      const userId = ids.map(id => staff.get(id)?.user_profile_id).find((v): v is string => !!v)
      const { days, hours, pay, status, reasons } = pen
      const staffRole: StaffRole = p.roleDays.cashier > p.roleDays.kitchen ? 'cashier' : 'kitchen'
      rows.push({
        key: personKey,
        name: profile?.name ?? '?',
        residentId: userId ? rrnByUser.get(userId) ?? null : null,
        phone: ids.map(id => staff.get(id)?.phone).find((v): v is string => !!v) ?? null,
        staffRole,
        jobCode: JOB_CODE[staffRole],
        workDays: [...p.monthDates].map(d => Number(d.slice(8))).sort((a, b) => a - b),
        days, hours, avgDailyHours: averageDailyHours(hours, days), pay,
        startDate: continuousStartDate([...p.dates], reportMonth),
        pension: { status, reasons },
      })
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  })
}

export interface PopupPayrollResult {
  popup: { id: number; name: string; startDate: string; endDate: string }
  rows: PayrollRow[]
}

// 팝업(행사) 단위 급여 집계 — 팝업 기간이 월 경계를 넘어가도(예: 8/21~9/3) 한 번에 정산할 때 사용.
// 캐셔 전용(주방은 popup_id가 없다) — roster_assignments.popup_id로 직접 필터링하므로 다른 팝업 배정이 섞일 여지가 없다.
export async function fetchPopupPayroll(popupId: number): Promise<ApiResponse<PopupPayrollResult>> {
  try {
    const user = await getAuthUser()
    if (!user || (user.role !== 'admin' && user.role !== 'manager')) return { success: false, error: '권한이 없습니다.' }

    const { data: popup, error: popupError } = await supabaseAdmin
      .from('popup_events')
      .select('id, name, start_date, end_date')
      .eq('id', popupId)
      .maybeSingle()
    if (popupError) return { success: false, error: popupError.message }
    if (!popup) return { success: false, error: '팝업을 찾을 수 없습니다.' }

    // 팝업 기간 밖 날짜로 남은 배정은 DB에서 거른다 (fetchStaffMonthlyDetail과 동일 기준의 방어 로직)
    const [assignRes, staffRes] = await Promise.all([
      supabaseAdmin
        .from('roster_assignments')
        .select(PAYROLL_ASSIGNMENT_COLUMNS)
        .eq('popup_id', popupId)
        .gte('work_date', popup.start_date)
        .lte('work_date', popup.end_date),
      supabaseAdmin
        .from('staff_profiles')
        .select('id, name, phone, bank_name, bank_account, hourly_rate')
        .eq('staff_role', 'cashier'),
    ])

    if (assignRes.error) return { success: false, error: assignRes.error.message }

    const staffMap = new Map((staffRes.data ?? []).map(s => [s.id, s]))
    const totals = sumPaidByStaff((assignRes.data ?? []) as PayrollAssignmentRow[])

    return {
      success: true,
      data: {
        popup: { id: popup.id, name: popup.name, startDate: popup.start_date, endDate: popup.end_date },
        rows: buildPayrollRows(totals, staffMap),
      },
    }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 팝업의 오늘까지 캐셔 기본급 합계 — 통계 '팝업 손익'. 아직 오지 않은 근무는 매출도 없으니 넣지 않는다 */
export async function fetchPopupLaborCost(popupId: number): Promise<ApiResponse<{ cost: number; hours: number; missingRate: string[] }>> {
  return wrap(async () => {
    await requireAdmin()
    if (!Number.isInteger(popupId) || popupId <= 0) throw new Error('팝업 ID가 올바르지 않습니다.')
    const { data: popup, error: popupError } = await supabaseAdmin.from('popup_events').select('start_date, end_date').eq('id', popupId).maybeSingle()
    if (popupError) throw new Error(popupError.message)
    if (!popup) throw new Error('팝업을 찾을 수 없습니다.')
    const today = kstToday()
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .select(PAYROLL_ASSIGNMENT_COLUMNS)
      .eq('popup_id', popupId)
      .gte('work_date', popup.start_date)
      .lte('work_date', popup.end_date < today ? popup.end_date : today)
    if (error) throw new Error(error.message)
    const totals = sumPaidByStaff((data ?? []) as PayrollAssignmentRow[])
    const { data: staff, error: staffError } = totals.size === 0 ? { data: [], error: null } : await supabaseAdmin
      .from('staff_profiles').select('id, name, phone, bank_name, bank_account, hourly_rate').in('id', [...totals.keys()])
    if (staffError) throw new Error(staffError.message)
    const rows = buildPayrollRows(totals, new Map((staff ?? []).map(s => [s.id, s])))
    return {
      cost: rows.reduce((sum, r) => sum + (r.totalPay ?? 0), 0),
      hours: Math.round(rows.reduce((sum, r) => sum + r.totalHours, 0) * 10) / 10,
      missingRate: rows.filter(r => r.totalPay == null).map(r => r.name),
    }
  })
}

// ────────────────────────────────────────────────────────────────
//  급여 정산 상태 (지급 완료 / 조정 항목) — 브라우저 localStorage 대신 DB에 보관해
//  기기를 바꾸거나 다른 관리자가 봐도 같은 상태가 보이고, 매달 다시 입력하지 않게 한다.
// ────────────────────────────────────────────────────────────────

/** 정산 구간 식별자 — 'month:2026-8'(month는 0-based) 또는 'popup:12' */
export type PayrollPeriodKey = string

export interface PayrollAdjustment {
  id: number
  label: string
  amount: number
}

export interface PayrollSettlement {
  paidStaffIds: number[]
  /** staffId → 지급 완료로 표시한 날(KST YYYY-MM-DD) — 원천징수 세율을 고르는 지급일로 쓴다 */
  paidOn: Record<number, string>
  /** staffId → 조정 항목 목록 */
  adjustments: Record<number, PayrollAdjustment[]>
}

const PERIOD_KEY_RE = /^(month:\d{4}-(?:[0-9]|1[01])|popup:\d+)$/

function assertPeriodKey(key: string) {
  if (!PERIOD_KEY_RE.test(key)) throw new Error('잘못된 정산 구간입니다.')
}

/** 한 정산 구간의 지급 완료 + 조정 항목을 한 번에 조회 */
export async function fetchPayrollSettlement(periodKey: PayrollPeriodKey): Promise<ApiResponse<PayrollSettlement>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    assertPeriodKey(periodKey)

    const [paidRes, adjRes] = await Promise.all([
      supabaseAdmin.from('payroll_payments').select('staff_id, paid_at').eq('period_key', periodKey),
      supabaseAdmin.from('payroll_adjustments').select('id, staff_id, label, amount').eq('period_key', periodKey).order('id'),
    ])
    if (paidRes.error) throw new Error(paidRes.error.message)
    if (adjRes.error) throw new Error(adjRes.error.message)

    const adjustments: Record<number, PayrollAdjustment[]> = {}
    for (const a of adjRes.data ?? []) {
      (adjustments[a.staff_id] ??= []).push({ id: a.id, label: a.label, amount: a.amount })
    }
    return {
      paidStaffIds: (paidRes.data ?? []).map(p => p.staff_id),
      paidOn: Object.fromEntries((paidRes.data ?? []).map(p => [p.staff_id, utcToKstDateStr(p.paid_at)])),
      adjustments,
    }
  })
}

export async function setPayrollPaid(periodKey: PayrollPeriodKey, staffId: number, paid: boolean): Promise<ApiResponse> {
  return wrap(async () => {
    const user = await requireManagerOrAdmin()
    assertPeriodKey(periodKey)

    if (paid) {
      // 같은 구간·직원 재체크는 unique 제약에 걸리므로 upsert로 멱등 처리
      const { error } = await supabaseAdmin
        .from('payroll_payments')
        .upsert({ period_key: periodKey, staff_id: staffId, paid_by: user.id }, { onConflict: 'period_key,staff_id' })
      if (error) throw new Error(error.message)
    } else {
      const { error } = await supabaseAdmin
        .from('payroll_payments').delete().eq('period_key', periodKey).eq('staff_id', staffId)
      if (error) throw new Error(error.message)
    }
  })
}

export async function addPayrollAdjustment(
  periodKey: PayrollPeriodKey, staffId: number, label: string, amount: number,
  // 비율 공제(원천징수 등)는 달마다 금액이 달라 고정 금액 프리셋으로 쌓으면 다음 달에 틀린 값을 넣게 된다
  savePreset = true,
): Promise<ApiResponse<PayrollAdjustment>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    assertPeriodKey(periodKey)
    const trimmed = label.trim()
    if (!trimmed) throw new Error('항목명을 입력해주세요.')
    if (!Number.isSafeInteger(amount)) throw new Error('금액은 정수만 입력할 수 있습니다.')

    const { data, error } = await supabaseAdmin
      .from('payroll_adjustments')
      .insert({ period_key: periodKey, staff_id: staffId, label: trimmed, amount })
      .select('id, label, amount')
      .single()
    if (error) throw new Error(error.message)

    // 같은 항목명·금액 조합을 프리셋으로 축적 — 다음 달엔 클릭 한 번으로 추가
    if (savePreset) {
      await supabaseAdmin
        .from('payroll_adjustment_presets')
        .upsert({ label: trimmed, amount }, { onConflict: 'label,amount', ignoreDuplicates: true })
    }

    return data as PayrollAdjustment
  })
}

export interface StaffPayEstimateInfo {
  hourlyRate: number | null
  /** 이 달(month 정산 구간)에 저장된 조정 항목 — 캐셔의 팝업 구간 조정은 달에 묶이지 않아 포함하지 않는다 */
  adjustments: PayrollAdjustment[]
  defaultDeduction: DefaultDeduction | null
  /** 관리자가 급여정산에서 이 달 지급 완료로 체크했는지 */
  paid: boolean
  /** 지급 완료로 표시한 날(KST) — 지급 전이면 null */
  paidOn: string | null
  /** 이 달 국민연금 판정(lib/nationalPension) — 대상이면 예상 급여에 국민연금 공제를 미리 넣는다 */
  pension: PensionRow | null
}

/**
 * 스케줄 화면의 이달 예상 급여용 — 시급·이 달 조정 항목·기본 공제. 본인 또는 admin|manager만.
 * 기본급은 화면이 이미 받은 일별 상세(fetchStaffMonthlyDetail)로 계산한다 — 급여정산 상세와 같은 방식.
 */
export async function fetchStaffPayEstimateInfo(
  staffId: number,
  year: number,
  month: number, // 0-indexed
): Promise<ApiResponse<StaffPayEstimateInfo>> {
  return wrap(async () => {
    const user = await getAuthUser()
    if (!user) throw new Error('로그인이 필요합니다.')
    const periodKey = `month:${year}-${month}`
    assertPeriodKey(periodKey)

    let staffQuery = supabaseAdmin.from('staff_profiles').select('hourly_rate, default_deduction').eq('id', staffId)
    if (user.role !== 'admin' && user.role !== 'manager') staffQuery = staffQuery.eq('user_profile_id', user.id)
    let { data: staff, error: staffError } = await staffQuery.maybeSingle()
    // 마이그레이션(20261028090000) 적용 전이면 default_deduction 컬럼이 없다 — 기본 공제 없이 동작
    if (staffError && isMissingColumnError(staffError.code)) {
      let fallback = supabaseAdmin.from('staff_profiles').select('hourly_rate').eq('id', staffId)
      if (user.role !== 'admin' && user.role !== 'manager') fallback = fallback.eq('user_profile_id', user.id)
      const res = await fallback.maybeSingle()
      staff = res.data ? { ...res.data, default_deduction: null } : null
      staffError = res.error
    }
    if (staffError) throw new Error(staffError.message)
    if (!staff) throw new Error('권한이 없습니다.')

    const [{ data: adj, error: adjError }, { data: payment, error: paidError }, pensionMap] = await Promise.all([
      supabaseAdmin
        .from('payroll_adjustments')
        .select('id, label, amount')
        .eq('period_key', periodKey)
        .eq('staff_id', staffId)
        .order('id'),
      supabaseAdmin
        .from('payroll_payments')
        .select('paid_at')
        .eq('period_key', periodKey)
        .eq('staff_id', staffId)
        .maybeSingle(),
      // 원천징수 정산 기간(lib/features)에는 근무자 화면에 국민연금·건강보험 예상 공제·안내를 내지 않는다
      FEATURES.socialInsuranceAuto
        ? personStaffIds(staffId).then(ids => computePensionStatusUnchecked(year, month, ids))
        : Promise.resolve({} as Record<number, PensionRow>),
    ])
    if (adjError) throw new Error(adjError.message)
    if (paidError) throw new Error(paidError.message)

    return {
      hourlyRate: staff.hourly_rate,
      adjustments: (adj ?? []) as PayrollAdjustment[],
      defaultDeduction: isDefaultDeduction(staff.default_deduction) ? staff.default_deduction : null,
      paid: payment != null,
      paidOn: payment ? utcToKstDateStr(payment.paid_at) : null,
      pension: pensionMap[staffId] ?? null,
    }
  })
}

// 컬럼이 없을 때 PostgREST가 돌려주는 코드 — select는 Postgres 42703, insert/update는 스키마 캐시 PGRST204
const isMissingColumnError = (code: string | undefined) => code === '42703' || code === 'PGRST204'

/** 직원별 기본 공제 — staffId → 'withholding33' | 'employment_insurance' (정하지 않은 직원은 빠진다) */
export async function fetchDefaultDeductions(): Promise<ApiResponse<Record<number, DefaultDeduction>>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, default_deduction')
      .not('default_deduction', 'is', null)
    if (error) {
      // 마이그레이션(20261028090000) 적용 전이면 컬럼이 없다 — 급여 화면은 기본 공제 없이 그대로 동작해야 한다
      if (isMissingColumnError(error.code)) return {}
      throw new Error(error.message)
    }
    const map: Record<number, DefaultDeduction> = {}
    for (const r of data ?? []) if (isDefaultDeduction(r.default_deduction)) map[r.id] = r.default_deduction
    return map
  })
}

export async function setStaffDefaultDeduction(staffId: number, value: DefaultDeduction | null): Promise<ApiResponse> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    if (!Number.isInteger(staffId)) throw new Error('잘못된 요청입니다.')
    if (value !== null && !isDefaultDeduction(value)) throw new Error('알 수 없는 공제 방식입니다.')
    const { error } = await supabaseAdmin.from('staff_profiles').update({ default_deduction: value }).eq('id', staffId)
    if (error) {
      if (isMissingColumnError(error.code)) throw new Error('기본 공제 저장용 DB 마이그레이션이 아직 적용되지 않았습니다.')
      throw new Error(error.message)
    }
  })
}

export async function removePayrollAdjustment(id: number): Promise<ApiResponse> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    const { error } = await supabaseAdmin.from('payroll_adjustments').delete().eq('id', id)
    if (error) throw new Error(error.message)
  })
}

export async function fetchAdjustmentPresets(): Promise<ApiResponse<{ id: number; label: string; amount: number }[]>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    const { data, error } = await supabaseAdmin
      .from('payroll_adjustment_presets')
      .select('id, label, amount')
      .order('created_at', { ascending: false })
      .limit(12)
    if (error) throw new Error(error.message)
    return data ?? []
  })
}

export async function removeAdjustmentPreset(id: number): Promise<ApiResponse> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    const { error } = await supabaseAdmin.from('payroll_adjustment_presets').delete().eq('id', id)
    if (error) throw new Error(error.message)
  })
}

// ────────────────────────────────────────────────────────────────
//  근로복지공단 단기간근로자 고용신고 서식 작성용 주민등록번호 열람 — admin 전용
// ────────────────────────────────────────────────────────────────
export async function fetchWelfareReportResidentId(staffId: number): Promise<ApiResponse<{ residentId: string | null }>> {
  return wrap(async () => {
    await requireAdmin()

    const { data: staff, error: staffErr } = await supabaseAdmin
      .from('staff_profiles')
      .select('user_profile_id')
      .eq('id', staffId)
      .maybeSingle()
    if (staffErr) throw new Error(staffErr.message)
    if (!staff?.user_profile_id) return { residentId: null }

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('user_profiles')
      .select('resident_reg_no_enc')
      .eq('id', staff.user_profile_id)
      .maybeSingle()
    if (profileErr) throw new Error(profileErr.message)
    if (!profile?.resident_reg_no_enc) return { residentId: null }

    const residentId = decryptResidentId(profile.resident_reg_no_enc)

    return { residentId }
  })
}
