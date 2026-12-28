'use client';

import { kstToday, syncRangeEnd, syncRangeStart } from '@/lib/date';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '@/components/ConfirmDialog';
import {
  fetchPopupEvents, createNewPopupEvent, removePopupEvent, editPopupEvent, togglePopupEventActive, setPopupFeePercent, setPopupWeekend,
} from '@/app/actions/schedule';
import type { PopupEvent } from '@/types/database';
import { DAY_NAMES, DEFAULT_WEEKEND_DAYS } from '@/lib/staffing';
import PopupPrepPanel from './PopupPrepPanel';
import PopupClosedDaysPanel from './PopupClosedDaysPanel';
import { ListSkeleton } from '@/components/Skeleton';
import { Group, Row, FieldRow, Switch } from '@/components/ios';
import SettingsSheet, { SheetAction, sheetInputCls } from './SettingsSheet';

const dateInputCls = `${sheetInputCls} [&::-webkit-date-and-time-value]:text-right`;

/** 2026-12-14 → 26.12.14 — 목록 한 줄에 기간·수수료·휴무가 다 들어가게 줄인다 */
const shortDate = (d: string) => d.slice(2).replace(/-/g, '.');

/** feePercent: 입력 문자열 — 비우면 수수료 미설정 */
type EventForm = { name: string; startDate: string; endDate: string; feePercent: string; weekendDays: number[]; holidaysAsWeekend: boolean };

const INITIAL_FORM: EventForm = { name: '', startDate: '', endDate: '', feePercent: '', weekendDays: DEFAULT_WEEKEND_DAYS, holidaysAsWeekend: true };

