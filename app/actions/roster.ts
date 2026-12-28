'use server'

import { supabaseAdmin } from '@/lib/supabase-admin-client'
import type { ApiResponse } from '@/types/api'
import type { RosterShift, RosterShiftRequirement, RosterAssignment, StaffRole } from '@/types/database'
import { paidMinutes, shiftRawMinutes, minutesToHours, resolveBreakMinutes } from '@/lib/workhours'
import { buildTierRanking } from '@/lib/tierRanking'
import { signAvatarPaths } from '@/lib/avatar-server'
import { addDays, kstNow, kstToday, kstYearMonth, ymdToDateStr, monthEndDateStr } from '@/lib/date'
import { AuthError, wrap, requireAuth, requireAdmin, requireManagerOrAdmin } from './_base'
import { isWeekendDay, type WeekendConfig } from '@/lib/staffing'
import { selectAllRows } from '@/lib/selectAllRows'
import { joinStaffToPopup } from '@/lib/staff-popup-join'
import type { HiringPopup, HiringSource } from '@/lib/roster/hiring'
import { buildMyRecords, type MyRecords, type WorkDay } from '@/lib/myRecords'
import { pickNextShift, type NextShift } from '@/lib/nextShift'
import { planFixedDays, type FixedDayStaff } from '@/lib/roster/fixedDays'
import { ASSIGNMENT_COLUMNS, SNAPSHOT_COLUMNS, DEFAULT_SHIFTS, applyUnitFilter, castAssignment, castAssignments, isAllPopups, materializeFromShift } from '@/lib/roster/query-helpers'

// 스케줄 단위(unit) = 주방 전체(popupId null) 또는 캐셔의 특정 팝업
export interface RosterUnit {
  staffRole: StaffRole
  popupId: number | null
}

export interface RosterShiftInput {
  name: string
  start_time: string
  end_time: string
  weekday_required: number
  weekend_required: number
  active_from?: string | null
  active_to?: string | null
  break_minutes: number
  /** 주말 시간 — 셋 다 null이면 주말도 평일과 같다 */
  weekend_start_time?: string | null
  weekend_end_time?: string | null
  weekend_break_minutes?: number | null
}

/** 다른 팝업에 이미 잡힌 캐셔 근무 한 건 */
export interface OtherPopupWork {
  staff_id: number
  work_date: string
  popup_id: number
}

export interface RosterMonthData {
  shifts: RosterShift[]
  assignments: RosterAssignment[]
  requirements: RosterShiftRequirement[]
}

// 되돌리기용 스냅샷 — 삭제 행 재삽입과 수정 행 원복에 필요한 최소 필드
export interface RosterAssignmentSnapshot {
  work_date: string
  shift_id: number
  staff_id: number
  staff_role: StaffRole
  popup_id: number | null
  start_time: string | null
  end_time: string | null
  break_minutes: number | null
}

export interface RosterUndoPayload {
  deleted: RosterAssignmentSnapshot[]
  updated: { id: number; shift_id?: number; staff_id?: number; start_time?: string | null; end_time?: string | null; break_minutes?: number | null }[]
}

export interface MyShift {
  work_date: string
  shift_name: string
  start_time: string
  end_time: string
  hours: number
  breakMinutes: number
  netHours: number
}

export interface MyRosterData {
  shifts: MyShift[] // 이번 달 1일 ~ 다음 달 말일
}

// 역할 검사 없는 내부 구현 — 반드시 requireAdmin()/requireManagerOrAdmin()으로 감싼 exported 함수를 통해서만 호출할 것.
// 이 함수 자체를 export하면 role 검사 없는 새 서버 액션(공개 POST 엔드포인트)이 생기므로 절대 export 금지.
async function fetchRosterShiftsUnchecked(unit: RosterUnit): Promise<RosterShift[]> {
  const { data, error } = await applyUnitFilter(
    supabaseAdmin.from('roster_shifts').select('*'),
    unit,
  )
    .order('sort_order')
    .order('created_at')
  if (error) throw new Error(error.message)
  return (data ?? []) as RosterShift[]
}

/** 단위의 파트 목록 — 조회는 순수 읽기다. 없으면 빈 배열을 반환하며, 기본 파트 생성은 팝업 생성 시점(createDefaultCashierShifts)에서만 이뤄진다 */
export async function fetchRosterShifts(unit: RosterUnit): Promise<ApiResponse<RosterShift[]>> {
  return wrap(async () => {
    await requireAdmin()
    return fetchRosterShiftsUnchecked(unit)
  })
}

/** 새 팝업 생성 시 1회 호출 — 하루 전체(00:00~24:00) 기본 파트 하나를 그 팝업의 실제 운영 기간(active_from/to)에 맞춰 생성 */
export async function createDefaultCashierShifts(popupId: number, startDate: string, endDate: string): Promise<ApiResponse<RosterShift[]>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('roster_shifts')
      .insert(DEFAULT_SHIFTS.map(s => ({ ...s, staff_role: 'cashier' as const, popup_id: popupId, active_from: startDate, active_to: endDate })))
      .select('*')
    if (error) throw new Error(error.message)
    return (data ?? []) as RosterShift[]
  })
}

/** 전체 파트 목록 (직원 카드의 선호 파트 이름 표시용) */
export async function fetchAllRosterShifts(): Promise<ApiResponse<RosterShift[]>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('roster_shifts')
      .select('*')
      .order('sort_order')
      .order('created_at')
    if (error) throw new Error(error.message)
    return (data ?? []) as RosterShift[]
  })
}

export async function createRosterShift(unit: RosterUnit, input: RosterShiftInput): Promise<ApiResponse<RosterShift>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 새 파트를 만들 수 없습니다. 팝업을 선택하세요.')
    if (!input.name.trim()) throw new Error('파트 이름을 입력하세요.')
    const { count } = await applyUnitFilter(
      supabaseAdmin.from('roster_shifts').select('*', { count: 'exact', head: true }),
      unit,
    )
    const { data, error } = await supabaseAdmin
      .from('roster_shifts')
      .insert([{ ...normalizeWeekend(input), name: input.name.trim(), staff_role: unit.staffRole, popup_id: unit.popupId, sort_order: count ?? 0 }])
      .select('*')
      .single()
    if (error) throw new Error(error.message)
    return data as RosterShift
  })
}

/**
 * 다른 팝업의 캐셔 파트를 이 팝업으로 복사한다 — 이름·시간·휴게·평일/주말 인원만 가져오고
 * 활성 기간은 원본 팝업 날짜 대신 이 팝업 기간(period, 없으면 제한 없음)으로 바꾼다.
 */
