'use client';

import { useEffect, useMemo, useState } from 'react';
import TimeOfDayField from '@/components/TimeOfDayField';
import { createRosterShifts } from '@/app/actions/roster';
import type { RosterUnit } from '@/app/actions/roster';
import type { RosterShift } from '@/types/database';
import { suggestWeekShifts, type SuggestedWeekShift } from '@/lib/roster/shiftSuggest';
import { formatTimeRange } from '@/lib/workhours';
import { formatBreakMinutes } from '@/lib/utils';
import { showMsg } from '@/lib/toast';

interface Props {
  unit: RosterUnit;
  existing: RosterShift[];
  popupPeriod: { from: string; to: string } | null;
  onAdded: (inserted: RosterShift[]) => void;
  onCancel: () => void;
}

interface Hours { open: string; close: string }
const STORAGE_KEY = 'choichoi.shiftSuggest.hours';
const DEFAULT_HOURS = { weekday: { open: '11:00', close: '22:00' }, weekend: { open: '10:30', close: '22:00' } };

function loadHours(): { weekday: Hours; weekend: Hours } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw);
      if (v?.weekday?.open && v?.weekday?.close && v?.weekend?.open && v?.weekend?.close) return v;
    }
  } catch { /* 저장소를 못 쓰면 기본값 */ }
  return DEFAULT_HOURS;
}

const GROUP_LABEL: Record<SuggestedWeekShift['group'], string> = { all: '평일·주말 공통', weekday: '평일', weekend: '주말·공휴일 (팝업 설정 요일)' };
const inputCls = 'px-2 py-1.5 border border-hairline rounded-lg text-[13px] bg-canvas focus:outline-none focus:border-primary-700';
const labelCls = 'text-[10px] font-semibold text-ink-muted';

