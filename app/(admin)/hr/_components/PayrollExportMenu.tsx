'use client'

import { useEffect, useRef, useState } from 'react'

export interface ExportItem {
  key: string
  label: string
  sub: string
  onSelect: () => void
  disabled?: boolean
}

/** 급여 정산 내보내기 — 표 복사·CSV·신고 서식을 버튼 하나에 모은다 */
export default function PayrollExportMenu({ items, busy }: { items: ExportItem[]; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus() }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(v => !v)}
        disabled={busy}
        aria-expanded={open}
        className="min-h-9 px-3 rounded-xl bg-canvas border border-hairline text-[13px] font-bold text-ink-secondary cursor-pointer hover:bg-canvas-strong transition disabled:opacity-50"
      >
        {busy ? '불러오는 중' : '내보내기'} <span aria-hidden className="text-ink-faint">▾</span>
      </button>
      {open && (
        <ul className="absolute z-30 top-full right-0 mt-1 w-[min(300px,calc(100vw-32px))] m-0 p-1 list-none bg-canvas border border-hairline rounded-xl shadow-level-2">
          {items.map(item => (
            <li key={item.key}>
              <button
                type="button"
                disabled={item.disabled}
                onClick={() => { setOpen(false); item.onSelect() }}
                className="w-full min-h-11 px-3 py-2 rounded-lg border-none bg-transparent text-left cursor-pointer transition hover:bg-canvas-soft disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="block text-[13px] font-bold text-ink">{item.label}</span>
                <span className="block text-[11px] text-ink-muted break-keep">{item.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
