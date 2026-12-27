'use client';

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyToClipboard } from '@/components/CopyText';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useModalKeyboard } from '@/lib/useModalKeyboard';
import { showMsg } from '@/lib/toast';
import type { PopupOpenings } from '@/lib/roster/hiring';
import { buildJobPost, defaultPostOptions, type JobPostOptions } from '@/lib/roster/jobPost';

interface Props {
  target: PopupOpenings;
  today: string;
  onClose: () => void;
}

const inputClass = 'w-full px-3 py-2 border border-hairline rounded-lg text-[13px] bg-canvas focus:outline-none focus:border-primary-700';

/** 알바 공고 미리보기 — 장소·시급·파트를 바꾸면 문구가 다시 만들어지고, 본문을 직접 고쳐 복사할 수도 있다 */
export default function JobPostModal({ target, today, onClose }: Props) {
  useBodyScrollLock();
  const panelRef = useRef<HTMLDivElement>(null);
  useModalKeyboard({ active: true, onClose, containerRef: panelRef });

  const [opts, setOpts] = useState<JobPostOptions>(() => defaultPostOptions(target, today));
  // 본문을 직접 고친 내용 — null이면 옵션으로 만든 문구를 그대로 쓴다
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? buildJobPost(target, opts, today);

  const change = (patch: Partial<JobPostOptions>) => {
    setOpts(prev => ({ ...prev, ...patch }));
    setEdited(null);
  };
  const toggleShift = (id: number) =>
    change({ shiftIds: opts.shiftIds.includes(id) ? opts.shiftIds.filter(v => v !== id) : [...opts.shiftIds, id] });

  const handleCopy = async () => {
    if (await copyToClipboard(text)) {
      showMsg('공고를 복사했어요');
      onClose();
    } else {
      showMsg('복사에 실패했습니다. 본문을 직접 선택해 복사해주세요');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${target.popup.name} 알바 공고`}
        className="bg-canvas w-full max-w-[520px] max-h-[90dvh] rounded-xl shadow-level-2 border border-hairline overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-hairline bg-canvas-soft shrink-0">
          <h3 className="m-0 text-[15px] font-bold text-ink">{target.popup.name} 알바 공고</h3>
          <button type="button" onClick={onClose} aria-label="닫기" className="bg-transparent border-none text-ink-faint text-[22px] cursor-pointer hover:text-ink transition w-8 h-8 flex items-center justify-center shrink-0">×</button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col gap-3">
          <div className="flex gap-2">
            <label className="flex-1 min-w-0 text-[11px] font-bold text-ink-muted">
              장소
              <input type="text" value={opts.place} onChange={e => change({ place: e.target.value })} className={`mt-1 font-normal text-ink ${inputClass}`} />
            </label>
            <label className="w-[110px] shrink-0 text-[11px] font-bold text-ink-muted">
              시급(원)
              <input
                type="text" inputMode="numeric"
                value={opts.hourlyWage === 0 ? '' : opts.hourlyWage.toLocaleString('ko-KR')}
                onChange={e => change({ hourlyWage: Number(e.target.value.replace(/\D/g, '').slice(0, 7)) })}
                className={`mt-1 font-normal text-ink tabular-nums ${inputClass}`}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-[13px] text-ink-secondary">
            {target.shifts.map(s => (
              <label key={s.id} className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={opts.shiftIds.includes(s.id)} onChange={() => toggleShift(s.id)} className="w-4 h-4 accent-primary-700 cursor-pointer" />
                {s.name}
              </label>
            ))}
            {target.totalShort > 0 && (
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={opts.showOpenDates} onChange={e => change({ showOpenDates: e.target.checked })} className="w-4 h-4 accent-primary-700 cursor-pointer" />
                구하는 날짜 적기
              </label>
            )}
          </div>
          <textarea
            value={text}
            onChange={e => setEdited(e.target.value)}
            aria-label="공고 본문"
            rows={18}
            className={`select-text resize-none leading-relaxed ${inputClass}`}
          />
          {edited !== null && (
            <p className="m-0 text-[11px] text-ink-muted">위쪽 항목을 바꾸면 직접 고친 본문은 새 문구로 바뀝니다.</p>
          )}
        </div>

        <div className="flex gap-2 px-5 py-3 border-t border-hairline shrink-0">
          <button type="button" onClick={() => void handleCopy()} className="flex-1 py-2.5 rounded-xl border-none bg-primary-700 text-white text-[13px] font-bold cursor-pointer hover:bg-primary-800 transition">
            공고 복사
          </button>
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-hairline bg-transparent text-[13px] text-ink-muted cursor-pointer hover:bg-canvas-soft transition">
            닫기
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