export async function importRosterShifts(
  unit: RosterUnit,
  sourceShiftIds: number[],
  period: { from: string; to: string } | null,
): Promise<ApiResponse<RosterShift[]>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit) || unit.popupId == null) throw new Error('팝업을 선택한 뒤 불러오세요.')
    if (unit.staffRole !== 'cashier') throw new Error('캐셔 파트만 불러올 수 있습니다.')
    const ids = [...new Set(sourceShiftIds.filter(n => Number.isInteger(n)))]
    if (ids.length === 0) throw new Error('불러올 파트를 선택하세요.')

    const { data: sources, error: srcErr } = await supabaseAdmin
      .from('roster_shifts')
      .select('*')
      .in('id', ids)
      .eq('staff_role', 'cashier')
      .neq('popup_id', unit.popupId)
      .order('sort_order')
      .order('id')
    if (srcErr) throw new Error(srcErr.message)
    if (!sources?.length) throw new Error('불러올 파트를 찾지 못했습니다.')

    return insertShiftsForUnit(unit, (sources as RosterShift[]).map(s => ({
      name: s.name,
      start_time: s.start_time,
      end_time: s.end_time,
      break_minutes: s.break_minutes,
      weekday_required: s.weekday_required,
      weekend_required: s.weekend_required,
      weekend_start_time: s.weekend_start_time ?? null,
      weekend_end_time: s.weekend_end_time ?? null,
      weekend_break_minutes: s.weekend_break_minutes ?? null,
      active_from: period?.from ?? null,
      active_to: period?.to ?? null,
    })))
  })
}

/** 여러 파트를 한 번에 만든다 — 파트관리의 "파트 제안" 미리보기에서 고른 것들 */
export async function createRosterShifts(unit: RosterUnit, inputs: RosterShiftInput[]): Promise<ApiResponse<RosterShift[]>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 새 파트를 만들 수 없습니다. 팝업을 선택하세요.')
    if (inputs.length === 0) throw new Error('추가할 파트를 선택하세요.')
    if (inputs.some(i => !i.name.trim())) throw new Error('파트 이름을 입력하세요.')
    return insertShiftsForUnit(unit, inputs.map(i => ({ ...normalizeWeekend(i), name: i.name.trim() })))
  })
}

// 이 단위(역할·팝업)의 마지막 순서 뒤에 이어 붙여 한 번에 insert — 권한 확인은 호출하는 쪽에서
async function insertShiftsForUnit(unit: RosterUnit, rows: RosterShiftInput[]): Promise<RosterShift[]> {
  const { data: last } = await applyUnitFilter(
    supabaseAdmin.from('roster_shifts').select('sort_order').order('sort_order', { ascending: false }).limit(1),
    unit,
  )
  const base = ((last as { sort_order: number }[] | null)?.[0]?.sort_order ?? -1) + 1
  const { data, error } = await supabaseAdmin
    .from('roster_shifts')
    .insert(rows.map((r, i) => ({ ...r, staff_role: unit.staffRole, popup_id: unit.popupId, sort_order: base + i })))
    .select('*')
    .order('sort_order')
  if (error) throw new Error(error.message)
  return (data ?? []) as RosterShift[]
}

export async function updateRosterShift(id: number, input: RosterShiftInput): Promise<ApiResponse<RosterShift>> {
  return wrap(async () => {
    await requireAdmin()
    if (!input.name.trim()) throw new Error('파트 이름을 입력하세요.')
    const { data, error } = await supabaseAdmin
      .from('roster_shifts')
      .update({ ...normalizeWeekend(input), name: input.name.trim() })
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw new Error(error.message)
    return data as RosterShift
  })
}

export async function updateRosterShiftOrder(updates: { id: number; sort_order: number }[]): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin()
    await Promise.all(
      updates.map(u => supabaseAdmin.from('roster_shifts').update({ sort_order: u.sort_order }).eq('id', u.id))
    )
  })
}

/** 파트 삭제 — 이 파트의 배정/날짜별 예외도 함께 삭제된다 */
export async function deleteRosterShift(id: number): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin()
    const { error } = await supabaseAdmin.from('roster_shifts').delete().eq('id', id)
    if (error) throw new Error(error.message)
  })
}

/**
 * 그 팝업의 기간 내 휴무일 날짜 집합 — 일괄 배정·지난주 복사가 휴무일을 건너뛰는 데 쓴다.
 * 화면이 휴무일을 미리 걸러주지만(StaffAssignModal), 서버에서도 거른다 — 휴무일 지정과
 * 일괄 배정 사이에 다른 관리자가 휴무를 추가했을 수 있고, 과거 UI가 열려 있던 탭에서도 들어온다.
 * popupId가 null인 주방은 팝업에 귀속되지 않으므로 항상 빈 집합이다.
 */
async function fetchClosedDateSet(popupId: number | null, fromDate: string, toDate: string): Promise<Set<string>> {
  if (popupId == null) return new Set()
  const { data, error } = await supabaseAdmin
    .from('popup_closed_days')
    .select('closed_date')
    .eq('popup_id', popupId)
    .gte('closed_date', fromDate)
    .lte('closed_date', toDate)
  if (error) throw new Error(error.message)
  return new Set((data ?? []).map(r => r.closed_date as string))
}

interface AttendedAssignment {
  status: 'open' | 'closed'
  planned_start_time: string | null
  planned_end_time: string | null
  planned_break_minutes: number | null
}

/**
 * 출근부 기록이 붙은 배정 — 퇴근을 찍은 행에는 실측 시간이 들어 있다(app/actions/attendance.ts).
 * 일괄 편집(이동·교환·해제·초기화·되돌리기)이 이 행을 덮어쓰거나 지우면 실제 일한 시간이 급여에서
 * 조용히 바뀌므로 건너뛴다. 삭제·직원 변경은 DB FK(attendance_records_assignment_fkey)도 막는다.
 */
async function fetchAttendedAssignments(ids: number[]): Promise<Map<number, AttendedAssignment>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabaseAdmin
    .from('attendance_records')
    .select('assignment_id, status, planned_start_time, planned_end_time, planned_break_minutes')
    .in('assignment_id', ids)
    .neq('status', 'voided')
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map(r => [r.assignment_id as number, r as AttendedAssignment]))
}

const ATTENDED_DELETE_MESSAGE = '출근부에 출퇴근 기록이 있는 근무는 삭제할 수 없습니다. 출근부에서 기록을 먼저 취소하세요.'

// 역할 검사 없는 내부 구현 — 위 fetchRosterShiftsUnchecked와 동일한 이유로 export 금지.
async function fetchRosterRangeUnchecked(unit: RosterUnit, fromDate: string, toDate: string): Promise<RosterMonthData> {
  // 배정 조회는 파트 목록과 독립이므로 병렬 실행 — 날짜별 요구 인원 예외만 파트 id에 의존
  const [shifts, assignRes] = await Promise.all([
    fetchRosterShiftsUnchecked(unit),
    applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select(ASSIGNMENT_COLUMNS),
      unit,
    )
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
      .order('work_date'),
  ])
  if (assignRes.error) throw new Error(assignRes.error.message)
  const shiftIds = shifts.map(s => s.id)

  const reqRes = shiftIds.length === 0
    ? { data: [], error: null }
    : await supabaseAdmin
        .from('roster_shift_requirements')
        .select('*')
        .in('shift_id', shiftIds)
        .gte('work_date', fromDate)
        .lte('work_date', toDate)
  if (reqRes.error) throw new Error(reqRes.error.message)
  return {
    shifts,
    assignments: castAssignments(assignRes.data),
    requirements: (reqRes.data ?? []) as RosterShiftRequirement[],
  }
}

