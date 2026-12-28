'use client';

import { shiftCopyLine, assignmentCopyLine } from '@/lib/roster/copyText';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { showMsg } from '@/lib/toast';
import ConfirmDialog from '@/components/ConfirmDialog';
import { planFixedDays } from '@/lib/roster/fixedDays';
import { clearRosterRange, copyPreviousWeek, fetchOtherPopupWork, fillKitchenFixedDays } from '@/app/actions/roster';
import type { RosterUnit } from '@/app/actions/roster';
import type { InitialRoster } from './HrPageClient';
import { ALL_POPUPS, isAllPopups, keptSuffix, hasWeekendTimes, shiftTimesOn } from '@/lib/roster/query-helpers';
import type { StaffProfile, PopupEvent, StaffRole, RosterShift } from '@/types/database';
import { DAY_NAMES, ROLE_LABELS, popupTint, popupTintSoft } from './constants';
import { getWeekStart, isShiftActiveOn, findRosterViolations, requiredFor, buildAssignMap, pickOngoingPopup, isWeekendDay } from '@/lib/staffing';
import { popupsOnDate, popupTintGradient, type CalendarPopup } from '@/lib/popupPeriod';
import { withUnitPreferences, worksAtPopup, type StaffPopupMap } from '@/lib/staffPopups';
import { closedDayReason, isClosedDay } from '@/lib/closedDays';
import { addDays, kstToday } from '@/lib/date';
import { CalendarGridSkeleton, MatrixSkeleton } from '@/components/Skeleton';
import { useRosterView } from './roster/useRosterView';
import { useRosterRange } from './roster/useRosterRange';
import { useUndoToast } from './roster/useUndoToast';
import DayPanel from './roster/DayPanel';
import CalendarToolbar from './roster/CalendarToolbar';
import MonthGrid from './roster/MonthGrid';
import LaborSummaryCard from './roster/LaborSummaryCard';
import UndoToast from './roster/UndoToast';
import ShiftPickerPopover from './roster/ShiftPickerPopover';
import ShiftManageModal from './ShiftManageModal';
import BulkEditModal from './BulkEditModal';
import WeekMatrix from './WeekMatrix';
import StaffTotalsPanel from './StaffTotalsPanel';

interface Props {
  staffList: StaffProfile[];
  /** 활성 팝업만 — 캐셔 팝업 선택 버튼 줄(클러터 방지) 전용 */
  popups: PopupEvent[];
  /** 비활성(종료·보관) 팝업 포함 전체 — "전체" 보기에서 과거 팝업 근무 기록을 계속 보여주기 위함 */
  allPopups: PopupEvent[];
  roleFilter: StaffRole;
  refreshSignal?: number;
  /** 직원 id → 근무하는 팝업들 — 이 팝업의 근무표 후보를 정한다 */
  staffPopupMap: StaffPopupMap;
  /** 바깥(왼쪽 팝업 선택·구인 탭)에서 열라고 한 팝업과 날짜. 객체가 바뀔 때마다 한 번 옮긴다 */
  focus: RosterFocus | null;
  /** 달력에서 팝업을 고르면 왼쪽 직원 목록도 맞출 수 있게 알린다 */
  onPopupPick: (popupId: number) => void;
  onStaffPlaced: (staffId: number, popupId: number) => void;
  /** 한 사람을 여러 날에 넣는 창 — 지금 보는 팝업(주방은 null)으로 연다 */
  onAssignDays: (unit: RosterUnit) => void;
  onAddStaff: (popupId: number) => void;
  /** 서버(page.tsx)가 프리페치한 당월 데이터 — 첫 로드 시 단위·월이 일치하면 왕복 없이 사용 */
  initialData?: InitialRoster;
}

/** 2026-10-02 → 10/2 — 범례처럼 좁은 자리에 기간을 넣을 때 쓴다 */
const mdLabel = (dateStr: string) => `${Number(dateStr.slice(5, 7))}/${Number(dateStr.slice(8))}`;

export interface RosterFocus { popupId: number; date?: string }

