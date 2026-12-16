'use client';

import { syncRangeEnd, syncRangeStart } from '@/lib/date';

import { useRef, useState } from 'react';
import TimeOfDayField from '@/components/TimeOfDayField';
import { formatTimeRange, crossesMidnight, shiftRawMinutes, minutesToHours, shiftPaidHours, DEFAULT_BREAK_MINUTES } from '@/lib/workhours';
import { createPortal } from 'react-dom';
import { showMsg } from '@/lib/toast';
import { formatBreakMinutes } from '@/lib/utils';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useModalKeyboard } from '@/lib/useModalKeyboard';
import ConfirmDialog from '@/components/ConfirmDialog';
import ShiftImportPanel from './ShiftImportPanel';
import ShiftSuggestPanel from './ShiftSuggestPanel';
import { isAllPopups, hasWeekendTimes, shiftTimesOn } from '@/lib/roster/query-helpers';
import { createRosterShift, updateRosterShift, deleteRosterShift, updateRosterShiftOrder } from '@/app/actions/roster';
import type { RosterUnit, RosterShiftInput } from '@/app/actions/roster';
import type { RosterShift } from '@/types/database';

interface Props {
  unit: RosterUnit;
  unitLabel: string;
  shifts: RosterShift[];
  onShiftsChange: (shifts: RosterShift[]) => void;
  onClose: () => void;
  /** 캐셔 개별 팝업 보기일 때 그 팝업 운영 기간 — 활성 기간이 비어 있으면 이 값으로 미리 채운다 */
  popupPeriod?: { from: string; to: string } | null;
}

const EMPTY_FORM: RosterShiftInput = { name: '', start_time: '09:00', end_time: '18:00', weekday_required: 1, weekend_required: 1, active_from: null, active_to: null, break_minutes: 0 };

