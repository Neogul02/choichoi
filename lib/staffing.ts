import type { PopupEvent, StaffProfile } from '@/types/database';
import { prevDate, dayOfWeek } from '@/lib/date';
import { shiftRawMinutes } from '@/lib/workhours';
import { isClosedDay, type ClosedDayIndex } from '@/lib/closedDays';
import { isKoreanHoliday } from '@/lib/holidays';

export const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 오늘 날짜(YYYY-MM-DD)가 기간(start_date~end_date) 안에 든 팝업 — 인사 탭 달력 기본 포커스용. 없으면 null. */
export function pickOngoingPopup<T extends Pick<PopupEvent, 'id' | 'start_date' | 'end_date'>>(
  popups: T[],
  todayStr: string,
  preferredId?: number | null,
): T | null {
  const ongoing = popups.filter(p => p.start_date <= todayStr && todayStr <= p.end_date);
  return ongoing.find(p => p.id === preferredId) ?? ongoing[0] ?? null;
}

export interface ShiftRequirementSource {
  id: number;
  popup_id: number | null;
  active_from: string | null;
  active_to: string | null;
  weekday_required: number;
  weekend_required: number;
}

/** 파트가 그날 활성 기간 안인지 — 기간을 비워 둔 쪽은 제한이 없다 */
export function isShiftActiveOn(shift: { active_from?: string | null; active_to?: string | null }, dateStr: string): boolean {
  return (!shift.active_from || shift.active_from <= dateStr) && (!shift.active_to || dateStr <= shift.active_to);
}

/** 팝업별 주말 설정 — popup_events.weekend_days / holidays_as_weekend */
export interface WeekendConfig {
  weekend_days?: number[] | null;
  holidays_as_weekend?: boolean | null;
}
export const DEFAULT_WEEKEND_DAYS = [0, 6];

/** 그 날이 주말 인원을 쓰는 날인지 — 설정한 요일이거나, 공휴일 주말 취급이 켜진 공휴일 */
export function isWeekendDay(dateStr: string, cfg?: WeekendConfig | null): boolean {
  const days = cfg?.weekend_days ?? DEFAULT_WEEKEND_DAYS;
  if (days.includes(dayOfWeek(dateStr))) return true;
  return (cfg?.holidays_as_weekend ?? true) && isKoreanHoliday(dateStr);
}

/**
 * 파트의 해당 날짜 요구 인원 — 팝업 휴무일이거나 활성 기간 밖이면 0, 날짜별 예외(overrides) 우선.
 * 활성 기간을 아예 설정하지 않은 파트(무제한)는 평일/주말 기본값을 전체 날짜에 자동 적용하지 않는다 —
 * 그러면 기간 없는 파트가 모든 날짜에서 미충원(빨간색)으로 표시되므로, 날짜별 override로만 수동 배정한다.
 *
 * 휴무일은 날짜별 override보다 앞선다 — 영업하지 않는 날에 요구 인원이 살아 있으면 달력이
 * 계속 미충원으로 빨갛게 표시되고, 그걸 없애려고 override를 0으로 손수 눌러왔다.
 */
export function requiredFor(
  dateStr: string,
  shift: ShiftRequirementSource,
  overrides: Record<string, number>,
  closedDays?: ClosedDayIndex,
  weekendCfg?: Map<number, WeekendConfig>,
): number {
  if (isClosedDay(closedDays, shift.popup_id, dateStr)) return 0;
  if (shift.active_from && dateStr < shift.active_from) return 0;
  if (shift.active_to && dateStr > shift.active_to) return 0;
  const override = overrides[`${dateStr}|${shift.id}`];
  if (override !== undefined) return override;
  if (!shift.active_from && !shift.active_to) return 0;
  // 주방(popup_id 없음)은 팝업 설정이 없으니 기본(토·일 + 공휴일)
  const cfg = shift.popup_id != null ? weekendCfg?.get(shift.popup_id) : undefined;
  return isWeekendDay(dateStr, cfg) ? shift.weekend_required : shift.weekday_required;
}

/** 배정 목록 → `${work_date}|${shift_id}` 키 맵 (날짜+파트별 조회용) */
export function buildAssignMap<A extends { work_date: string; shift_id: number }>(assignments: A[]): Map<string, A[]> {
  const map = new Map<string, A[]>();
  for (const a of assignments) {
    const key = `${a.work_date}|${a.shift_id}`;
    const bucket = map.get(key);
    if (bucket) bucket.push(a); else map.set(key, [a]);
  }
  return map;
}

/** 해당 날짜가 속한 주의 시작일(일요일, 달력 표시 기준과 동일) — YYYY-MM-DD */
export function getWeekStart(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() - d.getDay());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface ShiftRef {
  id: number;
  name: string;
}