/** fromDate/toDate: YYYY-MM-DD (양끝 포함). 파트 목록 + 배정 + 날짜별 예외를 한 번에. 어드민 전용(HR 탭 편집 화면). */
export async function fetchRosterRange(unit: RosterUnit, fromDate: string, toDate: string): Promise<ApiResponse<RosterMonthData>> {
  return wrap(async () => {
    await requireAdmin()
    return fetchRosterRangeUnchecked(unit, fromDate, toDate)
  })
}

/**
 * 구인 현황 — 아직 끝나지 않은 활성 팝업의 캐셔 파트·필요 인원·배정을 오늘부터 끝까지 한 번에 읽는다.
 * 부족 인원 계산은 lib/roster/hiring.ts computeOpenings가 한다.
 */
export async function fetchHiringSource(): Promise<ApiResponse<HiringSource>> {
  return wrap(async () => {
    await requireAdmin()
    const today = kstToday()
    const popupRes = await supabaseAdmin
      .from('popup_events')
      .select('id, name, start_date, end_date, weekend_days, holidays_as_weekend')
      .eq('is_active', true)
      .gte('end_date', today)
      .order('start_date')
    if (popupRes.error) throw new Error(popupRes.error.message)
    const popups = (popupRes.data ?? []) as HiringPopup[]
    if (popups.length === 0) return { popups, shifts: [], assignments: [], requirements: [], closedDays: [] }
    const popupIds = popups.map(p => p.id)

    const [shiftRes, closedRes] = await Promise.all([
      supabaseAdmin.from('roster_shifts').select('*').eq('staff_role', 'cashier').in('popup_id', popupIds),
      supabaseAdmin.from('popup_closed_days').select('popup_id, closed_date, reason').in('popup_id', popupIds).gte('closed_date', today),
    ])
    if (shiftRes.error) throw new Error(shiftRes.error.message)
    if (closedRes.error) throw new Error(closedRes.error.message)
    const shifts = (shiftRes.data ?? []) as RosterShift[]
    const shiftIds = shifts.map(s => s.id)

    // 장기 팝업이 겹치면 1000행을 넘을 수 있다 — 잘리면 다 찬 날이 부족으로 보인다
    const [assignments, requirements] = shiftIds.length === 0 ? [[], []] : await Promise.all([
      selectAllRows<HiringSource['assignments'][number]>((from, to) => supabaseAdmin
        .from('roster_assignments').select('work_date, shift_id')
        .in('shift_id', shiftIds).gte('work_date', today).order('id').range(from, to)),
      selectAllRows<HiringSource['requirements'][number]>((from, to) => supabaseAdmin
        .from('roster_shift_requirements').select('work_date, shift_id, required')
        .in('shift_id', shiftIds).gte('work_date', today).order('id').range(from, to)),
    ])
    return { popups, shifts, assignments, requirements, closedDays: closedRes.data ?? [] }
  })
}

// 근무표에 넣은 캐셔는 그 팝업 직원으로 기록한다 — 다른 팝업 직원도 바로 넣을 수 있고, 따로 '추가'나 '동기화'를 누르지 않아도 된다.
// 근무는 이미 저장됐으므로 기록이 실패해도 배정 자체를 실패로 돌리지 않는다.
async function rememberPopup(unit: RosterUnit, staffId: number, popupId: number | null) {
  if (unit.staffRole !== 'cashier' || popupId == null) return
  try { await joinStaffToPopup([staffId], popupId) }
  catch (e) { console.error('팝업 소속 기록 실패', e) }
}

/** 이 팝업이 아닌 다른 팝업에 이미 잡힌 캐셔 근무 — 같은 날 두 팝업에 넣는 것을 막는 데 쓴다 */
export async function fetchOtherPopupWork(popupId: number, fromDate: string, toDate: string): Promise<ApiResponse<OtherPopupWork[]>> {
  return wrap(async () => {
    await requireAdmin()
    return selectAllRows<OtherPopupWork>((from, to) => supabaseAdmin.from('roster_assignments')
      .select('staff_id, work_date, popup_id').eq('staff_role', 'cashier').not('popup_id', 'is', null).neq('popup_id', popupId)
      .gte('work_date', fromDate).lte('work_date', toDate).order('id').range(from, to))
  })
}

export async function addRosterAssignment(
  unit: RosterUnit,
  workDate: string,
  shiftId: number,
  staffId: number,
): Promise<ApiResponse<RosterAssignment>> {
  return wrap(async () => {
    await requireAdmin()
    // popup_id는 unit이 아니라 실제 파트(shift)에서 가져온다 — 캐셔 달력 "전체" 보기(unit.popupId가 실제
    // 팝업이 아닌 ALL_POPUPS 센티널)에서도 그 파트가 속한 진짜 팝업으로 정확히 저장되게 하기 위함.
    // 일반 모드에서는 shift.popup_id === unit.popupId라 동작이 그대로다.
    const { data: shift, error: shiftError } = await supabaseAdmin
      .from('roster_shifts')
      .select('popup_id, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes')
      .eq('id', shiftId)
      .single()
    if (shiftError || !shift) throw new Error('파트 정보를 찾을 수 없습니다.')
    const isWeekend = await loadWeekendCheck(shift.popup_id)
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .insert([{
        work_date: workDate, shift_id: shiftId, staff_id: staffId,
        staff_role: unit.staffRole, popup_id: shift.popup_id,
        // 파트 시간을 빌려 쓰지 않고 이 근무일의 확정 시간으로 복사해 둔다 — 파트를 나중에 수정·삭제해도
        // 이미 기록된 근로내역이 흔들리지 않는다 (20261006082614 마이그레이션과 같은 기준).
        ...materializeFromShift(shift, isWeekend(workDate)),
      }])
      .select(ASSIGNMENT_COLUMNS)
      .single()
    if (error) {
      if (error.code === '23505') throw new Error('이미 해당 파트에 배정되어 있습니다.')
      throw new Error(error.message)
    }
    await rememberPopup(unit, staffId, shift.popup_id)
    return castAssignment(data)
  })
}

export async function removeRosterAssignment(id: number): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin()
    if ((await fetchAttendedAssignments([id])).size > 0) throw new Error(ATTENDED_DELETE_MESSAGE)
    const { error } = await supabaseAdmin.from('roster_assignments').delete().eq('id', id)
    if (error) {
      if (error.code === '23503') throw new Error(ATTENDED_DELETE_MESSAGE)
      throw new Error(error.message)
    }
  })
}

export async function updateRosterAssignmentTime(
  id: number,
  startTime: string | null,
  endTime: string | null,
): Promise<ApiResponse<RosterAssignment>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .update({ start_time: startTime, end_time: endTime })
      .eq('id', id)
      .select(ASSIGNMENT_COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    return castAssignment(data)
  })
}

