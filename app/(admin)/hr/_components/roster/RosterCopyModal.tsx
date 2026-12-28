'use client';

import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyToClipboard } from '@/components/CopyText';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useModalKeyboard } from '@/lib/useModalKeyboard';
import { showMsg } from '@/lib/toast';
import { buildRosterNotice, DEFAULT_NOTICE_OPTIONS, type NoticeOptions, type RosterNotice } from '@/lib/roster/copyText';

const STORAGE_KEY = 'roster_copy_options';

const OPTION_LABELS: [keyof NoticeOptions, string][] = [
  ['phone', '전화번호'],
  ['breaks', '휴게시간'],
  ['everyTime', '모든 사람 시간 적기'],
];

function loadOptions(): NoticeOptions {
  try {
    return { ...DEFAULT_NOTICE_OPTIONS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return DEFAULT_NOTICE_OPTIONS;
  }
}

interface Props {
  notice: RosterNotice;
  onClose: () => void;
}

/** 근무 안내 복사 창 — 넣을 항목을 고르면 문구가 다시 만들어지고, 본문을 직접 고쳐 복사할 수도 있다 */
export default function RosterCopyModal({ notice, onClose }: Props) {
  useBodyScrollLock();
  const panelRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  useModalKeyboard({ active: true, onClose, containerRef: panelRef, initialFocusRef: copyRef });

  const [opts, setOpts] = useState<NoticeOptions>(loadOptions);
  const [hiddenShiftIds, setHiddenShiftIds] = useState<number[]>([]);
  // 본문을 직접 고친 내용 — null이면 옵션으로 만든 문구를 그대로 쓴다
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? buildRosterNotice(notice, opts, hiddenShiftIds);

  const parts = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of notice.days) for (const p of d.parts) if (p.assigned.length > 0) map.set(p.shiftId, p.label);
    return [...map];
  }, [notice]);

  const toggleOption = (key: keyof NoticeOptions) => {
    const next = { ...opts, [key]: !opts[key] };
    setOpts(next);
    setEdited(null);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 무시 */ }
  };
  const togglePart = (id: number) => {
    setHiddenShiftIds(prev => (prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]));
    setEdited(null);
  };

  const handleCopy = async () => {
    if (await copyToClipboard(text)) {
      showMsg('근무 안내를 복사했어요');
      onClose();
    } else {
      showMsg('복사에 실패했습니다. 본문을 직접 선택해 복사해주세요');
    }
  };

  const checkbox = (key: string | number, label: string, checked: boolean, onChange: () => void) => (
    <label key={key} className="flex items-center gap-1.5 py-1 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={onChange} className="w-4 h-4 accent-primary-700 cursor-pointer" />
      {label}
    </label>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="근무 안내 복사"
        className="bg-canvas w-full max-w-[460px] max-h-[90dvh] rounded-xl shadow-level-2 border border-hairline overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-hairline bg-canvas-soft shrink-0">
          <h3 className="m-0 text-[15px] font-bold text-ink">근무 안내 복사</h3>
          <button type="button" onClick={onClose} aria-label="닫기" className="bg-transparent border-none text-ink-faint text-[22px] cursor-pointer hover:text-ink transition w-8 h-8 flex items-center justify-center shrink-0">×</button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col gap-2">
          <div className="flex flex-wrap gap-x-4 text-[13px] text-ink-secondary">
            {OPTION_LABELS.map(([key, label]) => checkbox(key, label, opts[key], () => toggleOption(key)))}
          </div>
          {parts.length > 1 && (
            <div className="flex flex-wrap gap-x-4 text-[13px] text-ink-secondary border-t border-hairline pt-2">
              {parts.map(([id, label]) => checkbox(id, label, !hiddenShiftIds.includes(id), () => togglePart(id)))}
            </div>
          )}
          <textarea
            value={text}
            onChange={e => setEdited(e.target.value)}
            aria-label="근무 안내 본문"
            rows={14}
            className="select-text resize-none leading-relaxed w-full px-3 py-2 border border-hairline rounded-lg text-[13px] bg-canvas focus:outline-none focus:border-primary-700"
          />
          <p className="m-0 text-[11px] text-ink-muted break-keep">
            {edited === null ? '본문을 눌러 직접 고칠 수 있어요. 고친 글은 근무표에는 저장되지 않아요.' : '위쪽 항목을 바꾸면 직접 고친 본문은 새 문구로 바뀝니다.'}
          </p>
        </div>

        <div className="flex gap-2 px-5 py-3 border-t border-hairline shrink-0">
          <button ref={copyRef} type="button" onClick={() => void handleCopy()} className="flex-1 py-2.5 rounded-xl border-none bg-primary-700 text-white text-[13px] font-bold cursor-pointer hover:bg-primary-800 transition">
            복사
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