/** 특정 날짜+파트에 근무 가능한지 판정. 조건이 비어 있으면(파트/요일/기간 무관) 가능으로 본다. */
export function checkStaffAvailability(
  staff: StaffProfile,
  dateStr: string, // YYYY-MM-DD
  shift: ShiftRef,
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (staff.preferred_shift_ids.length > 0 && !staff.preferred_shift_ids.includes(shift.id)) {
    reasons.push('다른 파트 선호');
  }

  const day = new Date(dateStr + 'T00:00:00').getDay();
  if (staff.preferred_days.length > 0 && !staff.preferred_days.includes(day)) {
    reasons.push(`${DAY_NAMES[day]}요일 비선호`);
  }

  if (staff.available_ranges.length > 0 && !staff.available_ranges.some(r => r.from <= dateStr && dateStr <= r.to)) {
    reasons.push('가용 기간 아님');
  }

  return { ok: reasons.length === 0, reasons };
}

/** 'HH:MM' → 자정 기준 분 */
export const toMinutes = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

export const MIN_REST_MINUTES = 9 * 60; // 전일 퇴근 → 당일 출근 최소 휴식

export interface AssignmentForCheck {
  id: number;
  work_date: string; // YYYY-MM-DD
  shift_id: number;
  staff_id: number;
  start_time: string | null; // null이면 파트 기본 시간
  end_time: string | null;
}

/**
 * 저장된 배정 목록에서 근무 규칙 위반을 찾는다 (배정 id → 사유 목록).
 * - 전일 퇴근 후 9시간 미만 휴식
 * - 주(일~토) 최대 근무일 초과 — 해당 주의 그 직원 배정 전체에 표시
 * 전달된 배정 범위 내에서만 판정하므로 범위 밖 인접 주·전일 데이터는 반영되지 않는다.
 */
export function findRosterViolations(
  assignments: AssignmentForCheck[],
  shifts: { id: number; start_time: string; end_time: string }[],
  staffList: Pick<StaffProfile, 'id' | 'max_days_per_week'>[],
): Map<number, string[]> {
  const shiftById = new Map(shifts.map(s => [s.id, s]));
  const maxByStaff = new Map(staffList.map(s => [s.id, s.max_days_per_week]));
  const byStaff = new Map<number, AssignmentForCheck[]>();
  for (const a of assignments) {
    const bucket = byStaff.get(a.staff_id);
    if (bucket) bucket.push(a); else byStaff.set(a.staff_id, [a]);
  }

  const violations = new Map<number, string[]>();
  const add = (id: number, reason: string) => {
    const list = violations.get(id);
    if (list) list.push(reason); else violations.set(id, [reason]);
  };

  for (const [staffId, list] of byStaff) {
    // 날짜별 가장 늦은 퇴근 시각(분)
    const endByDate = new Map<string, number>();
    for (const a of list) {
      const shift = shiftById.get(a.shift_id);
      if (!shift) continue;
      // 자정을 넘기는 근무는 퇴근 시각이 다음 날이므로 24h를 더한 값으로 잡아야
      // 다음 날 출근까지의 휴식이 제대로 계산된다 (22:00~06:00 → 퇴근 = 30:00)
      const start = toMinutes(a.start_time ?? shift.start_time);
      const end = start + shiftRawMinutes(a.start_time ?? shift.start_time, a.end_time ?? shift.end_time);
      const cur = endByDate.get(a.work_date);
      if (cur === undefined || end > cur) endByDate.set(a.work_date, end);
    }

    for (const a of list) {
      const shift = shiftById.get(a.shift_id);
      if (!shift) continue;
      const prevEnd = endByDate.get(prevDate(a.work_date));
      if (prevEnd !== undefined) {
        const start = toMinutes(a.start_time ?? shift.start_time);
        if (start + 24 * 60 - prevEnd < MIN_REST_MINUTES) add(a.id, '전일 퇴근 후 9시간 미만 휴식');
      }
    }

    const max = maxByStaff.get(staffId);
    if (max != null) {
      const daysByWeek = new Map<string, Set<string>>();
      for (const a of list) {
        const ws = getWeekStart(a.work_date);
        const days = daysByWeek.get(ws);
        if (days) days.add(a.work_date); else daysByWeek.set(ws, new Set([a.work_date]));
      }
      for (const [ws, days] of daysByWeek) {
        if (days.size <= max) continue;
        for (const a of list) {
          if (getWeekStart(a.work_date) === ws) add(a.id, `주 최대 ${max}일 초과 (${days.size}일)`);
        }
      }
    }
  }
  return violations;
}
