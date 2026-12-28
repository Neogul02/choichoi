'use client';

import { shiftCopyLine, assignmentCopyLine } from '@/lib/roster/copyText';
import { useEffect, useRef, useState } from 'react';
import TimeOfDayField from '@/components/TimeOfDayField';
import { formatTimeRange, crossesMidnight, shiftRawMinutes, minutesToHours, resolveBreakMinutes } from '@/lib/workhours';
import { formatBreakMinutes } from '@/lib/utils';
import { showMsg } from '@/lib/toast';
import type { StaffProfile, RosterShift, RosterAssignment } from '@/types/database';
import { DAY_NAMES, checkStaffAvailability, shiftTextColor } from '../constants';
import { isShiftActiveOn, toMinutes, MIN_REST_MINUTES } from '@/lib/staffing';
import { prevDate, dayOfWeek } from '@/lib/date';
import StaffAddPicker from './StaffAddPicker';

interface Props {
  dateStr: string;
  shifts: RosterShift[];
  staffList: StaffProfile[];
  /** 이 팝업에 아직 없는 캐셔 — 후보 아래쪽에 따로 보여 준다 */
  otherStaff?: StaffProfile[];
  /** 그날 다른 팝업에 이미 근무가 있으면 그 팝업 이름 */
  getOtherWork?: (staffId: number, d: string) => string | null;
  /** 앞뒤 날로 넘기기 — 보고 있는 달력 밖이면 null */
  onPrevDay: (() => void) | null;
  onNextDay: (() => void) | null;
  overrides: Record<string, number>;
  violations: Map<number, string[]>;
  getAssigned: (d: string, shiftId: number) => RosterAssignment[];
  getRequired: (d: string, s: RosterShift) => number;
  getShiftLabel: (shift: RosterShift) => string;
  getWeeklyDayCount: (staffId: number, d: string) => number;
  onAdd: (d: string, shiftId: number, staffId: number) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onTimeChange: (id: number, start: string | null, end: string | null) => Promise<void>;
  /** null이면 기본 휴게시간(1시간), 값이 있으면 이 근무일만 그 값으로 오버라이드(0=휴게 미포함) */
  onBreakChange: (id: number, breakMinutes: number | null) => Promise<void>;
  onRequirementChange: (d: string, shiftId: number, required: number) => Promise<void>;
  onRequirementReset: (d: string, shiftId: number) => Promise<void>;
  /** 휴무일이면 사유(사유 미입력은 null), 휴무일이 아니면 undefined */
  closedReason: string | null | undefined;
  /** 휴무일 토글 — 주방·캐셔 "전체" 보기처럼 대상 팝업이 하나로 정해지지 않으면 null */
  onToggleClosed: (() => void) | null;
  /** 이 날 배정 전체 삭제 — 휴무로 지정한 날에 남은 배정을 한 번에 치우는 용도. 불가한 단위에서는 null */
  onClearDay: (() => void) | null;
  onClose: () => void;
  /** 그 날 기준 파트(주말이면 주말 시간이 들어간 사본) — 없으면 파트 그대로 */
  getShiftOn?: (d: string, shift: RosterShift) => RosterShift;
}

