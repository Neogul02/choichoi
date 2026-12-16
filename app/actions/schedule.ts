'use server';

import { z } from 'zod';
import { wrap, requireAdmin, requireAuth } from './_base';
import { supabaseAdmin } from '@/lib/supabase-admin-client';
import { classifyStaffByPopupSchedule } from './staffPopups';
import { createDefaultCashierShifts } from './roster';
import { shiftFollowsPopupPeriod } from '@/lib/popupPeriod';
import type { ApiResponse, FetchEventsResponse } from '@/types/api';
import type { PopupClosedDay, PopupEvent } from '@/types/database';

const PopupEventSchema = z.object({
  name: z.string().min(1, '행사명을 입력해주세요').max(50),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '시작일 형식이 올바르지 않습니다'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '종료일 형식이 올바르지 않습니다'),
});

// ── Popup Events ──────────────────────────────────────────────────────────────

async function getPopupEvents(activeOnly = false): Promise<PopupEvent[]> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .select('*')
    .order('start_date', { ascending: false })
    .limit(50)
  if (error) throw error
  const events = (data ?? []) as PopupEvent[]
  // is_active 컬럼이 아직 없는 DB에서도 동작하도록 JS 측에서 필터 (undefined → 활성 취급)
  return activeOnly ? events.filter(e => e.is_active !== false) : events
}

async function createPopupEvent(name: string, startDate: string, endDate: string): Promise<PopupEvent> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .insert([{ name, start_date: startDate, end_date: endDate }])
    .select()
    .single()
  if (error) throw error
  return data as PopupEvent
}

const FeePercentSchema = z.number().min(0).max(100).nullable();

async function updatePopupFee(id: number, feePercent: number | null): Promise<PopupEvent> {
  const { data, error } = await supabaseAdmin.from('popup_events').update({ fee_percent: feePercent }).eq('id', id).select().single()
  if (error) throw error
  return data as PopupEvent
}

async function deletePopupEvent(id: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from('popup_events')
    .delete()
    .eq('id', id)
  if (error) throw error
}

async function getPopupEvent(id: number): Promise<PopupEvent> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .select('*')
    .eq('id', id)
    .single()
  if (error) throw error
  return data as PopupEvent
}

async function updatePopupEvent(id: number, name: string, startDate: string, endDate: string): Promise<PopupEvent> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .update({ name, start_date: startDate, end_date: endDate })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data as PopupEvent
}

/**
 * 팝업 기간을 따라가던 파트(활성 기간 = 수정 전 팝업 기간, lib/popupPeriod.ts shiftFollowsPopupPeriod)를
 * 새 기간으로 옮긴다. 이걸 빼먹으면 기본 파트가 옛 기간에 남아 새 기간 근무표에 파트가 안 뜬다.
 */
async function movePopupPeriodShifts(before: PopupEvent, startDate: string, endDate: string): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('roster_shifts')
    .select('id, popup_id, active_from, active_to')
    .eq('popup_id', before.id)
  if (error) throw error
  const ids = (data ?? []).filter(s => shiftFollowsPopupPeriod(s, before)).map(s => s.id)
  if (ids.length === 0) return
  const { error: updateError } = await supabaseAdmin
    .from('roster_shifts')
    .update({ active_from: startDate, active_to: endDate })
    .in('id', ids)
  if (updateError) throw updateError
}

/**
 * 팝업 수정 + 따라가는 파트 기간 이동. 두 테이블을 한 트랜잭션으로 묶을 수 없어서 팝업을 먼저 바꾸고
 * (검증·제약에 걸리면 여기서 끝나 아무것도 안 바뀐다) 파트 이동이 실패하면 팝업을 원래 값으로 되돌린다.
 */
async function editPopupEventWithShifts(id: number, name: string, startDate: string, endDate: string): Promise<PopupEvent> {
  const before = await getPopupEvent(id)
  const updated = await updatePopupEvent(id, name, startDate, endDate)
  if (before.start_date === startDate && before.end_date === endDate) return updated
  try {
    await movePopupPeriodShifts(before, startDate, endDate)
  } catch (e) {
    await updatePopupEvent(id, before.name, before.start_date, before.end_date).catch(() => {})
    throw e
  }
  return updated
}