/** 파트 관리 안에서 열리는 "파트 제안" 패널 — 평일·주말 영업시간으로 오전·오후·풀타임을 계산해 골라 추가 */
export default function ShiftSuggestPanel({ unit, existing, popupPeriod, onAdded, onCancel }: Props) {
  const [weekday, setWeekday] = useState<Hours>(DEFAULT_HOURS.weekday);
  const [weekend, setWeekend] = useState<Hours>(DEFAULT_HOURS.weekend);
  const [overlap, setOverlap] = useState(30);
  const [weekdayRequired, setWeekdayRequired] = useState(1);
  const [weekendRequired, setWeekendRequired] = useState(1);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [checkedExtra, setCheckedExtra] = useState<Set<string>>(new Set());
  const [isBusy, setIsBusy] = useState(false);

  // 마지막으로 넣은 영업시간을 기기에 기억 — 팝업마다 같은 시간을 다시 입력하지 않게
  useEffect(() => {
    const h = loadHours();
    setWeekday(h.weekday);
    setWeekend(h.weekend);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ weekday, weekend })); } catch { /* 무시 */ }
  }, [weekday, weekend]);

  const result = useMemo(
    () => suggestWeekShifts({ weekday, weekend, overlapMin: overlap, weekdayRequired, weekendRequired }),
    [weekday, weekend, overlap, weekdayRequired, weekendRequired],
  );
  const existingNames = useMemo(() => new Set(existing.map(s => s.name.trim().toLowerCase())), [existing]);
  const isDup = (s: SuggestedWeekShift) => existingNames.has(s.name.trim().toLowerCase());

  // 체크 상태는 "기본값에서 바뀐 것"만 기억한다 — 시간을 바꿔 제안이 다시 계산돼도 기본 선택이 자연스럽게 따라온다
  const isChecked = (s: SuggestedWeekShift) => {
    const base = s.defaultChecked && !isDup(s);
    return base ? !unchecked.has(s.name) : checkedExtra.has(s.name);
  };
  const toggle = (s: SuggestedWeekShift) => {
    const base = s.defaultChecked && !isDup(s);
    const setter = base ? setUnchecked : setCheckedExtra;
    setter(prev => {
      const next = new Set(prev);
      if (next.has(s.name)) next.delete(s.name); else next.add(s.name);
      return next;
    });
  };
  const selected = result.shifts.filter(isChecked);

  const handleAdd = async () => {
    if (selected.length === 0) return;
    setIsBusy(true);
    const r = await createRosterShifts(unit, selected.map(s => ({
      name: s.name,
      start_time: s.start_time,
      end_time: s.end_time,
      break_minutes: s.break_minutes,
      weekday_required: s.weekday_required,
      weekend_required: s.weekend_required,
      active_from: popupPeriod?.from ?? null,
      active_to: popupPeriod?.to ?? null,
    })));
    setIsBusy(false);
    if (r.success && r.data) {
      showMsg(`${r.data.length}개 파트를 추가했어요`);
      onAdded(r.data);
    } else showMsg(`오류: ${r.error}`);
  };

  const hoursRow = (label: string, h: Hours, set: (h: Hours) => void) => (
    <div className="flex items-center gap-2 flex-wrap">
      <span className={`${labelCls} w-12 shrink-0`}>{label}</span>
      <TimeOfDayField value={h.open} onChange={v => set({ ...h, open: v })} ariaLabel={`${label} 오픈`} />
      <span className="text-ink-faint text-[12px]">~</span>
      <TimeOfDayField value={h.close} onChange={v => set({ ...h, close: v })} ariaLabel={`${label} 마감`} />
    </div>
  );

  const groups = (['all', 'weekday', 'weekend'] as const)
    .map(g => ({ g, items: result.shifts.filter(s => s.group === g) }))
    .filter(x => x.items.length > 0);

  return (
    <div className="flex flex-col gap-2 bg-primary-50/40 border border-primary-200 rounded-lg p-3">
      <p className="m-0 text-[12px] font-bold text-ink">파트 제안</p>
      <p className="m-0 text-[10px] text-ink-faint">
        영업시간을 넣으면 오전·오후·풀타임으로 나눠요. 휴게는 법정 기준(4시간 30분 · 8시간 1시간)으로 넣어요.
      </p>

      <div className="flex flex-col gap-1.5">
        {hoursRow('평일', weekday, setWeekday)}
        {hoursRow('주말', weekend, setWeekend)}
        <button
          type="button" onClick={() => setWeekend(weekday)}
          className="self-start ml-14 px-2 py-0.5 rounded border border-hairline bg-canvas text-[10px] text-ink-muted cursor-pointer hover:bg-canvas-soft transition"
        >
          주말도 평일과 같게
        </button>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1.5">
          <label className={labelCls} htmlFor="suggest-overlap">교대 겹침</label>
          <select id="suggest-overlap" value={overlap} onChange={e => setOverlap(Number(e.target.value))} className={inputCls}>
            <option value={0}>없음</option>
            <option value={30}>30분</option>
            <option value={60}>1시간</option>
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <label className={labelCls} htmlFor="suggest-wd">평일 인원</label>
          <input id="suggest-wd" type="number" inputMode="numeric" min={0} value={weekdayRequired}
            onChange={e => setWeekdayRequired(Math.max(0, Number(e.target.value)))} className={`${inputCls} w-12 text-center`} />
        </div>
        <div className="flex items-center gap-1.5">
          <label className={labelCls} htmlFor="suggest-we">주말 인원</label>
          <input id="suggest-we" type="number" inputMode="numeric" min={0} value={weekendRequired}
            onChange={e => setWeekendRequired(Math.max(0, Number(e.target.value)))} className={`${inputCls} w-12 text-center`} />
        </div>
      </div>

      {result.errors.map(e => <p key={e} className="m-0 text-[11px] text-rose-600">{e}</p>)}
      {result.notes.map(n => <p key={n} className="m-0 text-[11px] text-ink-muted">{n}</p>)}

      {groups.map(({ g, items }) => (
        <div key={g} className="flex flex-col gap-1">
          <p className="m-0 mt-1 text-[10px] font-bold text-ink-muted">{GROUP_LABEL[g]}</p>
          <ul className="m-0 p-0 list-none flex flex-col gap-1">
            {items.map(s => (
              <li key={s.name}>
                <label className="flex items-start gap-2 rounded-lg bg-canvas px-2.5 py-2 cursor-pointer">
                  <input type="checkbox" checked={isChecked(s)} onChange={() => toggle(s)} className="mt-0.5 accent-primary-700 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="text-[13px] font-bold text-ink truncate">{s.name}</span>
                      <span className="shrink-0 px-1.5 py-px rounded bg-primary-50 text-[10px] font-bold text-primary-700">실근무 {s.paidHours}h</span>
                      {isDup(s) && <span className="shrink-0 px-1.5 py-px rounded bg-canvas-soft text-[10px] text-ink-faint font-semibold">이미 있음</span>}
                    </span>
                    <span className="block text-[11px] text-ink-muted">
                      {formatTimeRange(s.start_time, s.end_time)}
                      {s.break_minutes > 0 && ` · 휴게 ${formatBreakMinutes(s.break_minutes)}`}
                      {' '}· 평일 {s.weekday_required}명 · 주말 {s.weekend_required}명
                    </span>
                    {s.note && <span className="block text-[10px] text-amber-700 mt-0.5">{s.note}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <p className="m-0 text-[10px] text-ink-faint">
        풀타임은 오전·오후와 같이 고르면 인원이 두 배가 돼서 기본으로 빼 두었어요. 활성 기간은 {popupPeriod ? '이 팝업 기간' : '제한 없음'}으로 들어가요.
      </p>

      <div className="flex gap-1.5 mt-0.5">
        <button
          type="button" onClick={onCancel} disabled={isBusy}
          className="flex-1 py-1.5 rounded-lg border border-hairline bg-canvas text-ink-muted text-[12px] font-semibold cursor-pointer hover:bg-canvas-soft transition disabled:opacity-60"
        >
          취소
        </button>
        <button
          type="button" onClick={handleAdd} disabled={isBusy || selected.length === 0}
          className="flex-1 py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer hover:bg-primary-800 transition disabled:opacity-60"
        >
          {isBusy ? '추가 중…' : `${selected.length}개 추가`}
        </button>
      </div>
    </div>
  );
}