export default function RosterCalendar({ staffList, popups, allPopups, roleFilter, refreshSignal, initialData, staffPopupMap, focus, onPopupPick, onStaffPlaced, onAssignDays, onAddStaff }: Props) {
  // 단위 = 주방 전체 또는 캐셔의 특정 팝업
  const [unit, setUnit] = useState<RosterUnit>({ staffRole: 'kitchen', popupId: null });

  // 좌측 roleFilter 변경 시 캘린더 단위 동기화
  // popups를 deps에 포함 — 팝업이 로드되기 전에 popupId=null로 초기화되면 잘못된 시프트 set이 생성됨
  useEffect(() => {
    if (roleFilter === 'kitchen') {
      setUnit({ staffRole: 'kitchen', popupId: null });
      return;
    }
    // 캐셔는 popups가 로드된 후에만 초기화
    if (popups.length === 0) return;
    setUnit(prev => {
      // 이미 올바른 팝업이 선택된 경우 유지
      if (prev.staffRole === 'cashier' && prev.popupId !== null) return prev;
      // 기본값 = 오늘 날짜가 기간에 포함된(진행 중인) 팝업 — 없으면 목록 첫 번째로 fallback
      // 서버가 이미 고른 팝업(로그인한 근무지 우선)이 있으면 그대로 — 다르면 미리 받은 근무표를 버리고 다시 받는다
      const prefetched = popups.find(p => p.id === initialData?.unit.popupId);
      const ongoing = prefetched ?? pickOngoingPopup(popups, kstToday());
      return { staffRole: 'cashier', popupId: (ongoing ?? popups[0]).id };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleFilter, popups]);
  // 팝업 기간 뷰 — 캐셔 개별 보기는 그 팝업으로 고정, 주방·캐셔 전체는 목록에서 고른다(기본: 진행 중 → 다음 예정)
  const periodOptions = useMemo(
    () => [...popups].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id),
    [popups],
  );
  const [pickedPeriodPopupId, setPickedPeriodPopupId] = useState<number | null>(null);
  const periodLocked = unit.staffRole === 'cashier' && !isAllPopups(unit);
  const periodPopup = useMemo(() => {
    if (periodLocked) return periodOptions.find(p => p.id === unit.popupId) ?? null;
    const picked = periodOptions.find(p => p.id === pickedPeriodPopupId);
    if (picked) return picked;
    const today = kstToday();
    return pickOngoingPopup(periodOptions, today)
      ?? periodOptions.find(p => p.start_date > today)
      ?? periodOptions[periodOptions.length - 1]
      ?? null;
  }, [periodLocked, periodOptions, unit.popupId, pickedPeriodPopupId]);
  const period = useMemo(
    () => (periodPopup ? { from: periodPopup.start_date, to: periodPopup.end_date } : null),
    [periodPopup],
  );

  // 뷰 상태(월 커서·월/주/기간 토글·범위 필터·선택 날짜 + localStorage 동기화)
  const {
    cursor, setCursor, todayStr, viewMode, isPeriod, weekStart, setWeekStart,
    selectedDate, setSelectedDate,
    resetOnCursorChange, weekEndStr, loadFrom, loadTo,
    gridDates, visibleDates, targetFrom, targetTo, targetLabel,
    syncCursorToDate, moveWeek, switchView, goToDate,
  } = useRosterView(period);

  // 팝업을 고르면 달력도 그 팝업이 보이는 달로 옮긴다 — 예정 팝업을 골랐는데 이번 달 빈 달력만 나오던 문제
  const showPopup = (popup: PopupEvent, date?: string) => {
    setUnit(prev => (prev.staffRole === 'cashier' && prev.popupId === popup.id ? prev : { staffRole: 'cashier', popupId: popup.id }));
    const today = kstToday();
    const visible = loadFrom !== '' && popup.start_date <= loadTo && popup.end_date >= loadFrom;
    if (date) goToDate(date, true);
    else if (!visible || isPeriod) goToDate(popup.start_date <= today && today <= popup.end_date ? today : popup.start_date);
  };
  useEffect(() => {
    const popup = focus && popups.find(p => p.id === focus.popupId);
    if (popup) showPopup(popup, focus.date);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus 객체가 바뀔 때만 옮긴다
  }, [focus]);

  // 데이터(파트·배정·요구 인원) 로딩 + 단건 변경
  const {
    shifts, setShifts, assignments, setAssignments, overrides, closedDays, isLoading, loadRange,
    handleAdd, handleRemove, handleTimeChange, handleBreakChange, handleRequirementChange, handleRequirementReset,
    handleToggleClosedDay,
  } = useRosterRange({
    unit, staffList, cursor, viewMode, weekStart, loadFrom, loadTo,
    initialData, refreshSignal, onCursorChange: resetOnCursorChange, onStaffPlaced,
  });

  const { undoState, offerUndo, handleUndo, dismissUndo } = useUndoToast(loadRange);

  const [showShiftManage, setShowShiftManage] = useState(false);
  const [showBulkEdit, setShowBulkEdit] = useState(false);
  const [dropTarget, setDropTarget] = useState<{ dateStr: string; staffId: number; x: number; y: number } | null>(null);
  const [confirmAction, setConfirmAction] = useState<'copyPrevWeek' | 'fillFixed' | 'clear' | 'clearDay' | null>(null);

  // 현재 단위 소속 직원만 (주방 전체 / 해당 팝업 캐셔 / 캐셔 전체 보기는 팝업 무관 전원)
  const realPopupId = unit.staffRole === 'cashier' && !isAllPopups(unit) ? unit.popupId : null;
  const { unitStaff, otherStaff } = useMemo(() => {
    const shiftIds = new Set(shifts.map(s => s.id));
    const mine: StaffProfile[] = [];
    const others: StaffProfile[] = [];
    for (const s of staffList) {
      if (s.staff_role !== unit.staffRole) continue;
      if (realPopupId == null || worksAtPopup(s, realPopupId, staffPopupMap)) mine.push(withUnitPreferences(s, shiftIds));
      else others.push(withUnitPreferences(s, shiftIds));
    }
    return { unitStaff: mine, otherStaff: others };
  }, [staffList, unit.staffRole, realPopupId, staffPopupMap, shifts]);
  const activeUnitStaff = unitStaff.filter(s => s.status !== 'inactive');

  // 다른 팝업에 이미 잡힌 근무 — 같은 날 두 팝업에 넣지 않게 후보 옆에 알린다
  const { data: otherWork } = useQuery({
    queryKey: ['other-popup-work', realPopupId, loadFrom, loadTo],
    queryFn: async () => {
      const r = await fetchOtherPopupWork(realPopupId!, loadFrom, loadTo);
      if (!r.success || !r.data) throw new Error(r.error ?? '다른 팝업 근무를 불러오지 못했습니다');
      return new Map(r.data.map(w => [`${w.staff_id}|${w.work_date}`, w.popup_id]));
    },
    enabled: realPopupId != null && loadFrom !== '',
    staleTime: 0,
  });

  // "전체" 보기의 파트 목록은 popup_id 조건 없이 role만으로 모아오므로 존재하지 않는(삭제된) 팝업이나
  // 지금 보는 기간과 무관한(이미 끝났거나 아직 시작 전인) 팝업의 파트까지 섞여 들어올 수 있다.
  // allPopups(비활성 포함 전체) 기준으로만 걸러 — 과거 달로 이동했을 때 보관된(비활성) 팝업의 근무
  // 기록도 계속 보이게 한다. "존재하는 팝업인지"만 거르고, 나머지는 active_from/to 기간으로 거른다.
  const visibleShifts = useMemo(() => {
    if (!isAllPopups(unit)) return shifts;
    const knownPopupIds = new Set(allPopups.map(p => p.id));
    return shifts.filter(s => {
      if (s.popup_id !== null && !knownPopupIds.has(s.popup_id)) return false;
      if (s.active_from && s.active_from > loadTo) return false;
      if (s.active_to && s.active_to < loadFrom) return false;
      return true;
    });
  }, [shifts, allPopups, unit, loadFrom, loadTo]);

  // 달력 칸 배경에 깔 팝업 운영 기간 — 캐셔 전체 보기와 주방은 모든 팝업, 캐셔 개별 보기는 그 팝업 하나.
  // 주방은 팝업에 귀속되지 않지만 팝업이 열리는 날 주방 일이 늘어나므로 운영 기간이 보여야 한다.
  // allPopups(비활성 포함)를 쓴다 — 보관 처리한 지난 팝업도 과거 달에서 기간 배경이 계속 보여야 한다.
  // 색상 인덱스는 필터 전에 매겨 개별 보기로 좁혀도 팝업 색이 바뀌지 않는다.
  // 끝난 팝업은 접어 둔다 — 정산 때 다시 봐야 해서 지우지 않고 한 번 눌러 펼친다. 지금 보고 있는 팝업은 늘 남긴다
  const [showEnded, setShowEnded] = useState(false);
  const isEnded = (p: PopupEvent) => p.end_date < kstToday() && p.id !== unit.popupId;
  const endedCount = popups.filter(isEnded).length;
  const chipPopups = showEnded ? popups : popups.filter(p => !isEnded(p));

  const calendarPopups = useMemo<CalendarPopup[]>(() => {
    const colored = [...allPopups]
      .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id)
      .map((p, i) => ({ id: p.id, name: p.name, start_date: p.start_date, end_date: p.end_date, colorIdx: i }));
    if (unit.staffRole === 'kitchen' || isAllPopups(unit)) return colored;
    return colored.filter(p => p.id === unit.popupId);
  }, [allPopups, unit]);

  // 날짜 → 그날 운영 중인 팝업 색을 가로 띠로 나눈 배경. MonthGrid·DayCell이 memo라 참조를 고정해야 한다
  const getDayTint = useCallback(
    (dateStr: string) => popupTintGradient(popupsOnDate(calendarPopups, dateStr).map(p => popupTintSoft(p.colorIdx))),
    [calendarPopups],
  );

  // 색만으론 어느 팝업인지 알 수 없으니 달력 위에 범례를 둔다 — 지금 보는 기간에 걸치는 팝업만
  const popupLegend = useMemo(
    () => calendarPopups.filter(p => p.start_date <= loadTo && p.end_date >= loadFrom),
    [calendarPopups, loadFrom, loadTo],
  );

  // 팝업 id → 이름 — 전체 보기에서 동명 파트(예: 여러 팝업의 "오전")를 구분해 표시하는 데 쓴다.
  // 지난 팝업을 비활성화하면 그 팝업은 이 맵에 없다 — 예전에는 '?'가 그대로 라벨에 찍혔으므로
  // 이름을 못 찾으면 접두어 없이 파트 이름만 보여준다.
  const popupNameById = useMemo(() => new Map(allPopups.map(p => [p.id, p.name])), [allPopups]);
  const getOtherWork = (staffId: number, dateStr: string) => {
    const id = otherWork?.get(`${staffId}|${dateStr}`);
    return id == null ? null : (popupNameById.get(id) ?? '다른 팝업');
  };
  const getShiftLabel = useCallback(
    (shift: RosterShift) => {
      if (!isAllPopups(unit)) return shift.name;
      const popupName = shift.popup_id != null ? popupNameById.get(shift.popup_id) : undefined;
      return popupName ? `${popupName} · ${shift.name}` : shift.name;
    },
    [unit, popupNameById],
  );

  const assignMap = useMemo(() => buildAssignMap(assignments), [assignments]);

  // MonthGrid·WeekMatrix에 memo 경계를 두려면 이 함수들의 참조가 실제 데이터(assignMap·overrides)가
  // 바뀔 때만 갱신돼야 한다 — 매 렌더 새 함수를 넘기면 선택 날짜 변경 등 무관한 상태 변화에도 그리드 전체가 다시 그려진다.
  const getAssigned = useCallback(
    (dateStr: string, shiftId: number) => assignMap.get(`${dateStr}|${shiftId}`) ?? [],
    [assignMap],
  );

  // 저장된 배정의 규칙 위반 — 배정 id → 사유 목록 (로드된 범위 기준 판정)
  const violations = useMemo(
    () => findRosterViolations(assignments, visibleShifts, unitStaff),
    [assignments, visibleShifts, unitStaff],
  );
  const violationDates = useMemo(() => {
    const set = new Set<string>();
    for (const a of assignments) if (violations.has(a.id)) set.add(a.work_date);
    return set;
  }, [assignments, violations]);

  // 팝업별 주말 요일·공휴일 설정 — 주말 인원을 어느 날에 쓸지 (lib/staffing.ts isWeekendDay)
  const weekendCfg = useMemo(
    () => new Map(allPopups.map(p => [p.id, { weekend_days: p.weekend_days, holidays_as_weekend: p.holidays_as_weekend }])),
    [allPopups],
  );
  const getRequired = useCallback(
    (dateStr: string, shift: RosterShift): number => requiredFor(dateStr, shift, overrides, closedDays, weekendCfg),
    [overrides, closedDays, weekendCfg],
  );
  // 그 날 기준 파트 — 주말(팝업 설정 요일·공휴일)이면 파트의 주말 시간·휴게로 바꾼 사본
  const getShiftOn = useCallback(
    (dateStr: string, shift: RosterShift): RosterShift => {
      if (!hasWeekendTimes(shift)) return shift;
      const cfg = shift.popup_id != null ? weekendCfg.get(shift.popup_id) : undefined;
      return { ...shift, ...shiftTimesOn(shift, isWeekendDay(dateStr, cfg)) };
    },
    [weekendCfg],
  );

  // 휴무일 토글의 대상 팝업 — 캐셔 개별 보기에서만 하나로 정해진다.
  // 주방은 팝업에 귀속되지 않고, "전체" 보기는 어느 팝업을 쉬게 할지 알 수 없다.
  const closablePopupId = realPopupId;

  /**
   * 달력 칸의 휴무 라벨 — 개별 팝업 보기는 `휴무`, 여러 팝업이 섞이는 보기는 쉬는 팝업 이름을 붙인다.
   * 주방은 팝업 휴무와 무관하므로 라벨을 달지 않는다(팝업이 쉬어도 준비·손질 일은 돌아간다).
   */
  const getClosedLabel = useCallback((dateStr: string): string | null => {
    if (unit.staffRole === 'kitchen') return null;
    if (closablePopupId != null) {
      const reason = closedDayReason(closedDays, closablePopupId, dateStr);
      if (reason === undefined) return null;
      return reason ? `휴무 · ${reason}` : '휴무';
    }
    const names = calendarPopups.filter(p => isClosedDay(closedDays, p.id, dateStr)).map(p => p.name);
    return names.length === 0 ? null : `휴무 · ${names.join(', ')}`;
  }, [unit.staffRole, closablePopupId, closedDays, calendarPopups]);

  // 해당 날짜가 속한 주(일~토)에 이 직원이 근무하는 날 수 — 이달 데이터 기준 근사치, 서버 자동 배정은 정확히 검사함
  const getWeeklyDayCount = (staffId: number, dateStr: string): number => {
    const weekStart = getWeekStart(dateStr);
    const weekEnd = addDays(weekStart, 6);
    const days = new Set(
      assignments
        .filter(a => a.staff_id === staffId && a.work_date >= weekStart && a.work_date <= weekEnd)
        .map(a => a.work_date),
    );
    return days.size;
  };

  // 화면에 보이는 날짜의 배정만 (인원별 합계용)
  const visibleAssignments = useMemo(() => {
    const dateSet = new Set(visibleDates.filter((d): d is string => d !== null));
    return assignments.filter(a => dateSet.has(a.work_date));
  }, [assignments, visibleDates]);

  const handleCopyPrevWeek = () => {
    if (!weekStart) return;
    setConfirmAction('copyPrevWeek');
  };

  const runCopyPrevWeek = async () => {
    setConfirmAction(null);
    if (!weekStart) return;
    const r = await copyPreviousWeek(unit, weekStart);
    if (r.success && r.data) {
      const closedNote = r.data.closedSkipped > 0 ? ` · 휴무일 ${r.data.closedSkipped}건 제외` : '';
      showMsg(r.data.added === 0
        ? `복사할 배정이 없습니다${closedNote}`
        : `${r.data.added}건 복사됨${r.data.skipped > 0 ? ` · ${r.data.skipped}건 건너뜀` : ''}${closedNote}`);
      await loadRange();
    } else {
      showMsg(`오류: ${r.error}`);
    }
  };

  // 주방 고정 요일 채우기 — 확인 창에 누구를 며칠 넣는지 먼저 보여준다(서버가 같은 기준으로 다시 계산한다)
  const fixedPlan = useMemo(
    () => confirmAction === 'fillFixed' ? planFixedDays(unitStaff, shifts, assignments, { from: targetFrom, to: targetTo }, kstToday()) : [],
    [confirmAction, unitStaff, shifts, assignments, targetFrom, targetTo],
  );
  const handleFillFixed = () => {
    if (!unitStaff.some(s => s.status === 'confirmed' && s.preferred_days.length > 0)) {
      showMsg('고정 요일을 정한 주방 직원이 없어요. 직원 정보에서 고정 근무 요일을 먼저 골라 주세요');
      return;
    }
    if (targetTo < kstToday()) { showMsg('지난 기간은 채우지 않아요. 이번 달이나 다음 달로 옮겨 주세요'); return; }
    setConfirmAction('fillFixed');
  };
  const runFillFixed = async () => {
    setConfirmAction(null);
    const r = await fillKitchenFixedDays(targetFrom, targetTo);
    if (!r.success || !r.data) { showMsg(`오류: ${r.error}`); return; }
    showMsg(r.data.added === 0 ? '새로 채울 근무가 없어요' : `근무 ${r.data.added}건을 채웠어요`);
    await loadRange();
  };

  // 주간 근무 안내 텍스트 복사 — DayPanel의 일간 복사와 같은 포맷으로 7일치, 배정 없는 날은 생략
  const handleCopyWeekText = async () => {
    if (!weekStart) return;
    try {
      const fmt = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
      const lines: string[] = [`📋 주간 근무 안내 (${fmt(weekStart)} ~ ${fmt(weekEndStr)})`, ''];
      let hasAny = false;
      for (let i = 0; i < 7; i++) {
        const dateStr = addDays(weekStart, i);
        const dayLines: string[] = [];
        for (const shift of visibleShifts) {
          const assigned = getAssigned(dateStr, shift.id);
          if (assigned.length === 0) continue;
          const dayShift = getShiftOn(dateStr, shift);
          dayLines.push(shiftCopyLine(getShiftLabel(shift), dayShift));
          for (const a of assigned) dayLines.push(assignmentCopyLine(a, dayShift));
        }
        if (dayLines.length === 0) continue;
        hasAny = true;
        lines.push(`${Number(dateStr.slice(5, 7))}월 ${Number(dateStr.slice(8))}일(${DAY_NAMES[i]})`, ...dayLines, '');
      }
      await navigator.clipboard.writeText(
        hasAny ? lines.join('\n').trimEnd() : `${lines[0]}\n\n배정된 근무자가 없습니다.`,
      );
      showMsg('클립보드에 복사됐습니다!');
    } catch {
      showMsg('복사 실패 — 브라우저 권한을 확인해주세요.');
    }
  };

  const handleClearRoster = () => {
    setConfirmAction('clear');
  };

  // 휴무로 지정한 날에 남은 배정을 하루치만 치운다 — 되돌리기는 초기화와 같은 스냅샷을 쓴다
  const runClearDay = async () => {
    setConfirmAction(null);
    if (!selectedDate) return;
    const r = await clearRosterRange(unit, selectedDate, selectedDate);
    if (r.success && r.data) {
      const kept = new Set(r.data.keptIds);
      setAssignments(p => p.filter(a => a.work_date !== selectedDate || kept.has(a.id)));
      offerUndo(`${r.data.removed}건 삭제됨${keptSuffix(kept.size)}`, r.data.undo);
    } else {
      showMsg(`오류: ${r.error}`);
    }
  };

  const runClearRoster = async () => {
    setConfirmAction(null);
    const r = await clearRosterRange(unit, targetFrom, targetTo);
    if (r.success && r.data) {
      const kept = new Set(r.data.keptIds);
      setAssignments(p => p.filter(a => a.work_date < targetFrom || a.work_date > targetTo || kept.has(a.id)));
      showMsg('스케줄이 초기화됐습니다');
      offerUndo(`${r.data.removed}건 삭제됨${keptSuffix(kept.size)}`, r.data.undo);
    } else {
      showMsg(`오류: ${r.error}`);
    }
  };

  // 직원 드롭 처리 — 활성 파트가 하나면 즉시 배정, 여럿이면 커서 위치에 파트 선택 팝오버
  // useCallback로 안정화 — MonthGrid(memo) props가 매 렌더 새로 생성되면 memo가 무력화된다
  const handleDropStaff = useCallback((dateStr: string, staffId: number, x: number, y: number) => {
    // 휴무일에는 드래그로 배정하지 않는다 — 꼭 필요한 근무(진열·철수 등)는 날짜 상세 패널에서 추가한다
    if (getClosedLabel(dateStr)) { showMsg('휴무일입니다 — 날짜를 선택해 상세 패널에서 추가하세요'); return; }
    const active = visibleShifts.filter(s => isShiftActiveOn(s, dateStr));
    if (active.length === 0) { showMsg('이 날짜에 활성화된 파트가 없습니다'); return; }
    if (active.length === 1) { handleAdd(dateStr, active[0].id, staffId); return; }
    setDropTarget({ dateStr, staffId, x, y });
  }, [visibleShifts, handleAdd, getClosedLabel]);

  if (!cursor) return <p className="text-ink-faint text-sm">불러오는 중…</p>;

  const unitLabel = unit.staffRole === 'kitchen'
    ? ROLE_LABELS.kitchen
    : isAllPopups(unit)
      ? '전체'
      : (popups.find(p => p.id === unit.popupId)?.name ?? ROLE_LABELS.cashier);

  // 주간 근무표를 이미지로 — 폰은 공유 시트(카톡), 아니면 PNG 다운로드
  const handleShareWeekImage = async () => {
    if (!weekStart) return;
    try {
      const { buildRosterImageModel, drawRosterImage } = await import('@/lib/roster/rosterImage');
      const model = buildRosterImageModel({
        title: unitLabel,
        dates: Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
        shifts: visibleShifts,
        getAssigned,
        getShiftOn,
        getShiftLabel,
        getClosedLabel,
        weekendCfg: unit.popupId != null && !isAllPopups(unit) ? weekendCfg.get(unit.popupId) : undefined,
      });
      if (model.rows.length === 0) { showMsg('이번 주에 배정된 근무자가 없습니다'); return; }
      const blob = await drawRosterImage(model);
      const fileName = `근무표_${unitLabel}_${weekStart}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `${unitLabel} 근무표` }); return; }
        catch (e) { if ((e as Error).name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showMsg('근무표 이미지를 저장했어요');
    } catch (e) {
      showMsg(`이미지를 만들지 못했습니다: ${(e as Error).message}`);
    }
  };

  const prevWeekLabel = weekStart ? `${addDays(weekStart, -7)} ~ ${addDays(weekStart, -1)}` : '';
  const confirmDialogProps = (() => {
    switch (confirmAction) {
      case 'copyPrevWeek':
        return {
          title: `직전 주(${prevWeekLabel}) 배정을 이번 주 같은 요일로 복사할까요?`,
          description: '지난 날짜는 복사하지 않으며, 이미 있는 배정은 건너뛴 건수로 표시됩니다',
          confirmLabel: '복사',
          danger: false,
          onConfirm: runCopyPrevWeek,
        };
      case 'fillFixed': {
        const lines = unitStaff.flatMap(s => {
          const n = fixedPlan.filter(p => p.staff_id === s.id).length;
          return n === 0 ? [] : [`${s.name} ${[...s.preferred_days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => DAY_NAMES[d]).join('·')} ${n}일`];
        });
        return {
          title: fixedPlan.length === 0 ? '새로 채울 근무가 없어요' : `${targetLabel} 주방 근무 ${fixedPlan.length}건을 채울까요?`,
          description: fixedPlan.length === 0
            ? '고정 요일마다 이미 근무가 들어 있어요.'
            : `${lines.join('\n')}\n\n오늘 이후만 채우고, 이미 근무가 있는 날은 그대로 둬요. 채운 날 안 나온 사람은 급여 정산에 '출근 기록 없음'으로 표시되니 지급 전에 빼 주세요.`,
          confirmLabel: fixedPlan.length === 0 ? '확인' : '채우기',
          danger: false,
          onConfirm: fixedPlan.length === 0 ? () => setConfirmAction(null) : runFillFixed,
        };
      }
      case 'clearDay':
        return {
          title: `${selectedDate ? `${Number(selectedDate.slice(5, 7))}월 ${Number(selectedDate.slice(8))}일` : ''} 배정을 모두 삭제할까요?`,
          description: '휴무일로 지정한 날에 남아 있는 근무 배정을 지웁니다. 되돌리기로 복구할 수 있습니다.',
          confirmLabel: '삭제',
          danger: true,
          onConfirm: runClearDay,
        };
      case 'clear':
        return {
          title: `[${unitLabel}] ${targetLabel} 스케줄을 초기화할까요?`,
          description: `이 기간의 배정 ${visibleAssignments.length}건을 지웁니다. 지운 직후에는 되돌리기로 복구할 수 있어요.`,
          confirmLabel: '초기화',
          danger: true,
          onConfirm: runClearRoster,
        };
      default:
        return null;
    }
  })();

  return (
    <>
    <div className="flex flex-col lg:flex-row gap-3 items-start">
      {/* ── 달력 ── */}
      <div className="flex-1 min-w-0 w-full bg-canvas rounded-2xl p-3 md:p-4 shadow-level-1 border border-hairline">
        {/* 팝업 선택 (캐셔일 때만) */}
        {roleFilter === 'cashier' && (
          <div className="flex flex-wrap items-center gap-1.5 mb-3 pb-3 border-b border-hairline">
            {popups.length === 0 ? (
              <span className="text-[11px] text-ink-faint">팝업을 먼저 등록하면 여기에 나타납니다</span>
            ) : (
              <>
                <button
                  onClick={() => setUnit({ staffRole: 'cashier', popupId: ALL_POPUPS })}
                  title="모든 팝업의 배정을 한 번에 봅니다 (옮기기·빼기, 파트 관리는 팝업 선택 후 이용 가능)"
                  className={`px-3 py-1.5 rounded-lg border text-[12px] font-bold cursor-pointer transition whitespace-nowrap ${
                    isAllPopups(unit)
                      ? 'bg-primary-700 text-white border-primary-700'
                      : 'bg-canvas text-ink-muted border-hairline hover:border-primary-400'
                  }`}
                >
                  전체
                </button>
                {chipPopups.map(popup => (
                  <button
                    key={popup.id}
                    onClick={() => { showPopup(popup); onPopupPick(popup.id); }}
                    className={`px-3 py-1.5 rounded-lg border text-[12px] font-bold cursor-pointer transition whitespace-nowrap ${
                      unit.popupId === popup.id
                        ? 'bg-primary-700 text-white border-primary-700'
                        : 'bg-canvas text-ink-muted border-hairline hover:border-primary-400'
                    }`}
                  >
                    {popup.name}
                  </button>
                ))}
                {endedCount > 0 && (
                  <button
                    onClick={() => setShowEnded(v => !v)}
                    aria-expanded={showEnded}
                    className="px-2 py-1.5 border-none bg-transparent text-[12px] font-semibold text-ink-muted cursor-pointer whitespace-nowrap hover:text-ink"
                  >
                    {showEnded ? '끝난 팝업 숨기기' : `끝난 팝업 ${endedCount}`}
                  </button>
                )}
              </>
            )}
            <span className="ml-auto inline-flex items-center gap-2 text-[11px] text-ink-faint">
              {realPopupId != null ? `이 팝업 직원 ${activeUnitStaff.length}명` : `캐셔 ${activeUnitStaff.length}명`}
              {realPopupId != null && (
                <button
                  type="button"
                  onClick={() => onAddStaff(realPopupId)}
                  className="px-2.5 py-2 md:py-1 rounded-lg border border-hairline bg-canvas text-[11px] font-bold text-primary-700 cursor-pointer hover:bg-primary-50 transition"
                >
                  직원 추가
                </button>
              )}
            </span>
          </div>
        )}
        {roleFilter === 'kitchen' && (
          <div className="flex items-center mb-3 pb-3 border-b border-hairline">
            <span className="text-[12px] font-bold text-ink-muted">주방 전체</span>
            <span className="ml-auto text-[11px] text-ink-faint">주방 직원 {activeUnitStaff.length}명</span>
          </div>
        )}

        <CalendarToolbar
          viewMode={viewMode}
          isPeriod={isPeriod}
          periodOptions={periodOptions}
          periodPopup={periodPopup}
          periodLocked={periodLocked}
          onPeriodPopupChange={setPickedPeriodPopupId}
          cursor={cursor}
          weekStart={weekStart}
          weekEndStr={weekEndStr}
          todayStr={todayStr}
          isLoading={isLoading}
          disableUnitActions={isAllPopups(unit)}
          setCursor={setCursor}
          setWeekStart={setWeekStart}
          moveWeek={moveWeek}
          switchView={switchView}
          syncCursorToDate={syncCursorToDate}
          onCopyPrevWeek={handleCopyPrevWeek}
          onCopyWeekText={handleCopyWeekText}
          onFillFixedDays={unit.staffRole === 'kitchen' ? handleFillFixed : undefined}
          onShareWeekImage={handleShareWeekImage}
          onClearRoster={handleClearRoster}
          onShowAssign={() => onAssignDays(unit)}
          onShowBulkEdit={() => setShowBulkEdit(true)}
          onShowShiftManage={() => setShowShiftManage(true)}
        />

        {popupLegend.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 mb-1.5">
            {popupLegend.map(p => (
              <span key={p.id} className="inline-flex items-center gap-1 text-[11px] whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: popupTint(p.colorIdx) }} />
                <span className="font-bold text-ink-secondary">{p.name}</span>
                <span className="text-ink-faint tabular-nums">{mdLabel(p.start_date)}~{mdLabel(p.end_date)}</span>
              </span>
            ))}
          </div>
        )}

        {!isLoading && (
          <LaborSummaryCard
            assignments={assignments}
            shifts={shifts}
            staffList={staffList}
            from={loadFrom}
            to={loadTo}
            salesPopupId={unit.staffRole === 'cashier' && !isAllPopups(unit) ? unit.popupId : null}
          />
        )}

        {!isLoading && realPopupId != null && shifts.length === 0 && (
          <div className="mb-3 flex items-center gap-3 rounded-xl border border-hairline bg-canvas-soft px-3 py-2.5">
            <p className="m-0 flex-1 text-[12px] text-ink-muted break-keep">근무 파트가 아직 없어요. 시간대를 먼저 만들면 사람을 넣을 수 있어요.</p>
            <button type="button" onClick={() => setShowShiftManage(true)} className="shrink-0 px-3 py-2 md:py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer hover:bg-primary-800 transition">
              파트 만들기
            </button>
          </div>
        )}

        {isLoading ? (
          viewMode === 'week' ? <MatrixSkeleton /> : <CalendarGridSkeleton />
        ) : viewMode === 'week' && weekStart ? (
          <WeekMatrix
            weekStart={weekStart}
            todayStr={todayStr}
            shifts={visibleShifts}
            staffList={unitStaff}
            getDayTint={getDayTint}
            getAssigned={getAssigned}
            getShiftLabel={getShiftLabel}
            violations={violations}
            getClosedLabel={getClosedLabel}
            selectedDate={selectedDate}
            onDateClick={ds => setSelectedDate(prev => (prev === ds ? null : ds))}
          />
        ) : (
          <MonthGrid
            gridDates={gridDates}
            showMonthOnBoundary={isPeriod}
            todayStr={todayStr}
            selectedDate={selectedDate}
            shifts={visibleShifts}
            getAssigned={getAssigned}
            getRequired={getRequired}
            getShiftLabel={getShiftLabel}
            getDayTint={getDayTint}
            violationDates={violationDates}
            getClosedLabel={getClosedLabel}
            onSelectDate={setSelectedDate}
            onDropStaff={handleDropStaff}
          />
        )}

        <StaffTotalsPanel staffList={unitStaff} shifts={visibleShifts} assignments={visibleAssignments} isLoading={isLoading} />
      </div>

      {/* ── 날짜 상세 패널 ── */}
      {selectedDate && (
        <DayPanel
          getShiftOn={getShiftOn}
          dateStr={selectedDate}
          shifts={visibleShifts}
          staffList={unitStaff}
          otherStaff={otherStaff}
          getOtherWork={getOtherWork}
          onPrevDay={selectedDate > loadFrom ? () => setSelectedDate(addDays(selectedDate, -1)) : null}
          onNextDay={selectedDate < loadTo ? () => setSelectedDate(addDays(selectedDate, 1)) : null}
          overrides={overrides}
          violations={violations}
          getAssigned={getAssigned}
          getRequired={getRequired}
          getShiftLabel={getShiftLabel}
          getWeeklyDayCount={getWeeklyDayCount}
          onAdd={handleAdd}
          onRemove={handleRemove}
          onTimeChange={handleTimeChange}
          onBreakChange={handleBreakChange}
          onRequirementChange={handleRequirementChange}
          onRequirementReset={handleRequirementReset}
          closedReason={closablePopupId != null ? closedDayReason(closedDays, closablePopupId, selectedDate) : undefined}
          onToggleClosed={closablePopupId != null ? () => handleToggleClosedDay(selectedDate, closablePopupId) : null}
          onClearDay={isAllPopups(unit) ? null : () => setConfirmAction('clearDay')}
          onClose={() => setSelectedDate(null)}
        />
      )}

      {showShiftManage && (
        <ShiftManageModal
          unit={unit}
          unitLabel={unitLabel}
          shifts={shifts}
          onShiftsChange={setShifts}
          onClose={() => setShowShiftManage(false)}
          popupPeriod={periodLocked ? period : null}
        />
      )}

      {showBulkEdit && (
        <BulkEditModal
          context={{ unit, unitLabel, shifts: visibleShifts, staffList: unitStaff, assignments, todayStr }}
          range={{ defaultFrom: targetFrom, defaultTo: targetTo, monthStart: loadFrom, monthEnd: loadTo }}
          onApplied={loadRange}
          onUndoable={offerUndo}
          onClose={() => setShowBulkEdit(false)}
        />
      )}
    </div>
    {dropTarget && (
      <ShiftPickerPopover
        dateStr={dropTarget.dateStr}
        x={dropTarget.x}
        y={dropTarget.y}
        shifts={visibleShifts}
        getShiftLabel={getShiftLabel}
        onPick={shiftId => { handleAdd(dropTarget.dateStr, shiftId, dropTarget.staffId); setDropTarget(null); }}
        onClose={() => setDropTarget(null)}
      />
    )}
    {undoState && (
      <UndoToast label={undoState.label} onUndo={handleUndo} onDismiss={dismissUndo} />
    )}
    <ConfirmDialog
      open={confirmDialogProps != null}
      title={confirmDialogProps?.title ?? ''}
      description={confirmDialogProps?.description}
      confirmLabel={confirmDialogProps?.confirmLabel ?? '확인'}
      danger={confirmDialogProps?.danger ?? false}
      onConfirm={() => confirmDialogProps?.onConfirm()}
      onClose={() => setConfirmAction(null)}
    />
    </>
  );
}
