'use client';

import { syncRangeEnd, syncRangeStart } from '@/lib/date';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '@/components/ConfirmDialog';
import {
  fetchPopupEvents, createNewPopupEvent, removePopupEvent, editPopupEvent, togglePopupEventActive, setPopupFeePercent,
} from '@/app/actions/schedule';
import type { PopupEvent } from '@/types/database';
import { DAY_NAMES } from '@/lib/staffing';
import PopupClosedDaysPanel from './PopupClosedDaysPanel';
import { ListSkeleton } from '@/components/Skeleton';

/** feePercent: 입력 문자열 — 비우면 수수료 미설정 */
type EventForm = { name: string; startDate: string; endDate: string; feePercent: string };

const INITIAL_FORM: EventForm = { name: '', startDate: '', endDate: '', feePercent: '' };

/** '32' → 32, '' → null, 이상한 값 → undefined(검증 실패) */
function parseFee(raw: string): number | null | undefined {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
}

function weekdayOf(date: string): string | null {
  return date ? DAY_NAMES[new Date(date + 'T00:00:00').getDay()] : null;
}

function validateForm(form: EventForm): string | null {
  if (!form.name.trim() || !form.startDate || !form.endDate) return '모든 항목을 입력하세요';
  if (form.startDate > form.endDate) return '종료일이 시작일보다 앞입니다';
  if (parseFee(form.feePercent) === undefined) return '수수료는 0~100% 사이로 입력하세요';
  return null;
}