// 근무일별 휴게시간 포함/미포함 오버라이드 — null이면 기본(고정 1시간)으로 되돌림
export async function updateRosterAssignmentBreak(
  id: number,
  breakMinutes: number | null,
): Promise<ApiResponse<RosterAssignment>> {
  return wrap(async () => {
    await requireAdmin()
    // 급여에 직결되는 값 — 음수·소수·하루 초과 값이 들어오면 조용히 저장되지 않도록 차단
    if (breakMinutes != null && (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 24 * 60)) {
      throw new Error('휴게시간은 0~1440 사이의 분 단위 정수여야 합니다.')
    }
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .update({ break_minutes: breakMinutes })
      .eq('id', id)
      .select(ASSIGNMENT_COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    return castAssignment(data)
  })
}

/** 파괴적 작업(초기화·일괄 해제·이동·교환) 되돌리기 — 삭제 행 재삽입 + 수정 행 원복 */
export async function undoRosterChange(payload: RosterUndoPayload): Promise<ApiResponse<{ restored: number }>> {
  return wrap(async () => {
    await requireAdmin()
    let restored = 0
    if (payload.deleted.length > 0) {
      const { data, error } = await supabaseAdmin
        .from('roster_assignments')
        .upsert(payload.deleted, { onConflict: 'work_date,shift_id,staff_id', ignoreDuplicates: true })
        .select('id')
      if (error) throw new Error(error.message)
      restored += (data ?? []).length
    }
    // 스냅샷을 뜬 뒤에 퇴근이 찍혔을 수 있다 — 되돌리면 실측 시간이 계획값으로 돌아간다
    const attended = await fetchAttendedAssignments(payload.updated.map(u => u.id))
    const updatable = payload.updated.filter(u => !attended.has(u.id))
    if (updatable.length > 0) {
      const results = await Promise.all(
        updatable.map(({ id, ...fields }) =>
          supabaseAdmin.from('roster_assignments').update(fields).eq('id', id),
        ),
      )
      const failed = results.find(r => r.error)
      if (failed?.error) throw new Error(failed.error.message)
      restored += updatable.length
    }
    return { restored }
  })
}

/** 특정 근무자의 기간 내 배정을 다른 파트로 일괄 이동 — 대상 파트에 이미 배정된 날은 원본만 제거(merge) */
export async function moveStaffAssignments(
  unit: RosterUnit,
  staffId: number,
  fromShiftId: number,
  toShiftId: number,
  fromDate: string,
  toDate: string,
): Promise<ApiResponse<{ moved: number; merged: number; undo: RosterUndoPayload }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 일괄 편집을 사용할 수 없습니다. 팝업을 선택하세요.')
    if (fromShiftId === toShiftId) throw new Error('같은 파트로는 이동할 수 없습니다.')
    const { data: toShift, error: toShiftError } = await supabaseAdmin
      .from('roster_shifts')
      .select('popup_id, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes')
      .eq('id', toShiftId)
      .single()
    if (toShiftError || !toShift) throw new Error('대상 파트 정보를 찾을 수 없습니다.')
    // 원본 배정과 대상 파트의 기존 배정을 함께 조회 — 같은 날 대상 파트에 이미 있으면 unique 충돌
    const { data, error } = await applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select('id, work_date, shift_id, start_time, end_time, break_minutes'),
      unit,
    )
      .eq('staff_id', staffId)
      .in('shift_id', [fromShiftId, toShiftId])
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
    if (error) throw new Error(error.message)
    const allRows = (data ?? []) as { id: number; work_date: string; shift_id: number; start_time: string | null; end_time: string | null; break_minutes: number | null }[]
    // 출근부 기록이 붙은 원본은 옮기지 않는다 — 대상 파트 시간으로 덮어쓰면 실측 시간이 사라진다
    const attended = await fetchAttendedAssignments(allRows.filter(r => r.shift_id === fromShiftId).map(r => r.id))
    const rows = allRows.filter(r => !attended.has(r.id))
    const targetDates = new Set(allRows.filter(r => r.shift_id === toShiftId).map(r => r.work_date))
    const source = rows.filter(r => r.shift_id === fromShiftId)
    const toMove = source.filter(r => !targetDates.has(r.work_date))
    const toMerge = source.filter(r => targetDates.has(r.work_date))

    if (toMove.length > 0) {
      // 기존 시간은 이전 파트 기준이므로 대상 파트의 시간·휴게로 바꿔 쓴다.
      // NULL로 비우면 다시 파트 조인에 의존하게 되므로 확정값을 그대로 기록한다.
      // 주말 시간이 있는 파트면 근무일이 주말인지에 따라 확정 시간이 달라 두 묶음으로 나눠 쓴다
      const isWeekend = await loadWeekendCheck(toShift.popup_id)
      const groups = [true, false].map(we => ({ we, ids: toMove.filter(r => isWeekend(r.work_date) === we).map(r => r.id) }))
      for (const g of groups) {
        if (g.ids.length === 0) continue
        const { error: moveError } = await supabaseAdmin
          .from('roster_assignments')
          .update({ shift_id: toShiftId, ...materializeFromShift(toShift, g.we) })
          .in('id', g.ids)
        if (moveError) throw new Error(moveError.message)
      }
    }
    if (toMerge.length > 0) {
      const { error: mergeError } = await supabaseAdmin
        .from('roster_assignments')
        .delete()
        .in('id', toMerge.map(r => r.id))
      if (mergeError) throw new Error(mergeError.message)
    }
    const undo: RosterUndoPayload = {
      deleted: toMerge.map(r => ({
        work_date: r.work_date, shift_id: fromShiftId, staff_id: staffId,
        staff_role: unit.staffRole, popup_id: unit.popupId,
        start_time: r.start_time, end_time: r.end_time, break_minutes: r.break_minutes,
      })),
      updated: toMove.map(r => ({ id: r.id, shift_id: fromShiftId, start_time: r.start_time, end_time: r.end_time, break_minutes: r.break_minutes })),
    }
    return { moved: toMove.length, merged: toMerge.length, undo }
  })
}

/**
 * 일괄 해제·초기화 공통 — 출근부 기록이 붙은 배정은 남기고 나머지만 지운다.
 * keptIds는 화면이 남은 행을 지우지 않고 "N건은 출퇴근 기록이 있어 남겼다"고 알리는 데 쓴다.
 */
async function deleteUnattended(
  rows: (RosterAssignmentSnapshot & { id: number })[],
): Promise<{ removed: number; keptIds: number[]; undo: RosterUndoPayload }> {
  const attended = await fetchAttendedAssignments(rows.map(r => r.id))
  const targets = rows.filter(r => !attended.has(r.id))
  if (targets.length > 0) {
    const { error } = await supabaseAdmin.from('roster_assignments').delete().in('id', targets.map(r => r.id))
    if (error) throw new Error(error.code === '23503' ? ATTENDED_DELETE_MESSAGE : error.message)
  }
  const deleted: RosterAssignmentSnapshot[] = targets.map(({ id: _id, ...snapshot }) => snapshot)
  return { removed: targets.length, keptIds: rows.filter(r => attended.has(r.id)).map(r => r.id), undo: { deleted, updated: [] } }
}

/** 특정 근무자의 기간 내 배정 일괄 해제 — shiftId를 주면 해당 파트만 */
export async function clearStaffAssignments(
  unit: RosterUnit,
  staffId: number,
  fromDate: string,
  toDate: string,
  shiftId: number | null,
): Promise<ApiResponse<{ removed: number; keptIds: number[]; undo: RosterUndoPayload }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 일괄 편집을 사용할 수 없습니다. 팝업을 선택하세요.')
    let q = applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select(`id, ${SNAPSHOT_COLUMNS}`),
      unit,
    )
      .eq('staff_id', staffId)
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
    if (shiftId !== null) q = q.eq('shift_id', shiftId)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    return deleteUnattended((data ?? []) as unknown as (RosterAssignmentSnapshot & { id: number })[])
  })
}

