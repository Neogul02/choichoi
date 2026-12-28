'use client'

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cancelShiftRequest, createShiftRequest } from '@/app/actions/shiftRequests'
import type { StaffDayDetail } from '@/app/actions/payroll'
import TimeOfDayField from '@/components/TimeOfDayField'
import { Button, Segmented } from '@/components/ios'
import { monthDayLabel } from '@/lib/nextShift'
import { shiftRequestProblem, shiftRequestSummary, type ShiftRequest, type ShiftRequestKind } from '@/lib/shiftRequest'
import { showMsg } from '@/lib/toast'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { useModalKeyboard } from '@/lib/useModalKeyboard'

/** 예정 근무를 눌러 빼 달라거나 시간을 바꿔 달라고 요청한다. 기다리는 요청이 있으면 취소만 보여 준다 */
export default function ShiftRequestModal({ shift, pending, today, onClose, onChanged }: {
  shift: StaffDayDetail
  pending: ShiftRequest | null
  today: string
  onClose: () => void
  onChanged: () => void
}) {
  const [kind, setKind] = useState<ShiftRequestKind>('off')
  const [wantStart, setWantStart] = useState(shift.startTime)
  const [wantEnd, setWantEnd] = useState(shift.endTime)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useBodyScrollLock()
  useModalKeyboard({ active: true, onClose: () => { if (!busy) onClose() }, containerRef: panelRef })

  const problem = shiftRequestProblem({ kind, workDate: shift.date, today, startTime: shift.startTime, endTime: shift.endTime, wantStart, wantEnd })

  const run = async (action: () => Promise<{ success: boolean; error?: string }>, done: string) => {
    setBusy(true)
    const r = await action().catch(() => ({ success: false, error: '연결이 끊겼어요. 다시 시도해 주세요.' }))
    setBusy(false)
    if (!r.success) { showMsg(r.error ?? '요청하지 못했어요. 다시 시도해 주세요.'); return }
    showMsg(done)
    onChanged()
    onClose()
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-4"
      role="dialog" aria-modal="true" aria-labelledby="shift-request-title"
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div ref={panelRef} className="flex max-h-[90dvh] w-full max-w-[420px] flex-col gap-4 overflow-y-auto rounded-t-[20px] bg-canvas px-5 pt-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:rounded-[20px]">
        <div>
          <h2 id="shift-request-title" className="m-0 text-[20px] font-bold text-label">{pending ? '기다리는 요청' : '근무 변경 요청'}</h2>
          <p className="m-0 mt-1 text-[15px] text-label-2 tabular-nums">{monthDayLabel(shift.date)} {shift.startTime}~{shift.endTime}</p>
        </div>

        {pending ? (
          <>
            <p className="m-0 text-[15px] leading-relaxed text-label">
              {shiftRequestSummary(pending)}
              {pending.reason && <span className="block text-label-2">{pending.reason}</span>}
            </p>
            <div className="flex gap-3">
              <Button variant="gray" className="flex-1" onClick={onClose} disabled={busy}>닫기</Button>
              <Button className="flex-1" onClick={() => run(() => cancelShiftRequest(pending.id), '요청을 취소했어요')} disabled={busy}>요청 취소</Button>
            </div>
          </>
        ) : (
          <>
            <Segmented<ShiftRequestKind> label="요청 종류" options={[['off', '근무 빼기'], ['time', '시간 바꾸기']] as const} value={kind} onChange={setKind} />
            {kind === 'time' && (
              <div className="flex flex-wrap items-center gap-2 text-[15px] text-label">
                <TimeOfDayField value={wantStart} onChange={setWantStart} ariaLabel="원하는 시작" />
                ~
                <TimeOfDayField value={wantEnd} onChange={setWantEnd} ariaLabel="원하는 끝" />
              </div>
            )}
            <label className="flex flex-col gap-1.5 text-[13px] text-label-2">
              이유 (선택)
              <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={200} rows={2} placeholder="예: 병원 예약이 있어요"
                className="resize-none rounded-[10px] border border-hairline bg-white px-3 py-2 text-[16px] text-label outline-none focus:border-tint" />
            </label>
            <p className="m-0 text-[13px] text-label-2">관리자가 승인해야 근무표가 바뀌어요.</p>
            <div className="flex gap-3">
              <Button variant="gray" className="flex-1" onClick={onClose} disabled={busy}>취소</Button>
              <Button className="flex-1" disabled={busy || problem != null}
                onClick={() => run(() => createShiftRequest({ assignmentId: shift.assignmentId, kind, wantStart: kind === 'time' ? wantStart : null, wantEnd: kind === 'time' ? wantEnd : null, reason }), '요청을 보냈어요')}>
                {busy ? '보내는 중' : '요청 보내기'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
