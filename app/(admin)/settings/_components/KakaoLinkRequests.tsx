'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { decideKakaoLinkRequest, fetchKakaoLinkRequests, type KakaoLinkRequestRow } from '@/app/actions/kakao'
import { formatPhoneNumber } from '@/lib/utils'
import { utcToKst } from '@/lib/date'
import ConfirmDialog from '@/components/ConfirmDialog'
import { Group, Row } from '@/components/ios'

function requestedAt(iso: string): string {
  const d = utcToKst(iso)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/**
 * 카카오 연동 요청 — 직원이 카카오로 처음 들어와 전화번호·생년월일로 찾은 계정. 승인하면 그 계정에 카카오가 붙는다.
 * 요청이 없으면 아무것도 그리지 않는다. onApproved로 위 계정 목록의 카카오 표시를 바로 갱신한다.
 */
export default function KakaoLinkRequests({ onApproved }: { onApproved: (userId: string) => void }) {
  const [requests, setRequests] = useState<KakaoLinkRequestRow[]>([])
  const [busyId, setBusyId] = useState<number | null>(null)
  const [rejectTarget, setRejectTarget] = useState<KakaoLinkRequestRow | null>(null)

  useEffect(() => {
    fetchKakaoLinkRequests().then(r => { if (r.success && r.data) setRequests(r.data) })
  }, [])

  const decide = async (req: KakaoLinkRequestRow, approve: boolean) => {
    setBusyId(req.id)
    const r = await decideKakaoLinkRequest(req.id, approve)
    setBusyId(null)
    setRejectTarget(null)
    if (!r.success) { toast.error(r.error ?? '처리하지 못했어요.'); return }
    setRequests(prev => prev.filter(x => x.id !== req.id))
    if (approve) {
      onApproved(req.userId)
      toast.success(`${req.name} 님 계정에 카카오를 연결했어요`)
    } else {
      toast.success('연동 요청을 거절했어요')
    }
  }

  if (requests.length === 0) return null

  return (
    <>
      <Group header={`카카오 연동 요청 ${requests.length}`} footer='직원이 전화번호·생년월일로 찾은 계정이에요. 본인이 맞는지 확인하고 승인해 주세요. 승인하면 카카오로 바로 로그인돼요.'>
        {requests.map(req => (
          <Row key={req.id}>
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-[16px] leading-snug text-label'>{req.name}</span>
              <span className='block truncate text-[13px] leading-snug text-label-2 tabular-nums'>
                {req.phone ? formatPhoneNumber(req.phone) : '전화번호 없음'} · 카카오 {req.kakaoNickname ?? '이름 없음'} · {requestedAt(req.createdAt)}
              </span>
            </span>
            <button type='button' onClick={() => setRejectTarget(req)} disabled={busyId === req.id}
              className='shrink-0 h-8 px-3 rounded-full border-0 bg-fill text-[14px] font-semibold text-label-2 cursor-pointer disabled:opacity-40'>
              거절
            </button>
            <button type='button' onClick={() => decide(req, true)} disabled={busyId === req.id}
              className='shrink-0 h-8 px-3 rounded-full border-0 bg-tint text-[14px] font-semibold text-white cursor-pointer disabled:opacity-40'>
              {busyId === req.id ? '처리 중…' : '승인'}
            </button>
          </Row>
        ))}
      </Group>
      <ConfirmDialog
        open={rejectTarget != null}
        title='연동 요청을 거절할까요?'
        description={rejectTarget ? `${rejectTarget.name} 님 계정에 카카오가 연결되지 않아요. 본인이라면 다시 요청하거나 비밀번호로 연결할 수 있어요.` : undefined}
        confirmLabel='거절'
        danger
        busy={busyId != null}
        onConfirm={() => { if (rejectTarget) void decide(rejectTarget, false) }}
        onClose={() => setRejectTarget(null)}
      />
    </>
  )
}