/** 두 근무자의 기간 내 배정을 서로 교환 — 같은 날 같은 파트에 둘 다 배정된 슬롯은 교환해도 동일하므로 제외 */
export async function swapStaffAssignments(
  unit: RosterUnit,
  staffAId: number,
  staffBId: number,
  fromDate: string,
  toDate: string,
): Promise<ApiResponse<{ swapped: number; undo: RosterUndoPayload }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 일괄 편집을 사용할 수 없습니다. 팝업을 선택하세요.')
    if (staffAId === staffBId) throw new Error('서로 다른 근무자를 선택하세요.')
    const { data, error } = await applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select('id, work_date, shift_id, staff_id'),
      unit,
    )
      .in('staff_id', [staffAId, staffBId])
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { id: number; work_date: string; shift_id: number; staff_id: number }[]
    // 출근부 기록이 붙은 근무는 교환하지 않는다 — 실측 급여가 다른 사람에게 넘어간다(DB FK도 막는다).
    // 슬롯 충돌 판정(aKeys/bKeys)에는 그대로 남겨 둔다: 그 자리는 여전히 차 있다
    const attended = await fetchAttendedAssignments(rows.map(r => r.id))
    const slotKey = (r: { work_date: string; shift_id: number }) => `${r.work_date}|${r.shift_id}`
    const aKeys = new Set(rows.filter(r => r.staff_id === staffAId).map(slotKey))
    const bKeys = new Set(rows.filter(r => r.staff_id === staffBId).map(slotKey))
    const aRows = rows.filter(r => r.staff_id === staffAId && !bKeys.has(slotKey(r)) && !attended.has(r.id))
    const bRows = rows.filter(r => r.staff_id === staffBId && !aKeys.has(slotKey(r)) && !attended.has(r.id))
    if (aRows.length + bRows.length === 0) return { swapped: 0, undo: { deleted: [], updated: [] } }

    if (aRows.length > 0) {
      const { error: aError } = await supabaseAdmin
        .from('roster_assignments')
        .update({ staff_id: staffBId })
        .in('id', aRows.map(r => r.id))
      if (aError) throw new Error(aError.message)
    }
    if (bRows.length > 0) {
      const { error: bError } = await supabaseAdmin
        .from('roster_assignments')
        .update({ staff_id: staffAId })
        .in('id', bRows.map(r => r.id))
      if (bError) throw new Error(bError.message)
    }
    const undo: RosterUndoPayload = {
      deleted: [],
      updated: [
        ...aRows.map(r => ({ id: r.id, staff_id: staffAId })),
        ...bRows.map(r => ({ id: r.id, staff_id: staffBId })),
      ],
    }
    return { swapped: aRows.length + bRows.length, undo }
  })
}

export async function setShiftRequirement(
  workDate: string,
  shiftId: number,
  required: number,
): Promise<ApiResponse<RosterShiftRequirement>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('roster_shift_requirements')
      .upsert([{ work_date: workDate, shift_id: shiftId, required }], { onConflict: 'work_date,shift_id' })
      .select('*')
      .single()
    if (error) throw new Error(error.message)
    return data as RosterShiftRequirement
  })
}

/** 날짜별 예외를 제거하고 파트 기본값으로 되돌린다 */
export async function clearShiftRequirement(workDate: string, shiftId: number): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin()
    const { error } = await supabaseAdmin
      .from('roster_shift_requirements')
      .delete()
      .eq('work_date', workDate)
      .eq('shift_id', shiftId)
    if (error) throw new Error(error.message)
  })
}

export async function bulkAddRosterAssignments(
  unit: RosterUnit,
  shiftId: number,
  staffId: number,
  dates: string[],
): Promise<ApiResponse<{ added: number; skipped: number; closedSkipped: number }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 일괄 배정을 사용할 수 없습니다. 팝업을 선택하세요.')
    if (dates.length === 0) return { added: 0, skipped: 0, closedSkipped: 0 }

    // 휴무일은 배정하지 않는다 — 기간을 요일로 펼쳐 한 번에 채우는 게 이 액션의 용도라
    // 정기휴점일까지 같이 채워지고, 그걸 매번 손으로 지우던 것이 휴무일 기능의 출발점이다
    const sorted = [...dates].sort()
    const closed = await fetchClosedDateSet(unit.popupId, sorted[0], sorted[sorted.length - 1])
    const openDates = dates.filter(d => !closed.has(d))
    const closedSkipped = dates.length - openDates.length
    if (openDates.length === 0) return { added: 0, skipped: 0, closedSkipped }

    const { data: shift, error: shiftError } = await supabaseAdmin
      .from('roster_shifts')
      .select('popup_id, start_time, end_time, break_minutes, weekend_start_time, weekend_end_time, weekend_break_minutes')
      .eq('id', shiftId)
      .single()
    if (shiftError || !shift) throw new Error('파트 정보를 찾을 수 없습니다.')
    const isWeekend = await loadWeekendCheck(shift.popup_id)
    const inserts = openDates.map(date => ({
      work_date: date,
      shift_id: shiftId,
      staff_id: staffId,
      staff_role: unit.staffRole,
      popup_id: unit.popupId,
      ...materializeFromShift(shift, isWeekend(date)),
    }))
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .upsert(inserts, { onConflict: 'work_date,shift_id,staff_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw new Error(error.message)
    const added = (data ?? []).length
    await rememberPopup(unit, staffId, shift.popup_id)
    return { added, skipped: openDates.length - added, closedSkipped }
  })
}