/** 날짜 상세 패널 — 파트별 배정 조회/추가/삭제, 개별 시간 수정, 요구 인원 조정, 근무 안내 복사 */
export default function DayPanel({
  dateStr, shifts: rawShifts, staffList, otherStaff = [], getOtherWork, onPrevDay, onNextDay, overrides, violations,
  getAssigned, getRequired, getShiftLabel, getWeeklyDayCount, onAdd, onRemove, onTimeChange, onBreakChange,
  onRequirementChange, onRequirementReset, closedReason, onToggleClosed, onClearDay, onClose, getShiftOn,
}: Props) {
  // 이 패널의 파트 시간은 모두 "그 날" 기준 — 주말에는 파트의 주말 시간이 기본값이 된다
  // 그날 활성 기간이 아닌 파트는 숨긴다(팝업 기간 밖 근무는 급여에 안 잡힌다). 이미 배정이 있으면 지울 수 있게 남긴다
  const shifts = rawShifts
    .filter(s => isShiftActiveOn(s, dateStr) || getAssigned(dateStr, s.id).length > 0)
    .map(s => getShiftOn?.(dateStr, s) ?? s);
  const day = dayOfWeek(dateStr);
  const isClosed = closedReason !== undefined;
  // 휴무일인데 배정이 남아 있으면 그 사람은 급여가 계산된다 — 휴무 지정이 배정을 자동으로 지우지
  // 않기 때문이다(급여는 배정 행이 기준). 그래서 건수를 눈에 보이게 띄우고 치우는 버튼을 붙인다.
  const assignedCount = shifts.reduce((sum, s) => sum + getAssigned(dateStr, s.id).length, 0);

  const [editingTimeId, setEditingTimeId] = useState<number | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [copying, setCopying] = useState(false);
  // 날짜 선택/변경 시 패널로 포커스 이동 — 키보드·스크린리더 사용자에게 열림을 알림
  // lg 미만에서는 패널이 달력 아래에 렌더되어 열린 걸 모를 수 있으므로 화면 안으로 스크롤
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
    if (!window.matchMedia('(min-width: 1024px)').matches) {
      panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [dateStr]);

  // Escape — 시간 편집 중이면 편집 취소, 아니면 패널 닫기
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (editingTimeId !== null) setEditingTimeId(null);
      else onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, editingTimeId]);

  // 배정 후보: 퇴사 제외. 이 팝업 직원이 먼저, 다른 팝업 직원은 그 아래
  const selectableStaff = [
    ...staffList.map(staff => ({ staff, other: false })),
    ...otherStaff.map(staff => ({ staff, other: true })),
  ].filter(({ staff }) => staff.status !== 'inactive');

  const handleCopy = async () => {
    setCopying(true);
    try {
      const m = Number(dateStr.slice(5, 7));
      const dd = Number(dateStr.slice(8));
      const dateLabel = `${m}월 ${dd}일(${DAY_NAMES[day]})`;

      const lines: string[] = [`📋 ${dateLabel} 근무 안내`, ''];
      // 휴무는 배정과 별개로 먼저 적는다 — 받는 사람이 "배정을 빠뜨린 날"로 오해하지 않게
      if (isClosed) lines.push(`휴무${closedReason ? ` · ${closedReason}` : ''}`, '');
      let hasAny = false;

      for (const shift of shifts) {
        const assigned = getAssigned(dateStr, shift.id);
        if (assigned.length === 0) continue;
        hasAny = true;
        // 파트 줄에 기본 휴게, 이름 옆에는 파트와 다른 시간·휴게만 — 받는 사람이 쉬는 시간까지 한 번에 알도록
        lines.push(shiftCopyLine(getShiftLabel(shift), shift));
        for (const a of assigned) lines.push(assignmentCopyLine(a, shift));
        lines.push('');
      }

      if (!hasAny) {
        await navigator.clipboard.writeText(
          isClosed
            ? lines.join('\n').trimEnd()
            : `📋 ${dateLabel} 근무 안내\n\n배정된 근무자가 없습니다.`,
        );
      } else {
        await navigator.clipboard.writeText(lines.join('\n').trimEnd());
      }
      showMsg('클립보드에 복사됐습니다!');
    } catch {
      showMsg('복사 실패 — 브라우저 권한을 확인해주세요.');
    } finally {
      setCopying(false);
    }
  };

  const prevDay = prevDate(dateStr);
  const prevDayEnds = new Map<number, string>(); // staff_id → 전날 퇴근 시간
  for (const sh of shifts) {
    for (const a of getAssigned(prevDay, sh.id)) {
      prevDayEnds.set(a.staff_id, a.end_time ?? sh.end_time);
    }
  }

  const navBtn = 'w-10 h-10 md:w-7 md:h-7 flex items-center justify-center rounded-lg border-none bg-transparent text-ink-muted text-lg font-bold cursor-pointer hover:bg-canvas-soft disabled:opacity-25 disabled:cursor-default';

  return (
    <div ref={panelRef} tabIndex={-1} className="w-full lg:w-[340px] shrink-0 bg-canvas rounded-2xl p-4 shadow-level-1 border border-hairline focus:outline-none">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-1 -ml-1.5">
        <button type="button" onClick={onPrevDay ?? undefined} disabled={!onPrevDay} aria-label="이전 날" className={navBtn}>‹</button>
        <h3 className="m-0 text-[15px] font-extrabold whitespace-nowrap">
          {Number(dateStr.slice(5, 7))}월 {Number(dateStr.slice(8))}일
          <span className={`ml-1 ${day === 0 ? 'text-red-400' : day === 6 ? 'text-blue-400' : 'text-ink-muted'}`}>({DAY_NAMES[day]})</span>
        </h3>
        <button type="button" onClick={onNextDay ?? undefined} disabled={!onNextDay} aria-label="다음 날" className={navBtn}>›</button>
        </div>
        <div className="flex items-center gap-2">
          {onToggleClosed && (
            <button
              onClick={onToggleClosed}
              title={isClosed ? '휴무 해제 — 다시 영업하는 날로 되돌립니다' : '이 날을 휴무일로 지정합니다 (배정은 지워지지 않습니다)'}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition ${
                isClosed
                  ? 'bg-ink/5 border-hairline text-ink-secondary hover:bg-ink/10'
                  : 'bg-canvas-soft border-hairline text-ink-muted hover:bg-primary-50 hover:border-primary-300 hover:text-primary-700'
              }`}
            >
              {isClosed ? '휴무 해제' : '휴무일 지정'}
            </button>
          )}
          <button
            onClick={handleCopy}
            disabled={copying}
            className="px-2.5 py-1 rounded-lg bg-canvas-soft border border-hairline text-[11px] font-semibold text-ink-muted cursor-pointer hover:bg-primary-50 hover:border-primary-300 hover:text-primary-700 transition disabled:opacity-50"
          >
            {copying ? '복사 중…' : '복사'}
          </button>
          <button onClick={onClose} aria-label="날짜 상세 닫기" className="bg-transparent border-none text-ink-faint text-lg cursor-pointer leading-none hover:text-ink transition">×</button>
        </div>
      </div>

      {isClosed && (
        <div className="mb-3 rounded-xl border border-hairline bg-canvas-soft px-3 py-2">
          <p className="m-0 text-[12px] font-bold text-ink-secondary">
            휴무일{closedReason ? ` · ${closedReason}` : ''}
          </p>
          <p className="m-0 mt-0.5 text-[11px] text-ink-muted leading-snug">
            {assignedCount === 0
              ? '영업하지 않는 날입니다. 요구 인원은 0으로 보고, 일괄 배정·지난주 복사에서도 제외됩니다.'
              : `배정 ${assignedCount}건이 남아 있습니다 — 급여는 배정 기준이라 휴무 지정만으로는 지워지지 않습니다.`}
          </p>
          {assignedCount > 0 && onClearDay && (
            <button
              onClick={onClearDay}
              className="mt-1.5 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-600 cursor-pointer hover:bg-rose-100 transition"
            >
              이 날 배정 {assignedCount}건 삭제
            </button>
          )}
        </div>
      )}

      {shifts.length === 0 && (
        <p className="m-0 py-4 text-center text-[12px] text-ink-muted break-keep">
          {rawShifts.length === 0 ? '근무 파트가 아직 없어요. 파트 관리에서 먼저 만들어 주세요.' : '이 날 운영하는 파트가 없어요. 팝업 기간 밖이거나 파트 기간이 끝났어요.'}
        </p>
      )}
      {shifts.map((shift) => {
        const shiftIdx = rawShifts.findIndex(s => s.id === shift.id);
        const assigned = getAssigned(dateStr, shift.id);
        const required = getRequired(dateStr, shift);
        const hasOverride = overrides[`${dateStr}|${shift.id}`] !== undefined;
        const candidates = selectableStaff
          .filter(({ staff }) => !assigned.some(a => a.staff_id === staff.id))
          .map(({ staff: s, other }) => {
            const { reasons } = checkStaffAvailability(s, dateStr, shift);
            if (s.max_days_per_week != null && getWeeklyDayCount(s.id, dateStr) >= s.max_days_per_week) {
              reasons.push(`주 ${s.max_days_per_week}일 도달`);
            }
            const prevEnd = prevDayEnds.get(s.id);
            if (prevEnd && toMinutes(shift.start_time) + 24 * 60 - toMinutes(prevEnd) < MIN_REST_MINUTES) {
              reasons.push('전날 야간 근무 (9h 미만 휴식)');
            }
            const elsewhere = getOtherWork?.(s.id, dateStr);
            if (elsewhere) reasons.push(`그날 ${elsewhere} 근무`);
            return { staff: s, other, avail: { ok: reasons.length === 0, reasons } };
          })
          // 가능한 사람 먼저
          .sort((a, b) => Number(a.other) - Number(b.other) || Number(b.avail.ok) - Number(a.avail.ok));

        return (
          <div key={shift.id} className="mb-3 last:mb-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className={`text-[12px] font-extrabold ${shiftTextColor(shiftIdx)}`}>
                {getShiftLabel(shift)} <span className="text-ink-faint font-semibold">{formatTimeRange(shift.start_time, shift.end_time)}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => onRequirementChange(dateStr, shift.id, Math.max(0, required - 1))}
                  aria-label={`${getShiftLabel(shift)} 필요 인원 줄이기`}
                  className="w-10 h-10 md:w-5 md:h-5 rounded bg-canvas-soft border border-hairline cursor-pointer text-[14px] md:text-[11px] font-bold text-ink-muted hover:border-primary-400 transition leading-none"
                >
                  −
                </button>
                <span className={`text-[11px] font-bold ${assigned.length >= required ? 'text-emerald-600' : 'text-rose-500'}`}>
                  {assigned.length}/{required}
                </span>
                <button
                  onClick={() => onRequirementChange(dateStr, shift.id, required + 1)}
                  aria-label={`${getShiftLabel(shift)} 필요 인원 늘리기`}
                  className="w-10 h-10 md:w-5 md:h-5 rounded bg-canvas-soft border border-hairline cursor-pointer text-[14px] md:text-[11px] font-bold text-ink-muted hover:border-primary-400 transition leading-none"
                >
                  +
                </button>
                {hasOverride && (
                  <button
                    onClick={() => onRequirementReset(dateStr, shift.id)}
                    title="기본 인원으로 되돌리기"
                    className="text-[11px] text-primary-600 font-bold bg-transparent border-none cursor-pointer hover:text-primary-800 transition"
                  >
                    기본값
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              {assigned.map(a => (
                <div key={a.id} className="flex items-center gap-1.5 bg-canvas-soft rounded-lg px-2.5 py-1.5">
                  {editingTimeId === a.id ? (
                    (() => {
                      const saveTimeEdit = async () => { await onTimeChange(a.id, editStart || null, editEnd || null); setEditingTimeId(null); };
                      return (
                        <>
                          <TimeOfDayField value={editStart} onChange={setEditStart} ariaLabel="시작" className="shrink-0" />
                          <span className="text-ink-faint text-[11px]">~</span>
                          <TimeOfDayField value={editEnd} onChange={setEditEnd} ariaLabel="종료" className="shrink-0" />
                          <span
                            title={crossesMidnight(editStart, editEnd) ? '자정을 넘겨 다음 날 끝나는 근무' : undefined}
                            className="shrink-0 text-[11px] text-ink-faint whitespace-nowrap tabular-nums"
                          >
                            {minutesToHours(shiftRawMinutes(editStart, editEnd))}h{crossesMidnight(editStart, editEnd) && ' 익일'}
                          </span>
                          <button
                            onClick={saveTimeEdit}
                            className="shrink-0 text-[11px] font-bold text-white bg-primary-700 border-none rounded px-1.5 py-1 cursor-pointer hover:bg-primary-800 transition"
                          >
                            저장
                          </button>
                        </>
                      );
                    })()
                  ) : (
                    <>
                      <span className="text-[12px] font-bold text-ink flex-1 min-w-0 truncate">
                        {a.staff_profiles?.name ?? `#${a.staff_id}`}
                        {violations.get(a.id) && (
                          <span className="ml-1 text-[11px]" title={violations.get(a.id)!.join(', ')}>⚠️</span>
                        )}
                      </span>
                      <button
                        onClick={() => {
                          setEditingTimeId(a.id);
                          setEditStart(a.start_time ?? shift.start_time);
                          setEditEnd(a.end_time ?? shift.end_time);
                        }}
                        title="시간 수정"
                        className={`text-[11px] bg-transparent border-none cursor-pointer transition ${a.start_time ? 'text-primary-700 font-bold' : 'text-ink-faint hover:text-primary-700'}`}
                      >
                        {a.start_time && a.end_time ? formatTimeRange(a.start_time, a.end_time) : '기본시간'}
                      </button>
                      <button
                        // 휴게 미포함(0) ↔ 파트 기준 휴게 사이를 토글한다. 예전에는 null을 저장해
                        // "파트 값을 빌려 쓰는" 상태로 되돌렸는데, 그러면 파트를 수정·삭제했을 때
                        // 이미 지난 근무일의 급여까지 같이 바뀌었다 — 항상 확정값을 기록한다.
                        onClick={() => onBreakChange(a.id, a.break_minutes === 0 ? resolveBreakMinutes(null, shift.break_minutes) : 0)}
                        title="휴게시간 포함 여부 (클릭해서 전환)"
                        className={`shrink-0 text-[11px] bg-transparent border-none cursor-pointer transition whitespace-nowrap ${
                          a.break_minutes === 0 ? 'text-rose-500 font-bold' : a.break_minutes != null ? 'text-primary-700 font-bold' : 'text-ink-faint hover:text-primary-700'
                        }`}
                      >
                        {a.break_minutes === 0 ? '휴게 미포함' : a.break_minutes != null ? `휴게 ${a.break_minutes}분` : `휴게 ${formatBreakMinutes(resolveBreakMinutes(null, shift.break_minutes))}`}
                      </button>
                      <button
                        onClick={() => onRemove(a.id)}
                        aria-label={`${a.staff_profiles?.name ?? `#${a.staff_id}`} 배정 삭제`}
                        className="shrink-0 w-10 h-10 md:w-auto md:h-auto flex items-center justify-center bg-transparent border-none text-ink-faint cursor-pointer text-[16px] md:text-[13px] leading-none hover:text-rose-500 transition"
                      >
                        ×
                      </button>
                    </>
                  )}
                </div>
              ))}

              {/* 인원 추가 — 이름 검색 가능한 선택기 (후보 많을 때 네이티브 select보다 찾기 쉬움) */}
              <StaffAddPicker
                candidates={candidates}
                onPick={staffId => onAdd(dateStr, shift.id, staffId)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
