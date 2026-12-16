'use client';

import { useEffect, useMemo, useState } from 'react';
import { fetchAllRosterShifts, importRosterShifts } from '@/app/actions/roster';
import type { RosterUnit } from '@/app/actions/roster';
import type { RosterShift } from '@/types/database';
import { usePopupEventsAll } from '@/hooks/usePopupDayCompare';
import { buildImportSources, duplicateNameIds } from '@/lib/roster/shiftImport';
import { formatTimeRange, shiftPaidHours } from '@/lib/workhours';
import { formatBreakMinutes } from '@/lib/utils';
import { kstToday } from '@/lib/date';
import { showMsg } from '@/lib/toast';

interface Props {
  unit: RosterUnit;
  existing: RosterShift[];
  popupPeriod: { from: string; to: string } | null;
  onImported: (inserted: RosterShift[]) => void;
  onCancel: () => void;
}

const mmdd = (d: string) => d.slice(5).replace('-', '/');

/** 파트 관리 안에서 열리는 "다른 팝업에서 불러오기" 패널 — 캐셔 개별 팝업 보기 전용 */
export default function ShiftImportPanel({ unit, existing, popupPeriod, onImported, onCancel }: Props) {
  const popupsQuery = usePopupEventsAll(true);
  const [allShifts, setAllShifts] = useState<RosterShift[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sourcePopupId, setSourcePopupId] = useState<number | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchAllRosterShifts().then(r => {
      if (!alive) return;
      if (r.success && r.data) setAllShifts(r.data);
      else setLoadError(r.error ?? '파트를 불러오지 못했습니다');
    });
    return () => { alive = false; };
  }, []);

  const sources = useMemo(
    () => (allShifts && popupsQuery.data && unit.popupId != null ? buildImportSources(allShifts, popupsQuery.data, unit.popupId) : null),
    [allShifts, popupsQuery.data, unit.popupId],
  );
  const selected = sources?.find(s => s.popup.id === sourcePopupId) ?? null;
  const dupIds = useMemo(() => (selected ? duplicateNameIds(selected.shifts, existing) : new Set<number>()), [selected, existing]);

  const pickPopup = (id: number | null) => {
    setSourcePopupId(id);
    const src = sources?.find(s => s.popup.id === id);
    if (!src) { setChecked(new Set()); return; }
    const dup = duplicateNameIds(src.shifts, existing);
    setChecked(new Set(src.shifts.filter(s => !dup.has(s.id)).map(s => s.id)));
  };

  // 목록이 준비되면 가장 최근 팝업을 기본으로 고른다
  useEffect(() => {
    if (sources && sourcePopupId == null && sources.length > 0) pickPopup(sources[0].popup.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources]);

  const toggle = (id: number) => setChecked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const handleImport = async () => {
    if (!selected || checked.size === 0) return;
    setIsBusy(true);
    const ids = selected.shifts.filter(s => checked.has(s.id)).map(s => s.id);
    const r = await importRosterShifts(unit, ids, popupPeriod);
    setIsBusy(false);
    if (r.success && r.data) {
      showMsg(`${r.data.length}개 파트를 불러왔어요`);
      onImported(r.data);
    } else showMsg(`오류: ${r.error}`);
  };

  const today = kstToday();
  const loading = !loadError && (allShifts == null || popupsQuery.isLoading);

  return (
    <div className="flex flex-col gap-2 bg-primary-50/40 border border-primary-200 rounded-lg p-3">
      <p className="m-0 text-[12px] font-bold text-ink">다른 팝업에서 불러오기</p>
      <p className="m-0 text-[10px] text-ink-faint">
        이름·시간·휴게·인원을 복사해요. 활성 기간은 {popupPeriod ? `이 팝업 기간(${mmdd(popupPeriod.from)}~${mmdd(popupPeriod.to)})` : '제한 없음'}으로 들어가요.
      </p>

      {loadError ? (
        <p className="m-0 text-[12px] text-rose-600">{loadError}</p>
      ) : loading ? (
        <p className="m-0 text-[12px] text-ink-muted">불러오는 중…</p>
      ) : !sources || sources.length === 0 ? (
        <p className="m-0 text-[12px] text-ink-muted">파트가 있는 다른 팝업이 없어요.</p>
      ) : (
        <>
          <select
            value={sourcePopupId ?? ''}
            onChange={e => pickPopup(e.target.value ? Number(e.target.value) : null)}
            aria-label="불러올 팝업"
            className="px-2 py-1.5 border border-hairline rounded-lg text-[13px] bg-canvas focus:outline-none focus:border-primary-700"
          >
            {sources.map(({ popup, shifts }) => (
              <option key={popup.id} value={popup.id}>
                {popup.name} ({mmdd(popup.start_date)}~{mmdd(popup.end_date)}{popup.end_date < today ? ', 종료' : ''}) · {shifts.length}개
              </option>
            ))}
          </select>

          {selected && (
            <ul className="m-0 p-0 list-none flex flex-col gap-1">
              {selected.shifts.map(s => (
                <li key={s.id}>
                  <label className="flex items-start gap-2 rounded-lg bg-canvas px-2.5 py-2 cursor-pointer">
                    <input
                      type="checkbox" checked={checked.has(s.id)} onChange={() => toggle(s.id)}
                      className="mt-0.5 accent-primary-700 shrink-0"
                    />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="text-[13px] font-bold text-ink truncate">{s.name}</span>
                        <span className="shrink-0 px-1.5 py-px rounded bg-primary-50 text-[10px] font-bold text-primary-700" title="휴게시간을 뺀 유급 근무시간">실근무 {shiftPaidHours(s)}h</span>
                        {dupIds.has(s.id) && (
                          <span className="shrink-0 px-1.5 py-px rounded bg-canvas-soft text-[10px] text-ink-faint font-semibold">이미 있음</span>
                        )}
                      </span>
                      <span className="block text-[11px] text-ink-muted">
                        {formatTimeRange(s.start_time, s.end_time)}
                        {s.break_minutes > 0 && ` · 휴게 ${formatBreakMinutes(s.break_minutes)}`}
                        {' '}· 평일 {s.weekday_required}명 · 주말 {s.weekend_required}명
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="flex gap-1.5 mt-0.5">
        <button
          type="button" onClick={onCancel} disabled={isBusy}
          className="flex-1 py-1.5 rounded-lg border border-hairline bg-canvas text-ink-muted text-[12px] font-semibold cursor-pointer hover:bg-canvas-soft transition disabled:opacity-60"
        >
          취소
        </button>
        <button
          type="button" onClick={handleImport} disabled={isBusy || checked.size === 0 || !selected}
          className="flex-1 py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer hover:bg-primary-800 transition disabled:opacity-60"
        >
          {isBusy ? '불러오는 중…' : `${checked.size}개 불러오기`}
        </button>
      </div>
    </div>
  );
}