/** 주방 고정 요일로 근무표 채우기 — 요일을 정해 둔 확정 직원을 기간 안의 오늘 이후 날짜에 넣는다(그날 근무가 있으면 건너뜀) */
export async function fillKitchenFixedDays(fromDate: string, toDate: string): Promise<ApiResponse<{ added: number }>> {
  return wrap(async () => {
    await requireAdmin()
    if (![fromDate, toDate].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) throw new Error('날짜 형식이 올바르지 않습니다.')
    if (addDays(fromDate, 100) < toDate) throw new Error('한 번에 100일까지만 채울 수 있습니다.')
    const unit: RosterUnit = { staffRole: 'kitchen', popupId: null }
    const [staffRes, shifts, existingRes] = await Promise.all([
      supabaseAdmin.from('staff_profiles').select('id, name, status, preferred_days, preferred_shift_ids, available_ranges').eq('staff_role', 'kitchen'),
      fetchRosterShiftsUnchecked(unit),
      supabaseAdmin.from('roster_assignments').select('staff_id, work_date').eq('staff_role', 'kitchen').gte('work_date', fromDate).lte('work_date', toDate),
    ])
    if (staffRes.error) throw new Error(staffRes.error.message)
    if (existingRes.error) throw new Error(existingRes.error.message)
    const plan = planFixedDays((staffRes.data ?? []) as FixedDayStaff[], shifts, existingRes.data ?? [], { from: fromDate, to: toDate }, kstToday())
    if (plan.length === 0) return { added: 0 }
    const shiftById = new Map(shifts.map(s => [s.id, s]))
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .upsert(plan.map(p => ({
        ...p, staff_role: 'kitchen' as const, popup_id: null,
        ...materializeFromShift(shiftById.get(p.shift_id)!, isWeekendDay(p.work_date)),
      })), { onConflict: 'work_date,shift_id,staff_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw new Error(error.message)
    return { added: (data ?? []).length }
  })
}

/** 직전 주(일~토) 배정을 대상 주의 같은 요일로 복사 — 이미 있는 배정·지난 날짜·휴무일은 건너뜀 */
export async function copyPreviousWeek(
  unit: RosterUnit,
  weekStart: string, // 대상 주의 일요일 (YYYY-MM-DD)
): Promise<ApiResponse<{ added: number; skipped: number; closedSkipped: number }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 지난주 복사를 사용할 수 없습니다. 팝업을 선택하세요.')
    const { data, error } = await applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select('id, work_date, shift_id, staff_id, start_time, end_time, break_minutes'),
      unit,
    )
      .gte('work_date', addDays(weekStart, -7))
      .lte('work_date', addDays(weekStart, -1))
    if (error) throw new Error(error.message)
    // 퇴근을 찍은 날은 배정 행에 실측(예: 10:00~20:37)이 들어 있다 — 다음 주 계획은 덮어쓰기 전 계획값으로 복사한다
    const attended = await fetchAttendedAssignments((data ?? []).map(a => a.id))

    const today = kstToday()
    // 복사 대상 주의 휴무일 — 지난주에 일했어도 이번 주 그 요일이 휴점이면 복사하지 않는다
    const closed = await fetchClosedDateSet(unit.popupId, weekStart, addDays(weekStart, 6))
    const candidates = (data ?? [])
      .map(a => ({ ...a, planned: attended.get(a.id) }))
      .map(({ planned, ...a }) => planned?.status === 'closed'
        ? { ...a, start_time: planned.planned_start_time, end_time: planned.planned_end_time, break_minutes: planned.planned_break_minutes }
        : a)
      .map(a => ({
        work_date: addDays(a.work_date, 7),
        shift_id: a.shift_id,
        staff_id: a.staff_id,
        staff_role: unit.staffRole,
        popup_id: unit.popupId,
        start_time: a.start_time,
        end_time: a.end_time,
        // 휴게 오버라이드도 함께 복사한다 — 빠뜨리면 복사된 주만 기본 휴게로 계산돼 급여가 어긋났다
        break_minutes: a.break_minutes,
      }))
      .filter(r => r.work_date >= today)
    const closedSkipped = candidates.filter(r => closed.has(r.work_date)).length
    const open = candidates.filter(r => !closed.has(r.work_date))
    if (open.length === 0) return { added: 0, skipped: 0, closedSkipped }

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('roster_assignments')
      .upsert(open, { onConflict: 'work_date,shift_id,staff_id', ignoreDuplicates: true })
      .select('id')
    if (insertError) throw new Error(insertError.message)
    const added = (inserted ?? []).length
    return { added, skipped: open.length - added, closedSkipped }
  })
}

export async function clearRosterRange(
  unit: RosterUnit,
  fromDate: string,
  toDate: string,
): Promise<ApiResponse<{ removed: number; keptIds: number[]; undo: RosterUndoPayload }>> {
  return wrap(async () => {
    await requireAdmin()
    if (isAllPopups(unit)) throw new Error('전체 보기에서는 초기화를 사용할 수 없습니다. 팝업을 선택하세요.')
    const { data, error } = await applyUnitFilter(
      supabaseAdmin.from('roster_assignments').select(`id, ${SNAPSHOT_COLUMNS}`),
      unit,
    )
      .gte('work_date', fromDate)
      .lte('work_date', toDate)
    if (error) throw new Error(error.message)
    return deleteUnattended((data ?? []) as unknown as (RosterAssignmentSnapshot & { id: number })[])
  })
}

// ── 휴무일에 남아 있는 배정 ───────────────────────────────────────────────────
// 휴무일 지정은 급여를 바꾸지 않는다 — 이미 찍힌 배정 행을 자동으로 지우면 그 사람의
// 유급 시간이 조용히 줄어든다. 그래서 "몇 건 남아 있는지"를 먼저 보여주고(아래 조회),
// 삭제는 관리자가 건수를 확인한 뒤 따로 실행한다(아래 삭제, 되돌리기 스냅샷 포함).

/** 날짜별 그 팝업의 배정 건수 — 휴무일 목록에 "배정 N건 남아 있음"을 표시하는 데 쓴다 */
export async function fetchPopupAssignmentCounts(
  popupId: number,
  dates: string[],
): Promise<ApiResponse<Record<string, number>>> {
  return wrap(async () => {
    await requireAdmin()
    if (dates.length === 0) return {}
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .select('work_date')
      .eq('popup_id', popupId)
      .in('work_date', dates)
    if (error) throw new Error(error.message)
    const counts: Record<string, number> = {}
    for (const row of data ?? []) {
      const d = row.work_date as string
      counts[d] = (counts[d] ?? 0) + 1
    }
    return counts
  })
}

/** 그 팝업의 특정 날짜 배정을 모두 삭제 — 휴무일로 지정한 날 정리용. 되돌리기 가능 */
export async function clearPopupAssignmentsOnDates(
  popupId: number,
  dates: string[],
): Promise<ApiResponse<{ removed: number; undo: RosterUndoPayload }>> {
  return wrap(async () => {
    await requireAdmin()
    if (dates.length === 0) return { removed: 0, undo: { deleted: [], updated: [] } }
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .delete()
      .eq('popup_id', popupId)
      .in('work_date', dates)
      .select(SNAPSHOT_COLUMNS)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as unknown as RosterAssignmentSnapshot[]
    return { removed: rows.length, undo: { deleted: rows, updated: [] } }
  })
}


// 이번 달 1일 ~ 다음 달 말일 근무 배정을 조회 — 본인/관리자 조회 양쪽에서 공유
// 시급·급여는 여기서 절대 내려보내지 않는다: 이 데이터는 근무자 본인 브라우저까지 가므로 급여 정보는 관리자 화면(payroll)에서만 조회
async function fetchRosterDataForStaff(staffId: number): Promise<MyRosterData> {
  // KST 기준 이번 달 1일 ~ 다음 달 말일
  const { y, m } = kstYearMonth()
  const from = ymdToDateStr(y, m, 1)
  const to = monthEndDateStr(y, m + 1)

  const { data: assignData, error: assignError } = await supabaseAdmin
    .from('roster_assignments')
    .select('work_date, start_time, end_time, break_minutes, roster_shifts!roster_assignments_shift_id_fkey (name, start_time, end_time, break_minutes)')
    .eq('staff_id', staffId)
    .gte('work_date', from)
    .lte('work_date', to)
    .order('work_date')
  if (assignError) throw new Error(assignError.message)

  const shifts: MyShift[] = (assignData ?? []).map(a => {
    const shift = a.roster_shifts as unknown as { name: string; start_time: string; end_time: string; break_minutes: number } | null
    const start = a.start_time ?? shift?.start_time ?? '00:00'
    const end = a.end_time ?? shift?.end_time ?? '00:00'
    return {
      work_date: a.work_date,
      shift_name: shift?.name ?? '근무',
      start_time: start,
      end_time: end,
      hours: minutesToHours(shiftRawMinutes(start, end)),
      breakMinutes: resolveBreakMinutes(a.break_minutes, shift?.break_minutes),
      netHours: minutesToHours(paidMinutes(start, end, a.break_minutes, shift?.break_minutes)),
    }
  })

  return { shifts }
}