async function setPopupEventActive(id: number, isActive: boolean): Promise<PopupEvent> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .update({ is_active: isActive })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data as PopupEvent
}

// 비활성 팝업까지 포함한 전체 목록 — 로그인 화면용 공개 목록은 fetchActivePopupEvents
export async function fetchPopupEvents(): Promise<FetchEventsResponse> { return wrap(async () => { await requireAuth(); return getPopupEvents(); }); }

/** 활성 팝업만 조회 — 로그인 게이트·디스플레이 등 "진행 중인 팝업" 선택 화면용 */
export async function fetchActivePopupEvents(): Promise<FetchEventsResponse> { return wrap(() => getPopupEvents(true)); }

export async function togglePopupEventActive(id: number, isActive: boolean): Promise<ApiResponse<PopupEvent>> {
  return wrap(async () => { await requireAdmin(); return setPopupEventActive(id, isActive); });
}

export async function createNewPopupEvent(name: string, startDate: string, endDate: string, feePercent: number | null = null): Promise<ApiResponse<PopupEvent>> {
  const parsed = PopupEventSchema.safeParse({ name, startDate, endDate });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const fee = FeePercentSchema.safeParse(feePercent);
  if (!fee.success) return { success: false, error: '수수료는 0~100% 사이로 입력하세요' };
  const res = await wrap(async () => {
    await requireAdmin();
    const created = await createPopupEvent(parsed.data.name, parsed.data.startDate, parsed.data.endDate);
    return fee.data == null ? created : updatePopupFee(created.id, fee.data);
  });
  if (res.success && res.data) {
    // 기간 안에 이미 배정된 근무자가 있으면(드문 경우지만 과거 날짜로 소급 생성 등) 바로 팝업 소속으로 분류
    await classifyStaffByPopupSchedule(res.data.id);
    // 기본 파트(하루 전체)를 팝업 기간에 맞춰 미리 생성 — 읽을 때마다 자동생성하던 예전 방식은 삭제해도 되살아나는 문제가 있었다
    await createDefaultCashierShifts(res.data.id, parsed.data.startDate, parsed.data.endDate);
  }
  return res;
}

/** 팝업 고정 수수료율(%) — null이면 미설정 */
export async function setPopupFeePercent(id: number, feePercent: number | null): Promise<ApiResponse<PopupEvent>> {
  const fee = FeePercentSchema.safeParse(feePercent);
  if (!fee.success || !Number.isInteger(id) || id <= 0) return { success: false, error: '수수료는 0~100% 사이로 입력하세요' };
  return wrap(async () => { await requireAdmin(); return updatePopupFee(id, fee.data); });
}

const WeekendSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).max(7),
  holidays: z.boolean(),
});

/** 팝업의 주말 요일·공휴일 주말 취급 — 근무표 주말 인원 판정(lib/staffing.ts isWeekendDay) */
export async function setPopupWeekend(id: number, days: number[], holidays: boolean): Promise<ApiResponse<PopupEvent>> {
  const parsed = WeekendSchema.safeParse({ days, holidays });
  if (!parsed.success || !Number.isInteger(id) || id <= 0) return { success: false, error: '주말 요일을 확인하세요' };
  return wrap(async () => {
    await requireAdmin();
    const weekendDays = [...new Set(parsed.data.days)].sort((a, b) => a - b);
    const { data, error } = await supabaseAdmin
      .from('popup_events')
      .update({ weekend_days: weekendDays, holidays_as_weekend: parsed.data.holidays })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data as PopupEvent;
  });
}

export async function removePopupEvent(id: number): Promise<ApiResponse> { return wrap(async () => { await requireAdmin(); return deletePopupEvent(id); }); }