const sameDays = (a: number[], b: number[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
/** 주말 설정이 기본(토·일 + 공휴일)과 다를 때만 목록에 적는다 — 예: "주말 금토일" */
function weekendMeta(ev: PopupEvent): string | null {
  const days = ev.weekend_days ?? DEFAULT_WEEKEND_DAYS;
  const holidays = ev.holidays_as_weekend ?? true;
  if (sameDays(days, DEFAULT_WEEKEND_DAYS) && holidays) return null;
  // 월요일부터 읽히게 일요일을 뒤로
  const label = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => DAY_NAMES[d]).join('');
  return `주말 ${label || '없음'}${holidays ? '' : ' (공휴일 제외)'}`;
}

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

export default function PopupManagementSection({ openPopupId }: { openPopupId?: number }) {
  const [events, setEvents] = useState<PopupEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [addForm, setAddForm] = useState<EventForm>(INITIAL_FORM);

  // 인라인 편집: id → 편집 중인 값
  const [inlineEdits, setInlineEdits] = useState<Record<number, EventForm>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PopupEvent | null>(null);
  // 줄을 누르면 여는 시트 — 기간·수수료·휴무일·삭제를 한곳에서 고친다
  const [sheet, setSheet] = useState<{ mode: 'create' } | { mode: 'edit'; id: number } | null>(null);
  const [closedCounts, setClosedCounts] = useState<Record<number, number>>({});

  const startEdit = (ev: PopupEvent) => {
    setInlineEdits(p => ({ ...p, [ev.id]: { name: ev.name, startDate: ev.start_date, endDate: ev.end_date, feePercent: ev.fee_percent != null ? String(Number(ev.fee_percent)) : '', weekendDays: ev.weekend_days ?? DEFAULT_WEEKEND_DAYS, holidaysAsWeekend: ev.holidays_as_weekend ?? true } }));
  };

  useEffect(() => {
    fetchPopupEvents().then(res => {
      if (res.success && res.data) {
        setEvents(res.data);
        const target = res.data.find(e => e.id === openPopupId);
        if (target) { startEdit(target); setSheet({ mode: 'edit', id: target.id }); }
      }
      setIsLoading(false);
    });
    // 처음 한 번만 — 닫은 시트가 다시 열리지 않게
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 패널을 펼쳐 조회한 팝업의 휴무일 개수만 배지로 표시한다 — 목록을 그릴 때마다 팝업 50개의
  // 휴무일을 미리 긁어오지 않기 위해 열어본 것만 캐시한다
  const handleClosedCountChange = useCallback((popupId: number, count: number) => {
    setClosedCounts(prev => (prev[popupId] === count ? prev : { ...prev, [popupId]: count }));
  }, []);

  // ── 추가 ──────────────────────────────────────────────
  const handleAdd = async (): Promise<boolean> => {
    const invalid = validateForm(addForm);
    if (invalid) { toast.error(invalid); return false; }
    setIsAdding(true);
    let res = await createNewPopupEvent(addForm.name.trim(), addForm.startDate, addForm.endDate, parseFee(addForm.feePercent) ?? null);
    if (res.success && res.data && !(sameDays(addForm.weekendDays, DEFAULT_WEEKEND_DAYS) && addForm.holidaysAsWeekend)) {
      res = await setPopupWeekend(res.data.id, addForm.weekendDays, addForm.holidaysAsWeekend);
    }
    setIsAdding(false);
    if (res.success && res.data) {
      setEvents(p => [res.data!, ...p]);
      setAddForm(INITIAL_FORM);
      toast.success('팝업을 추가했습니다');
      return true;
    }
    toast.error(`오류: ${res.error}`);
    return false;
  };

  // ── 인라인 수정 ────────────────────────────────────────
  const cancelEdit = (id: number) => {
    setInlineEdits(p => { const n = { ...p }; delete n[id]; return n; });
  };

  const saveEdit = async (id: number): Promise<boolean> => {
    const draft = inlineEdits[id];
    if (!draft) return false;
    const invalid = validateForm(draft);
    if (invalid) { toast.error(invalid); return false; }
    setSavingId(id);
    let res = await editPopupEvent(id, draft.name.trim(), draft.startDate, draft.endDate);
    // 수수료는 기간 수정(근무 파트 이동 포함)과 별개라 따로 저장한다
    const fee = parseFee(draft.feePercent) ?? null;
    const before = events.find(e => e.id === id);
    if (res.success && (before?.fee_percent == null ? null : Number(before.fee_percent)) !== fee) res = await setPopupFeePercent(id, fee);
    if (res.success && (!sameDays(draft.weekendDays, before?.weekend_days ?? DEFAULT_WEEKEND_DAYS) || draft.holidaysAsWeekend !== (before?.holidays_as_weekend ?? true))) {
      res = await setPopupWeekend(id, draft.weekendDays, draft.holidaysAsWeekend);
    }
    setSavingId(null);
    if (res.success && res.data) {
      setEvents(p => p.map(ev => ev.id === id ? res.data! : ev));
      cancelEdit(id);
      toast.success('팝업을 저장했습니다');
      return true;
    }
    toast.error(`오류: ${res.error}`);
    return false;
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
      setSheet(null);
      toast.success('팝업을 삭제했습니다');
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

  const closeSheet = () => { if (savingId == null && !isAdding) setSheet(null); };
  const editing = sheet?.mode === 'edit' ? events.find(e => e.id === sheet.id) ?? null : null;
  const draft = sheet?.mode === 'edit' ? inlineEdits[sheet.id] : addForm;
  const updateDraft = (updates: Partial<EventForm>) => {
    if (sheet?.mode === 'edit') setInlineEdits(p => ({ ...p, [sheet.id]: { ...p[sheet.id], ...updates } }));
    else setAddForm(p => ({ ...p, ...updates }));
  };
  const busy = sheet?.mode === 'edit' ? savingId === sheet.id : isAdding;

  return (
    <>
      <Group
        header={<>팝업 <span className="tabular-nums">{events.length}</span></>}
        headerRight={
          <button type="button" onClick={() => { setAddForm(INITIAL_FORM); setSheet({ mode: 'create' }); }}
            className="h-8 -my-1 px-1 border-0 bg-transparent text-[15px] font-semibold text-tint cursor-pointer active:opacity-60 focus-visible:outline-2 focus-visible:outline-tint rounded-md">
            새 팝업
          </button>
        }
        footer="스위치를 끈 팝업은 로그인·디스플레이의 팝업 선택과 인사 근무 배정에서 숨겨져요."
      >
        {isLoading ? <div className="p-3"><ListSkeleton rows={4} label="팝업 불러오는 중" /></div> : events.length === 0 ? (
          <Row label="아직 팝업이 없어요" sub="오른쪽 위 '새 팝업'으로 행사 기간을 등록해 주세요." />
        ) : (
          <ul className="m-0 p-0 list-none">
            {events.map(ev => {
              const isActive = ev.is_active !== false;
              const meta = [
                `${shortDate(ev.start_date)} ~ ${shortDate(ev.end_date)}`,
                ev.fee_percent != null ? `수수료 ${Number(ev.fee_percent)}%` : null,
                closedCounts[ev.id] ? `휴무 ${closedCounts[ev.id]}일` : null,
                weekendMeta(ev),
              ].filter(Boolean).join(', ');
              return (
                <li key={ev.id} className="ios-row relative flex items-center bg-white">
                  <button
                    type="button"
                    onClick={() => { startEdit(ev); setSheet({ mode: 'edit', id: ev.id }); }}
                    className="flex min-w-0 flex-1 items-center gap-3 self-stretch min-h-[60px] pl-4 pr-2 py-2 border-0 bg-transparent text-left cursor-pointer active:bg-fill focus-visible:outline-2 focus-visible:outline-tint focus-visible:-outline-offset-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[16px] leading-snug ${isActive ? 'text-label' : 'text-label-3'}`}>{ev.name}</span>
                      <span className={`block text-[13px] tabular-nums ${isActive ? 'text-label-2' : 'text-label-3'}`}>{meta}</span>
                    </span>
                  </button>
                  <span className="shrink-0 pr-4 pl-1">
                    <Switch checked={isActive} disabled={togglingId === ev.id} onChange={() => handleToggle(ev)} label={`${ev.name} 사용`} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Group>

      {sheet && draft && (
        <SettingsSheet
          title={sheet.mode === 'create' ? '새 팝업' : '팝업 수정'}
          onClose={closeSheet}
          action={<SheetAction form="popup-sheet-form" disabled={busy}>{busy ? '저장 중' : sheet.mode === 'create' ? '추가' : '저장'}</SheetAction>}
        >
          {/* 아직 열지 않은 팝업은 빠진 준비부터 보여준다 */}
          <div className="flex flex-col gap-6 pt-2 empty:hidden">
            {editing && (editing.start_date >= kstToday() || editing.is_active === false) && editing.end_date >= kstToday() && (
              <PopupPrepPanel
                popup={editing}
                others={events.filter(e => e.id !== editing.id)}
                onTurnOn={() => handleToggle(editing)}
                onCopied={next => { setEvents(p => p.map(e => (e.id === next.id ? next : e))); updateDraft({ feePercent: next.fee_percent != null ? String(Number(next.fee_percent)) : '', weekendDays: next.weekend_days ?? DEFAULT_WEEKEND_DAYS, holidaysAsWeekend: next.holidays_as_weekend ?? true }); }}
              />
            )}
          </div>
          <form
            id="popup-sheet-form"
            className="flex flex-col gap-6 pt-2"
            onSubmit={async e => {
              e.preventDefault();
              const ok = sheet.mode === 'create' ? await handleAdd() : await saveEdit(sheet.id);
              if (ok) setSheet(null);
            }}
          >
            <Group>
              <FieldRow label="이름">
                <input type="text" value={draft.name} placeholder="예: 더현대 서울" autoFocus={sheet.mode === 'create'}
                  onChange={e => updateDraft({ name: e.target.value })} className={sheetInputCls} />
              </FieldRow>
            </Group>
            <Group header="운영 기간">
              <FieldRow label="시작">
                <input type="date" value={draft.startDate}
                  onChange={e => updateDraft({ startDate: e.target.value, endDate: syncRangeEnd(e.target.value, draft.endDate) })}
                  className={dateInputCls} />
                {weekdayOf(draft.startDate) && <span className="shrink-0 text-[15px] text-label-2">{weekdayOf(draft.startDate)}요일</span>}
              </FieldRow>
              <FieldRow label="종료">
                <input type="date" value={draft.endDate}
                  onChange={e => updateDraft({ endDate: e.target.value, startDate: syncRangeStart(draft.startDate, e.target.value) })}
                  className={dateInputCls} />
                {weekdayOf(draft.endDate) && <span className="shrink-0 text-[15px] text-label-2">{weekdayOf(draft.endDate)}요일</span>}
              </FieldRow>
            </Group>
            <Group footer="입력하면 통계에서 매출과 수수료를 뺀 정산 예상 금액을 보여줘요.">
              <FieldRow label="수수료">
                <input type="number" inputMode="decimal" min={0} max={100} step={0.1} value={draft.feePercent} placeholder="없음"
                  onChange={e => updateDraft({ feePercent: e.target.value })} className={sheetInputCls} />
                <span className="shrink-0 text-[16px] text-label-2">%</span>
              </FieldRow>
            </Group>
            <Group header="주말" footer="주말 인원과 주말 파트가 이 요일에 적용돼요. 공휴일은 올해·내년 달력 기준이에요.">
              <div className="flex gap-1.5 px-4 py-3" role="group" aria-label="주말 요일">
                {[1, 2, 3, 4, 5, 6, 0].map(d => {
                  const on = draft.weekendDays.includes(d);
                  return (
                    <button
                      key={d} type="button" aria-pressed={on}
                      onClick={() => updateDraft({ weekendDays: on ? draft.weekendDays.filter(x => x !== d) : [...draft.weekendDays, d] })}
                      className={`flex-1 h-9 rounded-lg border text-[14px] font-semibold cursor-pointer transition focus-visible:outline-2 focus-visible:outline-tint ${
                        on ? 'bg-tint border-tint text-white' : `bg-white border-separator ${d === 0 ? 'text-red-500' : d === 6 ? 'text-blue-500' : 'text-label-2'}`
                      }`}
                    >
                      {DAY_NAMES[d]}
                    </button>
                  );
                })}
              </div>
              <Row label="공휴일도 주말로" value={<Switch checked={draft.holidaysAsWeekend} onChange={v => updateDraft({ holidaysAsWeekend: v })} label="공휴일도 주말로" />} />
            </Group>
          </form>

          {editing && (
            <>
              <Group header="휴무일">
                <PopupClosedDaysPanel popup={editing} onCountChange={count => handleClosedCountChange(editing.id, count)} />
              </Group>
              <Group footer="이 팝업에 배속된 캐셔의 파트·근무 배정도 함께 지워져요.">
                <Row label="팝업 삭제" tone="danger" onClick={() => handleDelete(editing)} chevron={false} />
              </Group>
            </>
          )}
        </SettingsSheet>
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