/**
 * 로그인한 근무자 본인의 확정 근무 일정.
 * staff_profiles.user_profile_id로 연결된 프로필이 없으면 data: null (섹션 숨김용).
 */
/**
 * 한 계정에 연결된 staff_profiles를 모두 합쳐 근무표를 만든다.
 * 한 사람이 주방 프로필과 캐셔(팝업) 프로필을 동시에 갖는 경우가 실제로 있고,
 * 그때 하나만 골라 보여주면 나머지 근무가 통째로 사라진다.
 */
async function fetchRosterDataForUserProfileId(userProfileId: string): Promise<MyRosterData> {
  const { data: staffRows, error: staffError } = await supabaseAdmin
    .from('staff_profiles')
    .select('id')
    .eq('user_profile_id', userProfileId)
  if (staffError) throw new Error(staffError.message)

  const staffIds = (staffRows ?? []).map(s => s.id)
  if (staffIds.length === 0) return { shifts: [] }

  const perStaff = await Promise.all(staffIds.map(id => fetchRosterDataForStaff(id)))
  const shifts = perStaff.flatMap(r => r.shifts).sort((a, b) => a.work_date.localeCompare(b.work_date))
  return { shifts }
}

export async function getMyRoster(): Promise<ApiResponse<MyRosterData | null>> {
  return wrap(async () => {
    const user = await requireAuth()
    // 예전에는 maybeSingle()로 프로필이 하나라고 가정했는데, 두 개인 계정에서는 PostgREST가
    // PGRST116("The result contains 2 rows")로 406을 돌려줘 본인만 "근무 정보 없음"으로 보였다.
    // 관리자 조회(getRosterAsAdmin)는 처음부터 전부 합치고 있어서 관리자 화면에서는 정상으로 보였다.
    return fetchRosterDataForUserProfileId(user.id)
  })
}

/** 다음 근무 카드 — 본인 근무만(관리자·매니저는 다른 직원도). 같이 일하는 사람은 이름만 내려보낸다 */
export async function fetchNextShift(staffId: number): Promise<ApiResponse<NextShift | null>> {
  return wrap(async () => {
    const user = await requireAuth()
    if (user.role !== 'admin' && user.role !== 'manager') {
      const { data: own } = await supabaseAdmin
        .from('staff_profiles').select('id').eq('id', staffId).eq('user_profile_id', user.id).maybeSingle()
      if (!own) throw new AuthError('권한이 없습니다.')
    }

    const today = kstToday()
    const now = kstNow()
    const { data, error } = await supabaseAdmin
      .from('roster_assignments')
      .select('work_date, start_time, end_time, staff_role, popup_id, roster_shifts!roster_assignments_shift_id_fkey (name, start_time, end_time), popup_events (name, start_date, end_date)')
      .eq('staff_id', staffId)
      .gte('work_date', today)
      .order('work_date')
      .limit(10)
    if (error) throw new Error(error.message)

    const rows = (data ?? []).map(a => {
      const shift = a.roster_shifts as unknown as { name: string; start_time: string; end_time: string } | null
      const popup = a.popup_events as unknown as { name: string; start_date: string; end_date: string } | null
      return {
        ...a, popup, shiftName: shift?.name ?? '근무',
        start_time: a.start_time ?? shift?.start_time ?? '00:00',
        end_time: a.end_time ?? shift?.end_time ?? '00:00',
      }
      // 팝업 기간 밖에 남은 배정은 급여 상세(fetchStaffMonthlyDetail)와 같이 뺀다
    }).filter(a => !a.popup || (a.work_date >= a.popup.start_date && a.work_date <= a.popup.end_date))
    const next = pickNextShift(rows, today, now.getUTCHours() * 60 + now.getUTCMinutes())
    if (!next) return null

    let mates = supabaseAdmin
      .from('roster_assignments')
      .select('staff_profiles (name)')
      .eq('work_date', next.work_date).eq('staff_role', next.staff_role).neq('staff_id', staffId)
      .order('start_time')
    mates = next.popup_id == null ? mates.is('popup_id', null) : mates.eq('popup_id', next.popup_id)
    const { data: mateRows, error: mateError } = await mates
    if (mateError) throw new Error(mateError.message)
    const names = (mateRows ?? []).map(m => (m.staff_profiles as unknown as { name: string } | null)?.name).filter((n): n is string => !!n)

    return {
      date: next.work_date, startTime: next.start_time, endTime: next.end_time,
      place: next.popup?.name ?? (next.staff_role === 'kitchen' ? '주방' : '팝업'),
      shiftName: next.shiftName, coworkers: [...new Set(names)],
    }
  })
}

export interface MyCumulativeHours {
  totalHours: number
  totalDays: number
  /** MY "내 기록" — 함께한 팝업·연속 근무·월별 시간 (lib/myRecords.ts) */
  records: MyRecords
}

async function fetchCumulativeWorkedHoursForUserProfileId(userProfileId: string): Promise<MyCumulativeHours> {
  const { data: staffRows, error: staffError } = await supabaseAdmin
    .from('staff_profiles')
    .select('id')
    .eq('user_profile_id', userProfileId)
  if (staffError) throw new Error(staffError.message)

  const staffIds = (staffRows ?? []).map(s => s.id)
  if (staffIds.length === 0) return { totalHours: 0, totalDays: 0, records: buildMyRecords([], kstToday()) }

  // 아직 근무하지 않은 미래 배정까지 누적시간에 잡히면 티어가 미리 올라가버린다 — 오늘까지만 합산
  const { data: assignData, error: assignError } = await supabaseAdmin
    .from('roster_assignments')
    .select('work_date, start_time, end_time, break_minutes, popup_id, roster_shifts!roster_assignments_shift_id_fkey (start_time, end_time, break_minutes), popup_events (name)')
    .in('staff_id', staffIds)
    .lte('work_date', kstToday())
  if (assignError) throw new Error(assignError.message)

  let totalMinutes = 0
  const days = new Set<string>()
  const workDays: WorkDay[] = []
  for (const a of assignData ?? []) {
    const shift = a.roster_shifts as unknown as { start_time: string; end_time: string; break_minutes: number } | null
    const popup = a.popup_events as unknown as { name: string } | { name: string }[] | null
    const start = a.start_time ?? shift?.start_time ?? '00:00'
    const end = a.end_time ?? shift?.end_time ?? '00:00'
    const min = paidMinutes(start, end, a.break_minutes, shift?.break_minutes)
    totalMinutes += min
    days.add(a.work_date)
    workDays.push({ date: a.work_date, paidMinutes: min, popupId: a.popup_id, popupName: (Array.isArray(popup) ? popup[0]?.name : popup?.name) ?? null })
  }

  return { totalHours: minutesToHours(totalMinutes), totalDays: days.size, records: buildMyRecords(workDays, kstToday()) }
}

/**
 * 로그인한 근무자의 전체 기간 누적 유급 근무시간 — MY 페이지 근무시간 티어용.
 * 한 사람이 여러 팝업에서 일하면 staff_profiles row가 팝업별로 나뉘므로,
 * user_profile_id에 연결된 모든 row를 합산해야 근무시간이 누락되지 않는다.
 */
