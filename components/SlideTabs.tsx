'use client'

import { useId } from 'react'
import { motion, MotionConfig } from 'framer-motion'

/** 관리 화면의 묶음 버튼 — 고른 칸의 초록 배경이 옆 칸으로 미끄러져 무엇이 바뀌었는지 눈이 따라간다 */
export default function SlideTabs<T extends string>({ options, value, onChange, label, size = 'md', fill = false, className = '' }: {
  options: readonly { key: T; label: string; count?: number; disabled?: boolean; title?: string }[]
  /** 고른 칸 — 어느 것도 아니면 null */
  value: T | null
  onChange: (key: T) => void
  label: string
  size?: 'sm' | 'md'
  /** 칸을 똑같이 나눠 가로를 채운다(폰 위쪽 탭) */
  fill?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <MotionConfig reducedMotion="user">
      <div role="group" aria-label={label} className={`flex rounded-xl border border-hairline bg-canvas p-[3px] shadow-level-1 ${fill ? '' : 'w-fit'} ${className}`}>
        {options.map((o) => {
          const on = o.key === value
          return (
            <button
              key={o.key}
              type="button"
              aria-pressed={on}
              disabled={o.disabled}
              title={o.title}
              onClick={() => onChange(o.key)}
              className={`relative rounded-[9px] border-none bg-transparent font-bold whitespace-nowrap cursor-pointer transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed ${fill ? 'flex-1 min-w-0 px-1' : ''} ${
                size === 'sm' ? `min-h-8 md:min-h-7 text-[12px] ${fill ? '' : 'px-2.5'}` : `min-h-9 text-[13px] ${fill ? '' : 'px-3 md:px-4'}`
              } ${on ? 'text-white' : 'text-ink-muted hover:text-ink'}`}
            >
              {on && <motion.span layoutId={id} transition={{ type: 'spring', stiffness: 520, damping: 40 }} className="absolute inset-0 rounded-[9px] bg-primary-700" />}
              <span className="relative">
                {o.label}
                {o.count != null && <span className={`ml-1 text-[11px] ${on ? 'opacity-75' : 'text-ink-faint'}`}>{o.count}</span>}
              </span>
            </button>
          )
        })}
      </div>
    </MotionConfig>
  )
}