export default function PopupManagementSection() {
  const [events, setEvents] = useState<PopupEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [addForm, setAddForm] = useState<EventForm>(INITIAL_FORM);

  // 인라인 편집: id → 편집 중인 값
  const [inlineEdits, setInlineEdits] = useState<Record<number, EventForm>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PopupEvent | null>(null);
  // 휴무일 패널을 펼친 팝업 id — 백화점 정기휴점처럼 팝업마다 따로 관리한다
  const [closedDaysOpenId, setClosedDaysOpenId] = useState<number | null>(null);
  const [closedCounts, setClosedCounts] = useState<Record<number, number>>({});

  useEffect(() => {
    fetchPopupEvents().then(res => {
      if (res.success && res.data) setEvents(res.data);
      setIsLoading(false);
    });
  }, []);

  // 패널을 펼쳐 조회한 팝업의 휴무일 개수만 배지로 표시한다 — 목록을 그릴 때마다 팝업 50개의
  // 휴무일을 미리 긁어오지 않기 위해 열어본 것만 캐시한다
  const handleClosedCountChange = useCallback((popupId: number, count: number) => {
    setClosedCounts(prev => (prev[popupId] === count ? prev : { ...prev, [popupId]: count }));
  }, []);

  // ── 추가 ──────────────────────────────────────────────
  const handleAdd = async () => {
    const invalid = validateForm(addForm);
    if (invalid) { toast.error(invalid); return; }
    setIsAdding(true);
    const res = await createNewPopupEvent(addForm.name.trim(), addForm.startDate, addForm.endDate, parseFee(addForm.feePercent) ?? null);
    setIsAdding(false);
    if (res.success && res.data) {
      setEvents(p => [res.data!, ...p]);
      setAddForm(INITIAL_FORM);
      toast.success('팝업이 추가됐습니다');
    } else {
      toast.error(`오류: ${res.error}`);
    }
  };

  // ── 인라인 수정 ────────────────────────────────────────
  const startEdit = (ev: PopupEvent) => {
    setInlineEdits(p => ({ ...p, [ev.id]: { name: ev.name, startDate: ev.start_date, endDate: ev.end_date, feePercent: ev.fee_percent != null ? String(Number(ev.fee_percent)) : '' } }));
  };

  const cancelEdit = (id: number) => {
    setInlineEdits(p => { const n = { ...p }; delete n[id]; return n; });
  };

  const saveEdit = async (id: number) => {
    const draft = inlineEdits[id];
    if (!draft) return;
    const invalid = validateForm(draft);
    if (invalid) { toast.error(invalid); return; }
    setSavingId(id);
    let res = await editPopupEvent(id, draft.name.trim(), draft.startDate, draft.endDate);
    // 수수료는 기간 수정(근무 파트 이동 포함)과 별개라 따로 저장한다
    const fee = parseFee(draft.feePercent) ?? null;
    const before = events.find(e => e.id === id);
    if (res.success && (before?.fee_percent == null ? null : Number(before.fee_percent)) !== fee) res = await setPopupFeePercent(id, fee);
    setSavingId(null);
    if (res.success && res.data) {
      setEvents(p => p.map(ev => ev.id === id ? res.data! : ev));
      cancelEdit(id);
      toast.success('수정됐습니다');
    } else {
      toast.error(`오류: ${res.error}`);
    }
  };

  // ── 삭제 ──────────────────────────────────────────────
  const handleDelete = (ev: PopupEvent) => setDeleteTarget(ev);

  const confirmDelete = async () => {
    const ev = deleteTarget;
    if (!ev) return;
    setDeleteTarget(null);
    const res = await removePopupEvent(ev.id);
    if (res.success) {
      setEvents(p => p.filter(e => e.id !== ev.id));
      cancelEdit(ev.id);
      toast.success('삭제됐습니다');
    } else {
      toast.error(`오류: ${res.error}`);
    }
  };

  // ── 활성 토글 (낙관적 업데이트 + 실패 시 롤백) ─────────────
  const handleToggle = async (ev: PopupEvent) => {
    const next = !(ev.is_active !== false);
    setTogglingId(ev.id);
    setEvents(p => p.map(e => e.id === ev.id ? { ...e, is_active: next } : e));
    const res = await togglePopupEventActive(ev.id, next);
    setTogglingId(null);
    if (res.success && res.data) {
      // 낙관적 상태가 이미 최종 상태와 동일 — 재반영하면 불필요한 리렌더만 생긴다
      toast.success(next ? '팝업이 활성화됐습니다' : '팝업이 비활성화됐습니다 — 근무표에서도 숨겨집니다');
    } else {
      setEvents(p => p.map(e => e.id === ev.id ? { ...e, is_active: !next } : e));
      toast.error(`오류: ${res.error}`);
    }
  };

  const inputCls = 'px-3 py-2 border border-hairline rounded-lg text-sm focus:outline-none focus:border-primary-700 bg-canvas';
  const labelCls = 'text-[11px] font-semibold text-ink-muted';

  const renderFormFields = (form: EventForm, onChange: (updates: Partial<EventForm>) => void) => {
    const startWeekday = weekdayOf(form.startDate);
    return (
      <>
        <div className="flex gap-2 mb-2.5">
          <input
            type="text" value={form.name} placeholder="팝업 이름"
            onChange={e => onChange({ name: e.target.value })}
            className={`flex-1 ${inputCls}`}
          />
        </div>
        <div className="flex gap-2">
          <div className="flex-1 flex flex-col gap-0.5">
            <label className={labelCls}>
              시작일 {startWeekday && <span className="text-primary-700">({startWeekday}요일)</span>}
            </label>
            <input type="date" value={form.startDate} onChange={e => onChange({ startDate: e.target.value, endDate: syncRangeEnd(e.target.value, form.endDate) })} className={inputCls} />
          </div>
          <div className="flex-1 flex flex-col gap-0.5">
            <label className={labelCls}>종료일</label>
            <input type="date" value={form.endDate} onChange={e => onChange({ endDate: e.target.value, startDate: syncRangeStart(form.startDate, e.target.value) })} className={inputCls} />
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <label className={labelCls}>수수료</label>
          <div className="relative">
            <input
              type="number" inputMode="decimal" min={0} max={100} step={0.1}
              value={form.feePercent} placeholder="예: 32"
              onChange={e => onChange({ feePercent: e.target.value })}
              className={`w-24 pr-7 text-right ${inputCls}`}
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-faint">%</span>
          </div>
          <span className="text-[11px] text-ink-faint">통계탭에서 매출 − 수수료(정산 예상)를 바로 보여줍니다</span>
        </div>
      </>
    );
  };

  return (
    <>
      {/* 새 팝업 추가 폼 */}
      <div className="bg-canvas rounded-2xl border border-hairline shadow-level-1 p-4 mb-4">
        <h3 className="mt-0 mb-3 text-[15px] font-bold text-ink">새 팝업 추가</h3>
        <form onSubmit={e => { e.preventDefault(); handleAdd(); }}>
          {renderFormFields(addForm, updates => setAddForm(p => ({ ...p, ...updates })))}
          <div className="flex justify-end mt-3">
            <button type="submit" disabled={isAdding}
              className="px-4 py-2 rounded-lg border-none font-semibold text-sm bg-primary-700 text-white cursor-pointer disabled:opacity-60 hover:bg-primary-800 transition-colors">
              {isAdding ? '추가 중…' : '추가'}
            </button>
          </div>
        </form>
      </div>

      {/* 팝업 목록 */}
      <h3 className="mb-1.5 text-[15px] font-bold text-ink">
        팝업 목록
        <span className="ml-1.5 text-[12px] font-semibold text-ink-faint tabular-nums">{events.length}</span>
      </h3>
      <p className="mt-0 mb-3 text-xs text-ink-muted">
        비활성 팝업은 로그인·디스플레이의 팝업 선택과 인사 근무 배정에서 숨겨집니다.
      </p>
      {isLoading ? <ListSkeleton rows={4} label="팝업 불러오는 중" /> : events.length === 0 ? (
        <p className="text-ink-faint text-sm">등록된 팝업이 없습니다.</p>
      ) : (
        <ul className="m-0 p-0 list-none space-y-1.5">
          {events.map(ev => {
            const draft = inlineEdits[ev.id];
            const isEditing = !!draft;
            const isSaving = savingId === ev.id;
            const isActive = ev.is_active !== false;

            return (
              <li key={ev.id} className={`rounded-xl border border-hairline bg-canvas transition-all ${isEditing ? 'shadow-level-1' : ''}`}>
                {isEditing ? (
                  /* ── 인라인 편집 모드 ── */
                  <form className="p-3" onSubmit={e => { e.preventDefault(); saveEdit(ev.id); }}>
                    {renderFormFields(draft, updates => setInlineEdits(p => ({ ...p, [ev.id]: { ...p[ev.id], ...updates } })))}
                    <div className="flex justify-end gap-1.5 mt-3">
                      <button type="button" onClick={() => cancelEdit(ev.id)} disabled={isSaving}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-hairline bg-canvas text-ink-muted hover:bg-canvas-soft cursor-pointer disabled:opacity-50 transition-colors">
                        취소
                      </button>
                      <button type="submit" disabled={isSaving}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border-none bg-primary-700 text-white hover:bg-primary-800 cursor-pointer disabled:opacity-50 transition-colors">
                        {isSaving ? '저장 중…' : '저장'}
                      </button>
                    </div>
                  </form>
                ) : (
                  /* ── 일반 표시 모드 ── */
                  <div className={`flex items-center gap-3 px-3 py-2.5 ${isActive ? '' : 'opacity-55'}`}>
                    {/* 활성 토글 스위치 */}
                    <button
                      role="switch" aria-checked={isActive} aria-label={`${ev.name} 활성화`}
                      onClick={() => handleToggle(ev)} disabled={togglingId === ev.id}
                      className={`relative w-9 h-5 rounded-full border-none shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${isActive ? 'bg-primary-700' : 'bg-[#cfd4d9]'}`}
                    >
                      <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${isActive ? 'left-[18px]' : 'left-0.5'}`} />
                    </button>
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-semibold text-ink">{ev.name}</span>
                      {!isActive && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-canvas-soft text-ink-muted">비활성</span>
                      )}
                      <span className="block text-xs text-ink-muted">
                        {ev.start_date} ~ {ev.end_date}
                        {ev.fee_percent != null && <span className="ml-1.5 text-ink-faint">· 수수료 {Number(ev.fee_percent)}%</span>}
                      </span>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        onClick={() => setClosedDaysOpenId(prev => (prev === ev.id ? null : ev.id))}
                        title="운영 기간 중 영업하지 않는 날 (백화점 정기휴점 등)"
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold border-none cursor-pointer transition ${
                          closedDaysOpenId === ev.id
                            ? 'bg-primary-700 text-white'
                            : 'bg-canvas-soft text-ink-muted hover:bg-primary-50 hover:text-primary-700'
                        }`}
                      >
                        휴무일
                        {closedCounts[ev.id] ? <span className="ml-1 tabular-nums">{closedCounts[ev.id]}</span> : null}
                      </button>
                      <button onClick={() => startEdit(ev)}
                        className="px-2.5 py-1 rounded-md text-xs font-semibold border-none bg-blue-50 text-blue-600 hover:bg-blue-100 cursor-pointer transition-colors">
                        수정
                      </button>
                      <button onClick={() => handleDelete(ev)}
                        className="px-2.5 py-1 rounded-md text-xs font-semibold border-none bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer transition-colors">
                        삭제
                      </button>
                    </div>
                  </div>
                )}
                {closedDaysOpenId === ev.id && !isEditing && (
                  <PopupClosedDaysPanel popup={ev} onCountChange={count => handleClosedCountChange(ev.id, count)} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={deleteTarget != null}
        title={`"${deleteTarget?.name ?? ''}" 팝업을 삭제하시겠습니까?`}
        description="이 팝업에 배속된 캐셔의 파트·근무 배정 데이터도 함께 삭제되고, 배속된 캐셔는 미배정이 됩니다."
        confirmLabel="삭제"
        danger
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  );
}