export async function getMyCumulativeWorkedHours(): Promise<ApiResponse<MyCumulativeHours>> {
  return wrap(async () => {
    const user = await requireAuth()
    return fetchCumulativeWorkedHoursForUserProfileId(user.id)
  })
}

/** 관리자가 MY 페이지에서 다른 근무자의 누적 근무시간을 조회 */
export async function getCumulativeWorkedHoursAsAdmin(userId: string): Promise<ApiResponse<MyCumulativeHours>> {
  return wrap(async () => {
    await requireAdmin()
    return fetchCumulativeWorkedHoursForUserProfileId(userId)
  })
}

export interface WorkerTierRankingRow {
  name: string
  hours: number
  /** 본인이 올린 프로필 사진(signed URL) — 없으면 null */
  avatarUrl: string | null
}

export interface WorkerTierRankingByRole {
  /** 부문 구분 없이 합산 — 주방·캐셔 둘 다 뛴 사람은 한 줄 */
  all: WorkerTierRankingRow[]
  kitchen: WorkerTierRankingRow[]
  cashier: WorkerTierRankingRow[]
}

/**
 * MY 페이지 근무 티어 랭킹 — 퇴사자 포함 전체 근무자의 누적 유급 근무시간 순위, 주방/캐셔 부문 분리
 * (status 무관 — 후보/불합격은 근무 기록이 없어 어차피 0시간으로 걸러짐).
 * 한 사람이 여러 팝업(staff_profiles row)에서 같은 부문으로 뛰면 user_profile_id 기준으로 합산한다.
 * 부문을 바꿔 뛴 사람(주방+캐셔 row가 다 있는 경우)은 두 랭킹 모두에 각자 시간으로 등장한다.
 */
export async function getWorkerTierRanking(): Promise<ApiResponse<WorkerTierRankingByRole>> {
  return wrap(async () => {
    await requireAuth()

    const { data: staffRows, error: staffError } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, name, user_profile_id, staff_role')
    if (staffError) throw new Error(staffError.message)
    if (!staffRows || staffRows.length === 0) return { all: [], kitchen: [], cashier: [] }

    const staffIds = staffRows.map(s => s.id)
    // 아직 근무하지 않은 미래 배정까지 잡히면 티어가 미리 올라가버린다 — 오늘까지만 합산
    const { data: assignData, error: assignError } = await supabaseAdmin
      .from('roster_assignments')
      .select('staff_id, work_date, start_time, end_time, break_minutes, roster_shifts!roster_assignments_shift_id_fkey (start_time, end_time, break_minutes)')
      .in('staff_id', staffIds)
      .lte('work_date', kstToday())
    if (assignError) throw new Error(assignError.message)

    const minutesByStaffId = new Map<number, number>()
    for (const a of assignData ?? []) {
      const shift = a.roster_shifts as unknown as { start_time: string; end_time: string; break_minutes: number } | null
      const start = a.start_time ?? shift?.start_time ?? '00:00'
      const end = a.end_time ?? shift?.end_time ?? '00:00'
      minutesByStaffId.set(a.staff_id, (minutesByStaffId.get(a.staff_id) ?? 0) + paidMinutes(start, end, a.break_minutes, shift?.break_minutes))
    }

    const ranked = { all: buildTierRanking(staffRows, minutesByStaffId, 'all'), kitchen: buildTierRanking(staffRows, minutesByStaffId, 'kitchen'), cashier: buildTierRanking(staffRows, minutesByStaffId, 'cashier') }

    // 프로필 사진 — 순위에 든 계정만 한 번에 조회·서명
    const userIds = Array.from(new Set(ranked.all.map(r => r.userId).filter((id): id is string => !!id)))
    const pathByUser = new Map<string, string>()
    if (userIds.length > 0) {
      const { data: avatarRows } = await supabaseAdmin.from('user_profiles').select('id, avatar_path').in('id', userIds).not('avatar_path', 'is', null)
      for (const r of avatarRows ?? []) if (r.avatar_path) pathByUser.set(r.id, r.avatar_path)
    }
    const urlByPath = await signAvatarPaths(Array.from(pathByUser.values()))
    const withAvatar = (rows: typeof ranked.all): WorkerTierRankingRow[] => rows.map(r => {
      const path = r.userId ? pathByUser.get(r.userId) : undefined
      return { name: r.name, hours: r.hours, avatarUrl: (path && urlByPath.get(path)) || null }
    })
    return { all: withAvatar(ranked.all), kitchen: withAvatar(ranked.kitchen), cashier: withAvatar(ranked.cashier) }
  })
}

/**
 * 관리자가 MY 페이지에서 다른 근무자의 다가오는 근무 일정을 조회 — user_profile_id에 연결된
 * 모든 staff_profiles row(다중 팝업 근무자 포함)의 근무를 날짜순으로 합쳐 반환한다.
 */
export async function getRosterAsAdmin(userId: string): Promise<ApiResponse<MyRosterData>> {
  return wrap(async () => {
    await requireAdmin()
    // 본인 조회(getMyRoster)와 같은 함수를 쓴다 — 갈라지면 또 한쪽만 틀어진다
    return fetchRosterDataForUserProfileId(userId)
  })
}

// 관리자/매니저가 '스케줄' 탭에서 다른 직원의 근무표를 유저와 동일한 화면으로 조회 — 일정표(요약 테이블)와 별개로 개인 캘린더 뷰를 그대로 재사용
export async function getStaffRosterAsManager(staffId: number): Promise<ApiResponse<MyRosterData | null>> {
  return wrap(async () => {
    await requireManagerOrAdmin()

    const { data: staff, error: staffError } = await supabaseAdmin
      .from('staff_profiles')
      .select('id')
      .eq('id', staffId)
      .maybeSingle()
    if (staffError) throw new Error(staffError.message)
    if (!staff) return null

    return fetchRosterDataForStaff(staff.id)
  })
}

/**
 * 팝업의 주말 설정을 읽어 "그 날이 주말인가" 판정 함수를 돌려준다 — 파트 주말 시간을 배정에 확정할 때.
 * 팝업이 없으면(주방) 기본(토·일 + 공휴일).
 */
async function loadWeekendCheck(popupId: number | null): Promise<(date: string) => boolean> {
  let cfg: WeekendConfig | null = null
  if (popupId != null) {
    const { data } = await supabaseAdmin.from('popup_events').select('weekend_days, holidays_as_weekend').eq('id', popupId).maybeSingle()
    cfg = (data as WeekendConfig | null) ?? null
  }
  return (date: string) => isWeekendDay(date, cfg)
}

// 주말 시간은 시작·종료가 둘 다 있어야 의미가 있다 — 하나라도 비면 셋 다 비워 "주말도 평일과 같음"으로 저장
function normalizeWeekend(input: RosterShiftInput): RosterShiftInput {
  const on = Boolean(input.weekend_start_time && input.weekend_end_time)
  return {
    ...input,
    weekend_start_time: on ? input.weekend_start_time : null,
    weekend_end_time: on ? input.weekend_end_time : null,
    weekend_break_minutes: on ? (input.weekend_break_minutes ?? null) : null,
  }
}
