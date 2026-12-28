'use client'

import { useState } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'
import type { QueuedOrder } from '@/lib/orderQueue'
import { formatKSTTime, formatPrice } from '@/lib/utils'

/** 저장 대기 주문 — 결제 버튼 위 한 줄. 펼치면 주문마다 결제 시각·금액을 보고 잘못 담긴 것을 지울 수 있다 */
export default function PendingOrders({ queue, total, flushing, rejected, onRetry, onDiscard }: {
  queue: QueuedOrder[]
  total: number
  flushing: boolean
  rejected: string | null
  onRetry: () => void
  onDiscard: (requestId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<QueuedOrder | null>(null)
  return (
    <section aria-label="저장 대기 주문" className="rounded-2xl bg-warn-soft text-label overflow-hidden">
      {open && (
        <ul className="m-0 p-0 list-none max-h-[30dvh] overflow-y-auto overscroll-contain">
          {queue.map((o) => (
            <li key={o.requestId} className="flex items-center gap-3 pl-4 pr-2 py-1 text-[13px]">
              <span className="shrink-0 tabular-nums text-label-2">{formatKSTTime(o.paidAt)}</span>
              <span className="min-w-0 flex-1 truncate">{o.items.map((i) => `${i.name} ${i.count}`).join(', ')}</span>
              <strong className="shrink-0 tabular-nums">{formatPrice(o.totalPrice)}원</strong>
              <button type="button" onClick={() => setTarget(o)} className="min-h-10 px-2 border-none bg-transparent text-[13px] font-semibold text-danger cursor-pointer">지우기</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 pl-4 pr-2 py-1">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="min-w-0 flex-1 min-h-10 border-none bg-transparent p-0 text-left cursor-pointer">
          <span className="block text-[13px] font-semibold text-warn">저장 대기 {queue.length}건 · {formatPrice(total)}원</span>
          <span className="block text-[12px] text-label-2 truncate">{rejected ?? '연결되면 자동으로 저장돼요'}</span>
        </button>
        <button type="button" onClick={onRetry} disabled={flushing} className="shrink-0 min-h-10 px-3 rounded-xl border-none bg-canvas text-[13px] font-semibold text-warn cursor-pointer disabled:opacity-60">
          {flushing ? '저장 중…' : '지금 저장'}
        </button>
      </div>
      <ConfirmDialog
        open={target != null}
        title="저장 대기 주문을 지울까요?"
        description={target ? `${formatKSTTime(target.paidAt)} ${formatPrice(target.totalPrice)}원 주문이 매출에 들어가지 않아요. 응답만 끊겼다면 이미 저장됐을 수 있으니 최근 주문도 확인해 주세요.` : undefined}
        confirmLabel="지우기"
        danger
        onConfirm={() => { if (target) onDiscard(target.requestId); setTarget(null) }}
        onClose={() => setTarget(null)}
      />
    </section>
  )
}
