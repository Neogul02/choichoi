'use client';

import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useModalKeyboard } from '@/lib/useModalKeyboard';

/**
 * 설정 화면 공용 시트 — 폰에서는 아래에서 올라오는 시트, 넓은 화면에서는 가운데 창.
 * 목록 줄에 버튼을 여러 개 늘어놓지 않고, 줄을 누르면 여기서 고치고 지운다(폰에서 버튼이 넘치던 문제).
 * 위쪽 막대: 왼쪽 '취소', 가운데 제목, 오른쪽 주 동작(저장·추가) — iOS 시트와 같은 자리.
 */
export default function SettingsSheet({ title, onClose, action, closeLabel = '취소', children }: {
  title: string;
  /** 고칠 게 없는 보기 전용 시트는 '닫기' */
  closeLabel?: string;
  onClose: () => void;
  /** 오른쪽 위 주 동작 — form 제출 버튼이면 type='submit' + form 속성으로 연결한다 */
  action?: ReactNode;
  children: ReactNode;
}) {
  useBodyScrollLock();
  const panelRef = useRef<HTMLDivElement>(null);
  useModalKeyboard({ active: true, onClose, containerRef: panelRef });

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6">
      <motion.div
        className="absolute inset-0 bg-black/40"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}
        onClick={onClose}
        aria-hidden
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        className="relative w-full sm:max-w-[520px] max-h-[92dvh] flex flex-col bg-grouped rounded-t-[14px] sm:rounded-[14px] shadow-[0_-8px_40px_rgba(0,0,0,0.18)] overflow-hidden"
      >
        {/* 손잡이 — 시트라는 걸 알려주는 표시(끌어 닫기는 지원하지 않고, 바깥을 누르거나 취소로 닫는다) */}
        <div aria-hidden className="sm:hidden mx-auto mt-1.5 h-[5px] w-9 rounded-full bg-label-3/60" />
        <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 h-[52px] shrink-0">
          <button type="button" onClick={onClose}
            className="justify-self-start h-11 -ml-2 px-2 border-0 bg-transparent text-[17px] text-tint cursor-pointer active:opacity-60 focus-visible:outline-2 focus-visible:outline-tint rounded-lg">
            {closeLabel}
          </button>
          <h2 className="m-0 text-[17px] font-semibold text-label truncate max-w-[56vw] sm:max-w-[280px]">{title}</h2>
          <div className="justify-self-end">{action}</div>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-1 flex flex-col gap-6 select-text">
          {children}
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}

/** 시트 오른쪽 위 주 동작 버튼 (iOS 시트의 굵은 '완료' 자리) */
export function SheetAction({ form, disabled, children }: { form: string; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="submit" form={form} disabled={disabled}
      className="h-11 -mr-2 px-2 border-0 bg-transparent text-[17px] font-semibold text-tint cursor-pointer disabled:opacity-35 disabled:cursor-default active:opacity-60 focus-visible:outline-2 focus-visible:outline-tint rounded-lg">
      {children}
    </button>
  );
}

/** 그룹 안 입력 줄 전용 입력칸 스타일 — 오른쪽 정렬 값 칸 */
export const sheetInputCls =
  'min-w-0 flex-1 h-[44px] border-0 bg-transparent text-[16px] text-label text-right caret-tint placeholder:text-label-3 outline-none';
