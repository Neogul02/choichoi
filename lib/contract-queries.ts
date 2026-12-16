// 근로계약서 서명 대기 조회 — Cron 라우트(CRON_SECRET 확인 후)가 쓴다.
// 'use server' 파일에 두면 인증 없이 호출 가능한 액션으로 노출되므로 여기 둔다. 호출하는 쪽이 권한을 검사할 것.

import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { utcToKstDateStr } from '@/lib/date'
import { overdueUnsigned } from '@/lib/contractReminder'

export interface OverdueContract {
  id: string
  name: string
  waitingDays: number
  /** 발급일(KST) */
  issuedDate: string
}

export async function queryOverdueUnsignedContracts(todayKst: string): Promise<OverdueContract[]> {
  const { data, error } = await supabaseAdmin
    .from('contracts')
    .select('id, worker_id, worker_signed_at, issued_at')
    .is('worker_signed_at', null)
  if (error) throw new Error(error.message)
  const overdue = overdueUnsigned(data ?? [], todayKst)
  if (overdue.length === 0) return []

  const ids = [...new Set(overdue.map(c => c.worker_id))]
  const { data: staff, error: staffError } = await supabaseAdmin
    .from('staff_profiles')
    .select('id, name, status')
    .in('id', ids)
  if (staffError) throw new Error(staffError.message)
  // 퇴사자 계약서까지 매일 알리면 소음이 된다 — 재직·후보만
  const byId = new Map((staff ?? []).filter(s => s.status !== 'inactive').map(s => [s.id, s.name as string]))
  return overdue
    .filter(c => byId.has(c.worker_id))
    .map(c => ({ id: c.id, name: byId.get(c.worker_id)!, waitingDays: c.waitingDays, issuedDate: utcToKstDateStr(c.issued_at) }))
}