export async function editPopupEvent(id: number, name: string, startDate: string, endDate: string): Promise<ApiResponse<PopupEvent>> {
  const parsed = PopupEventSchema.safeParse({ name, startDate, endDate });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const res = await wrap(async () => { await requireAdmin(); return editPopupEventWithShifts(id, parsed.data.name, parsed.data.startDate, parsed.data.endDate); });
  // 기간을 수정하면(연장 등) 새로 기간에 들어온 근무자를 다시 분류
  if (res.success && res.data) await classifyStaffByPopupSchedule(id);
  return res;
}

// ── Popup Closed Days (휴무일) ────────────────────────────────────────────────
// 운영 기간 안이지만 영업하지 않는 날. 행이 있으면 휴무, 없으면 영업 — 판정 규칙은
// lib/closedDays.ts가 유일한 기준이다.
//
// 휴무일 지정은 급여를 바꾸지 않는다. 이미 배정이 찍힌 날을 휴무로 지정해도 배정 행은 그대로
// 남으며, 지우려면 관리자가 건수를 보고 clearPopupAssignmentsOnDates(roster.ts)를 따로 실행해야 한다.

const ClosedDaySchema = z.object({
  popupId: z.number().int().positive(),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜 형식이 올바르지 않습니다')).min(1, '날짜를 선택하세요'),
  reason: z.string().max(100).nullable(),
});

/**
 * 휴무일 조회 — 팝업 id 목록(비면 전체)과 날짜 범위로 좁힌다.
 * 근무표·일정표·내 일정이 모두 쓰는 읽기라 역할 제한 없이 로그인만 요구한다
 * (휴무일 자체는 "그날 가게가 쉰다"는 사실뿐이라 민감 정보가 아니다).
 */
export async function fetchPopupClosedDays(
  popupIds?: number[],
  fromDate?: string,
  toDate?: string,
): Promise<ApiResponse<PopupClosedDay[]>> {
  return wrap(async () => {
    await requireAuth();
    let q = supabaseAdmin.from('popup_closed_days').select('*').order('closed_date');
    // 빈 배열을 .in()에 그대로 넘기면 항상 0건이 되므로 "전체 조회"와 구분한다
    if (popupIds && popupIds.length > 0) q = q.in('popup_id', popupIds);
    if (fromDate) q = q.gte('closed_date', fromDate);
    if (toDate) q = q.lte('closed_date', toDate);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as PopupClosedDay[];
  });
}

/** 휴무일 지정 (여러 날짜 한 번에 — "매주 ○요일" 일괄 지정용). 이미 휴무인 날은 건너뛴다 */
export async function addPopupClosedDays(
  popupId: number,
  dates: string[],
  reason: string | null,
): Promise<ApiResponse<{ added: PopupClosedDay[]; skipped: number }>> {
  const parsed = ClosedDaySchema.safeParse({ popupId, dates, reason: reason?.trim() || null });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  return wrap(async () => {
    await requireAdmin();
    const rows = parsed.data.dates.map(d => ({ popup_id: parsed.data.popupId, closed_date: d, reason: parsed.data.reason }));
    // ignoreDuplicates — 이미 휴무로 지정된 날의 사유를 덮어쓰지 않는다 ("매주 월요일"을 다시
    // 눌렀을 때 손으로 적어둔 "명절 휴점" 같은 사유가 조용히 날아가면 안 된다)
    const { data, error } = await supabaseAdmin
      .from('popup_closed_days')
      .upsert(rows, { onConflict: 'popup_id,closed_date', ignoreDuplicates: true })
      .select('*');
    if (error) throw new Error(error.message);
    const added = (data ?? []) as PopupClosedDay[];
    return { added, skipped: rows.length - added.length };
  });
}

/** 휴무일 해제 — 휴점일에 특별 영업을 하는 예외도 있어 날짜 단위로 되돌릴 수 있어야 한다 */
export async function removePopupClosedDay(popupId: number, date: string): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin();
    const { error } = await supabaseAdmin
      .from('popup_closed_days')
      .delete()
      .eq('popup_id', popupId)
      .eq('closed_date', date);
    if (error) throw new Error(error.message);
  });
}