export default function ShiftManageModal({ unit, unitLabel, shifts, onShiftsChange, onClose, popupPeriod = null }: Props) {
  useBodyScrollLock();
  const [editingId, setEditingId] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState<RosterShiftInput>(EMPTY_FORM);
  const [isBusy, setIsBusy] = useState(false);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RosterShift | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  // 파트 제안은 실제 단위(주방·개별 팝업)에서만 — 전체 보기는 새 파트를 만들 수 없다
  const canSuggest = !isAllPopups(unit);
  // 다른 팝업 파트 불러오기는 캐셔 개별 팝업 보기에서만 — 주방·전체 보기는 대상 팝업이 없다
  const canImport = unit.staffRole === 'cashier' && unit.popupId != null && !isAllPopups(unit);
  const panelRef = useRef<HTMLDivElement>(null);

  useModalKeyboard({
    active: !deleteTarget,
    onClose,
    containerRef: panelRef,
  });

  const startEdit = (shift: RosterShift) => {
    setEditingId(shift.id);
    setForm({
      name: shift.name,
      start_time: shift.start_time,
      end_time: shift.end_time,
      weekday_required: shift.weekday_required,
      weekend_required: shift.weekend_required,
      // 활성 기간이 비어 있던 파트는 팝업 기간으로 미리 채운다 — 지우면 다시 '제한 없음'
      active_from: shift.active_from ?? (shift.active_to ? null : popupPeriod?.from ?? null),
      active_to: shift.active_to ?? (shift.active_from ? null : popupPeriod?.to ?? null),
      break_minutes: shift.break_minutes,
      weekend_start_time: shift.weekend_start_time ?? null,
      weekend_end_time: shift.weekend_end_time ?? null,
      weekend_break_minutes: shift.weekend_break_minutes ?? null,
    });
  };

  const handleSave = async () => {
    if (!form.name.trim()) { showMsg('파트 이름을 입력하세요'); return; }
    setIsBusy(true);
    if (editingId === 'new') {
      const r = await createRosterShift(unit, form);
      if (r.success && r.data) { onShiftsChange([...shifts, r.data]); setEditingId(null); showMsg(`${r.data.name} 파트 추가됨`); }
      else showMsg(`오류: ${r.error}`);
    } else if (typeof editingId === 'number') {
      const r = await updateRosterShift(editingId, form);
      if (r.success && r.data) { onShiftsChange(shifts.map(s => s.id === editingId ? r.data! : s)); setEditingId(null); }
      else showMsg(`오류: ${r.error}`);
    }
    setIsBusy(false);
  };

  const handleDelete = (shift: RosterShift) => {
    setDeleteTarget(shift);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const shift = deleteTarget;
    setDeleteTarget(null);
    setIsBusy(true);
    const r = await deleteRosterShift(shift.id);
    setIsBusy(false);
    if (r.success) { onShiftsChange(shifts.filter(s => s.id !== shift.id)); showMsg('삭제되었습니다'); }
    else showMsg(`오류: ${r.error}`);
  };

  // draggedId를 toIdx 위치로 옮기고 서버에 반영 — 드래그 드롭과 ↑↓ 버튼(모바일 폴백) 양쪽에서 공유
  const reorderShift = async (draggedId: number, toIdx: number) => {
    const ids = shifts.map(s => s.id);
    const fromIdx = ids.indexOf(draggedId);
    if (fromIdx === -1 || toIdx < 0 || toIdx >= ids.length || fromIdx === toIdx) return;
    const newOrder = [...ids];
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, draggedId);
    const currentOrders = ids.map(id => shifts.find(s => s.id === id)!.sort_order);
    const updates = newOrder.map((id, i) => ({ id, sort_order: currentOrders[i] }));
    const orderMap = new Map(updates.map(u => [u.id, u.sort_order]));
    const reordered = newOrder.map(id => ({ ...shifts.find(s => s.id === id)!, sort_order: orderMap.get(id)! }));
    onShiftsChange(reordered);
    await updateRosterShiftOrder(updates);
  };

  const handleDrop = async (targetId: number) => {
    if (!draggingId || draggingId === targetId) { setDraggingId(null); setDragOverId(null); return; }
    const toIdx = shifts.map(s => s.id).indexOf(targetId);
    setDraggingId(null);
    setDragOverId(null);
    await reorderShift(draggingId, toIdx);
  };

  // HTML5 드래그앤드롭은 터치스크린에서 동작하지 않아 모바일에서 순서 변경이 불가능했다 — ↑↓ 버튼으로 대체 수단 제공
  const moveShift = (id: number, dir: -1 | 1) => {
    const fromIdx = shifts.map(s => s.id).indexOf(id);
    reorderShift(id, fromIdx + dir);
  };

  const weekendOn = Boolean(form.weekend_start_time && form.weekend_end_time);
  const inputCls = 'px-2 py-1.5 border border-hairline rounded-lg text-[13px] bg-canvas focus:outline-none focus:border-primary-700';
  const labelCls = 'text-[10px] font-semibold text-ink-muted';

  const editForm = (
    <form onSubmit={e => { e.preventDefault(); handleSave(); }} className="flex flex-col gap-2 bg-primary-50/40 border border-primary-200 rounded-lg p-3">
      <div className="flex flex-col gap-1">
        <label className={labelCls}>파트 이름</label>
        <input
          value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
          placeholder="예: 과일손질, 배송" autoFocus className={`${inputCls} w-full`}
        />
      </div>
      {/* 시간대는 오전/오후로 나누지 않고 00:00~24:00 한 축에서 고른다 — 24:00(하루의 끝)과 야간 근무 모두 표현 가능 */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 flex-wrap">
          <label className={`${labelCls} w-10 shrink-0`}>시간</label>
          <TimeOfDayField value={form.start_time} onChange={v => setForm(f => ({ ...f, start_time: v }))} ariaLabel="시작" />
          <span className="text-ink-faint text-[12px]">~</span>
          <TimeOfDayField value={form.end_time} onChange={v => setForm(f => ({ ...f, end_time: v }))} ariaLabel="종료" />
          <button
            type="button"
            onClick={() => setForm(f => ({ ...f, start_time: '00:00', end_time: '24:00' }))}
            className="px-2 py-1 rounded-lg border border-hairline bg-canvas text-[10px] font-semibold text-ink-muted cursor-pointer hover:bg-canvas-soft transition"
          >
            종일
          </button>
        </div>
        <p className="m-0 ml-12 text-[10px] text-ink-faint">
          {formatTimeRange(form.start_time, form.end_time)}
          {' · 근무 '}{minutesToHours(shiftRawMinutes(form.start_time, form.end_time))}h
          {' · 실근무 '}{shiftPaidHours(form)}h
          {form.break_minutes > 0 ? '' : ` (기본 휴게 ${formatBreakMinutes(DEFAULT_BREAK_MINUTES)} 제외)`}
          {crossesMidnight(form.start_time, form.end_time) && ' · 자정을 넘겨 다음 날 끝납니다'}
        </p>
      </div>
      {/* 주말(팝업 설정 요일·공휴일) 시간 — 켜면 그날 배정에 이 시간이 자동으로 들어간다 */}
      <div className="flex flex-col gap-1">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox" checked={weekendOn} className="accent-primary-700"
            onChange={e => setForm(f => e.target.checked
              ? { ...f, weekend_start_time: f.start_time, weekend_end_time: f.end_time, weekend_break_minutes: f.break_minutes }
              : { ...f, weekend_start_time: null, weekend_end_time: null, weekend_break_minutes: null })}
          />
          <span className={labelCls}>주말 시간 다르게</span>
        </label>
        {weekendOn && (
          <div className="flex flex-col gap-1 pl-5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`${labelCls} w-8 shrink-0`}>주말</span>
              <TimeOfDayField value={form.weekend_start_time!} onChange={v => setForm(f => ({ ...f, weekend_start_time: v }))} ariaLabel="주말 시작" />
              <span className="text-ink-faint text-[12px]">~</span>
              <TimeOfDayField value={form.weekend_end_time!} onChange={v => setForm(f => ({ ...f, weekend_end_time: v }))} ariaLabel="주말 종료" />
            </div>
            <div className="flex items-center gap-1.5">
              <label className={labelCls}>주말 휴게(분)</label>
              <input
                type="number" inputMode="numeric" min={0} step={5} value={form.weekend_break_minutes ?? 0}
                onChange={e => setForm(f => ({ ...f, weekend_break_minutes: Math.max(0, Number(e.target.value)) }))}
                className={`${inputCls} w-16 text-center`}
              />
              <span className="text-[10px] text-ink-faint">
                실근무 {shiftPaidHours({ start_time: form.weekend_start_time!, end_time: form.weekend_end_time!, break_minutes: form.weekend_break_minutes ?? 0 })}h
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <label className={labelCls}>휴게시간(분)</label>
        <input
          type="number" inputMode="numeric" min={0} step={5} value={form.break_minutes}
          onChange={e => setForm(f => ({ ...f, break_minutes: Math.max(0, Number(e.target.value)) }))}
          className={`${inputCls} w-16 text-center`}
        />
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <label className={labelCls}>평일 인원</label>
          <input
            type="number" inputMode="numeric" min={0} value={form.weekday_required}
            onChange={e => setForm(f => ({ ...f, weekday_required: Math.max(0, Number(e.target.value)) }))}
            className={`${inputCls} w-14 text-center`}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <label className={labelCls}>주말 인원</label>
          <input
            type="number" inputMode="numeric" min={0} value={form.weekend_required}
            onChange={e => setForm(f => ({ ...f, weekend_required: Math.max(0, Number(e.target.value)) }))}
            className={`${inputCls} w-14 text-center`}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className={labelCls}>활성 기간 <span className="font-normal text-ink-faint">({popupPeriod ? '기본은 팝업 기간 · ' : ''}비워두면 제한 없음)</span></label>
        <div className="flex items-center gap-1.5">
          <input
            type="date" value={form.active_from ?? ''}
            onChange={e => { const v = e.target.value; setForm(f => ({ ...f, active_from: v || null, active_to: syncRangeEnd(v, f.active_to ?? '') || null })); }}
            className={`${inputCls} flex-1`}
          />
          <span className="text-ink-faint text-[12px] shrink-0">~</span>
          <input
            type="date" value={form.active_to ?? ''}
            onChange={e => { const v = e.target.value; setForm(f => ({ ...f, active_to: v || null, active_from: syncRangeStart(f.active_from ?? '', v) || null })); }}
            className={`${inputCls} flex-1`}
          />
        </div>
      </div>
      <div className="flex gap-1.5 mt-0.5">
        <button
          type="button" onClick={() => setEditingId(null)} disabled={isBusy}
          className="flex-1 py-1.5 rounded-lg border border-hairline bg-canvas text-ink-muted text-[12px] font-semibold cursor-pointer hover:bg-canvas-soft transition disabled:opacity-60"
        >
          취소
        </button>
        <button
          type="submit" disabled={isBusy || !form.name.trim()}
          className="flex-1 py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer hover:bg-primary-800 transition disabled:opacity-60"
        >
          {isBusy ? '저장 중…' : '저장'}
        </button>
      </div>
    </form>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
    >
      <div ref={panelRef} className="bg-canvas w-full max-w-[420px] max-h-[85vh] overflow-y-auto rounded-xl shadow-level-2 border border-hairline p-5 [scrollbar-width:thin]">
        <div className="flex items-center justify-between mb-1">
          <h3 className="m-0 text-[16px] font-bold text-ink">파트 관리</h3>
          <button type="button" onClick={onClose} aria-label="파트 관리 닫기" className="bg-transparent border-none text-ink-faint text-lg cursor-pointer leading-none hover:text-ink transition">×</button>
        </div>
        <p className="m-0 mb-4 text-[12px] text-ink-muted">{unitLabel} · 드래그하거나 ↑↓ 버튼으로 순서 변경</p>

        <div className="flex flex-col gap-2">
          {shifts.map((shift, idx) => (
            editingId === shift.id ? (
              <div key={shift.id}>{editForm}</div>
            ) : (
              <div
                key={shift.id}
                draggable
                onDragStart={e => { e.stopPropagation(); setDraggingId(shift.id); }}
                onDragOver={e => { e.preventDefault(); e.stopPropagation(); setDragOverId(shift.id); }}
                onDragEnd={() => { setDraggingId(null); setDragOverId(null); }}
                onDrop={e => { e.preventDefault(); e.stopPropagation(); handleDrop(shift.id); }}
                className={`flex items-center gap-2 rounded-lg px-3 py-2.5 transition ${
                  dragOverId === shift.id
                    ? 'bg-primary-50 outline outline-2 outline-primary-400 outline-offset-[-1px]'
                    : 'bg-canvas-soft'
                } ${draggingId === shift.id ? 'opacity-40' : ''}`}
              >
                <span className="text-ink-faint text-[13px] select-none cursor-grab shrink-0 hidden md:inline">⋮⋮</span>
                <div className="flex flex-col shrink-0 -my-1">
                  <button
                    type="button" onClick={() => moveShift(shift.id, -1)} disabled={idx === 0}
                    aria-label={`${shift.name} 위로 이동`}
                    className="w-7 h-6 flex items-center justify-center bg-transparent border-none text-ink-faint cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed hover:text-primary-700 transition"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6"/></svg>
                  </button>
                  <button
                    type="button" onClick={() => moveShift(shift.id, 1)} disabled={idx === shifts.length - 1}
                    aria-label={`${shift.name} 아래로 이동`}
                    className="w-7 h-6 flex items-center justify-center bg-transparent border-none text-ink-faint cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed hover:text-primary-700 transition"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6"/></svg>
                  </button>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="m-0 text-[13px] font-bold text-ink truncate">{shift.name}</p>
                    <span className="shrink-0 px-1.5 py-px rounded bg-primary-50 text-[10px] font-bold text-primary-700" title="휴게시간을 뺀 유급 근무시간">실근무 {shiftPaidHours(shift)}h</span>
                  </div>
                  <p className="m-0 text-[11px] text-ink-muted">
                    {formatTimeRange(shift.start_time, shift.end_time)}
                    {shift.break_minutes > 0 && ` · 휴게 ${formatBreakMinutes(shift.break_minutes)}`}
                    {' '}· 평일 {shift.weekday_required}명 · 주말 {shift.weekend_required}명
                  </p>
                  {hasWeekendTimes(shift) && (
                    <p className="m-0 text-[11px] text-ink-muted">
                      주말 {formatTimeRange(shift.weekend_start_time!, shift.weekend_end_time!)}
                      {' '}· 실근무 {shiftPaidHours(shiftTimesOn(shift, true))}h
                    </p>
                  )}
                  {(shift.active_from || shift.active_to) && (
                    <p className="m-0 text-[10px] text-primary-600 mt-0.5">
                      {shift.active_from ? shift.active_from.slice(5).replace('-', '/') : '∞'} ~ {shift.active_to ? shift.active_to.slice(5).replace('-', '/') : '∞'}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => startEdit(shift)}
                  title="수정"
                  className="shrink-0 bg-transparent border-none text-ink-faint cursor-pointer p-0.5 hover:text-primary-700 transition"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                  </svg>
                </button>
                <button
                  onClick={() => handleDelete(shift)}
                  title="삭제"
                  className="shrink-0 bg-transparent border-none text-ink-faint text-[15px] cursor-pointer leading-none hover:text-rose-500 transition"
                >
                  ×
                </button>
              </div>
            )
          ))}

          {editingId === 'new' ? editForm : suggestOpen ? (
            <ShiftSuggestPanel
              unit={unit}
              existing={shifts}
              popupPeriod={popupPeriod}
              onAdded={inserted => { onShiftsChange([...shifts, ...inserted]); setSuggestOpen(false); }}
              onCancel={() => setSuggestOpen(false)}
            />
          ) : importOpen ? (
            <ShiftImportPanel
              unit={unit}
              existing={shifts}
              popupPeriod={popupPeriod}
              onImported={inserted => { onShiftsChange([...shifts, ...inserted]); setImportOpen(false); }}
              onCancel={() => setImportOpen(false)}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <button
                onClick={() => { setEditingId('new'); setForm({ ...EMPTY_FORM, active_from: popupPeriod?.from ?? null, active_to: popupPeriod?.to ?? null }); }}
                className="w-full py-2 rounded-lg border border-dashed border-hairline bg-transparent text-[12px] text-primary-600 font-bold cursor-pointer hover:border-primary-400 hover:bg-primary-50/40 transition"
              >
                + 파트 추가
              </button>
              {(canImport || canSuggest) && (
                <div className="flex gap-1.5">
                  {canImport && (
                    <button
                      onClick={() => { setEditingId(null); setImportOpen(true); }}
                      className="flex-1 py-1.5 rounded-lg border border-hairline bg-canvas text-[11px] text-ink-muted font-semibold cursor-pointer hover:border-primary-400 hover:text-primary-700 transition"
                    >
                      다른 팝업 불러오기
                    </button>
                  )}
                  {canSuggest && (
                    <button
                      onClick={() => { setEditingId(null); setSuggestOpen(true); }}
                      className="flex-1 py-1.5 rounded-lg border border-hairline bg-canvas text-[11px] text-ink-muted font-semibold cursor-pointer hover:border-primary-400 hover:text-primary-700 transition"
                    >
                      파트 제안
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={deleteTarget != null}
        title={`"${deleteTarget?.name}" 파트를 삭제하시겠습니까?`}
        description="이 파트의 배정 내역도 함께 삭제됩니다."
        confirmLabel="삭제"
        danger
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>,
    document.body,
  );
}
