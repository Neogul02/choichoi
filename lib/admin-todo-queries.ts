// '오늘 할 일' 조회 — 통계 화면(관리자 전용)의 서버 컴포넌트가 쓴다. 액션으로 노출하지 않으려고 'use server' 밖에 둔다.
import { requireAdmin } from '@/app/actions/_base'
import { fetchHiringSource } from '@/app/actions/roster'
import { buildAdminTodos, PAYROLL_NOTICE_DAYS, type AdminTodo, type AdminTodoSource, type TodoPopup } from '@/lib/adminTodo'
import { queryOverdueUnsignedContracts } from '@/lib/contract-queries'
import { addDays, kstToday } from '@/lib/date'
import { selectAllRows } from '@/lib/selectAllRows'
import { supabaseAdmin } from '@/lib/supabase-admin-client'

export async function queryAdminTodos(): Promise<AdminTodo[]> {
  await requireAdmin()
  const today = kstToday()
  const oldest = addDays(today, -PAYROLL_NOTICE_DAYS)

  const [popupsRes, hiring, contracts] = await Promise.all([
    supabaseAdmin.from('popup_events').select('id, name, start_date, end_date, is_active').gte('end_date', oldest),
    fetchHiringSource(),
    queryOverdueUnsignedContracts(today),
  ])
  if (popupsRes.error) throw new Error(popupsRes.error.message)
  if (!hiring.success || !hiring.data) throw new Error(hiring.error ?? '근무 빈자리 조회 실패')
  const popups = (popupsRes.data ?? []) as TodoPopup[]

  const ended = popups.filter(p => p.end_date < today).map(p => p.id)
  const endedAssignments = ended.length === 0 ? [] : await selectAllRows<AdminTodoSource['endedAssignments'][number]>((from, to) =>
    supabaseAdmin.from('roster_assignments').select('popup_id, staff_id, work_date').in('popup_id', ended).order('id').range(from, to))
  const staffIds = [...new Set(endedAssignments.map(a => a.staff_id))]
  const payments = staffIds.length === 0 ? [] : await selectAllRows<AdminTodoSource['payments'][number]>((from, to) =>
    supabaseAdmin.from('payroll_payments').select('period_key, staff_id').in('staff_id', staffIds).order('id').range(from, to))

  return buildAdminTodos({ popups, hiring: hiring.data, contracts, endedAssignments, payments }, today)
}
