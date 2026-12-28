'use client'

import { memo, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import type { MenuItem } from '@/types/database'
import { formatPrice, getShortcutBadgeColors, hexWithAlpha } from '@/lib/utils'

/** 길게 눌러 결제 — 이만큼 누르고 있어야 결제된다(스치듯 누른 것과 구분되게) */
export const HOLD_MS = 600
/** 누른 채 이보다 움직이면 스크롤로 본다 */
const HOLD_MOVE_PX = 10

/**
 * 메뉴 카드 — 카드 전체가 담기 버튼이고, 담은 메뉴에만 빼기 버튼이 나온다.
 * onHold를 주면 길게 눌러 그 메뉴 1개를 바로 결제한다.
 *
 * 담을 때마다 부모(PosPageClient)가 다시 그려진다 — item·count·콜백이 모두 얕은 비교로 안정적이라
 * memo로 누른 카드만 다시 그린다.
 */
const MenuCard = memo(function MenuCard({ item, count, shortcutNumber, onIncrease, onDecrease, onHold }: {
  item: MenuItem
  count: number
  shortcutNumber: number
  onIncrease: (id: number) => void
  onDecrease: (id: number) => void
  onHold: ((id: number) => void) | null
}) {
  const [holding, setHolding] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startRef = useRef({ x: 0, y: 0 })
  // 길게 눌러 결제한 뒤 손을 떼며 따라오는 click이 메뉴를 또 담지 않게
  const heldRef = useRef(false)

  const cancelHold = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    setHolding(false)
  }
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current) }, [])

  const selected = count > 0
  const hasShortcut = shortcutNumber <= 9
  return (
    <motion.article
      whileTap={{ scale: 0.97 }}
      className={`relative min-h-[92px] overflow-hidden rounded-2xl transition-[background-color,box-shadow] duration-150 ${selected ? '' : 'bg-canvas shadow-level-1 hover:shadow-level-2'}`}
      style={selected ? {
        backgroundColor: hexWithAlpha(item.color, 0.18),
        boxShadow: `0 0 0 3px ${hexWithAlpha(item.color, 0.65)}`,
      } : undefined}
    >
      {holding && (
        <span
          aria-hidden
          className="animate-hold-fill absolute inset-0 origin-left"
          style={{ backgroundColor: hexWithAlpha(item.color, 0.35), animationDuration: `${HOLD_MS}ms` }}
        />
      )}
      <button
        type="button"
        aria-label={`${item.name} ${formatPrice(item.price)}원 담기${selected ? `, 지금 ${count}개` : ''}`}
        onPointerDown={(e) => {
          heldRef.current = false
          if (!onHold || !e.isPrimary || e.button !== 0) return
          startRef.current = { x: e.clientX, y: e.clientY }
          setHolding(true)
          timerRef.current = setTimeout(() => {
            heldRef.current = true
            cancelHold()
            onHold(item.id)
          }, HOLD_MS)
        }}
        onPointerMove={(e) => {
          if (timerRef.current && Math.hypot(e.clientX - startRef.current.x, e.clientY - startRef.current.y) > HOLD_MOVE_PX) cancelHold()
        }}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(e) => { if (onHold) e.preventDefault() }}
        onClick={() => {
          if (heldRef.current) { heldRef.current = false; return }
          onIncrease(item.id)
        }}
        className="absolute inset-0 flex w-full touch-manipulation select-none flex-col justify-between rounded-2xl border-none bg-transparent p-3 text-left cursor-pointer [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-primary-700 focus-visible:-outline-offset-2"
      >
        <span className={`flex items-start gap-1.5 ${hasShortcut ? 'pr-7' : ''}`}>
          <span aria-hidden className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full border-2 border-black/10" style={{ backgroundColor: item.color }} />
          <span className="line-clamp-2 min-w-0 text-[15px] font-bold leading-snug text-ink [overflow-wrap:anywhere]">{item.name}</span>
        </span>
        <span className="text-[17px] font-extrabold tabular-nums text-ink-secondary">{formatPrice(item.price)}원</span>
      </button>
      {hasShortcut && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-2 top-2 h-6 min-w-6 rounded-full border border-black/15 px-1.5 text-center text-[13px] font-black leading-[22px]"
          style={getShortcutBadgeColors(item.color)}
        >
          {shortcutNumber}
        </span>
      )}
      {selected && (
        <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1">
          <button
            type="button"
            onClick={() => onDecrease(item.id)}
            aria-label={`${item.name} 하나 빼기`}
            className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-xl border border-hairline bg-canvas text-xl font-semibold leading-none cursor-pointer active:bg-canvas-strong"
          >
            −
          </button>
          {/* key — 숫자만 바뀌면 iOS Safari가 다시 그리지 않을 때가 있어 요소를 새로 만든다 */}
          <motion.strong
            key={count}
            initial={{ scale: 1.25 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 16 }}
            className="pointer-events-none min-w-8 text-center text-[20px] font-black tabular-nums text-primary-700"
          >
            {count}
          </motion.strong>
        </div>
      )}
    </motion.article>
  )
})

export default MenuCard
