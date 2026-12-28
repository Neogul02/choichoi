'use server'

import { after } from 'next/server'
import { z } from 'zod'
import { AuthError, ExpectedError, requireAdmin, requireAuth, wrap } from './_base'
import { kstToday } from '@/lib/date'
import { notifyDiscord } from '@/lib/discord'
import { monthDayLabel } from '@/lib/nextShift'
import { isMissingTable, sameShift, SHIFT_REQUEST_COLUMNS, shiftRequestProblem, shiftRequestSummary, type ShiftRequest } from '@/lib/shiftRequest'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import type { ApiResponse } from '@/types/api'

const TimeSchema = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
const CreateSchema = z.object({
  assignmentId: z.number().int().positive(),
  kind: z.enum(['off', 'time']),
  wantStart: TimeSchema.nullable(),
  wantEnd: TimeSchema.nullable(),
  reason: z.string().trim().max(200),
})
const IdSchema = z.number().int().positive()

/** 배정 한 건의 지금 시간 — 시간이 비어 있으면 파트 기본 시간 */
async function loadAssignment(id: number) {
  const { data, error } = await supabaseAdmin
    .from('roster_assignments')
    .select('id, work_date, staff_id, start_time, end_time, staff_profiles (name, user_profile_id), roster_shifts!roster_assignments_shift_id_fkey (start_time, end_time)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const staff = data.staff_profiles as unknown as { name: string; user_profile_id: string | null } | null
  const shift = data.roster_shifts as unknown as { start_time: string; end_time: string } | null
  return {
    id: data.id as number, work_date: data.work_date as string, staff_id: data.staff_id as number, staff,
    start_time: (data.start_time ?? shift?.start_time ?? '00:00') as string,
    end_time: (data.end_time ?? shift?.end_time ?? '00:00') as string,
  }
}

/** 내 앞으로의 근무에 낸 요청. 표가 아직 없으면 null — 화면이 요청 버튼을 숨긴다 */
export async function fetchMyShiftRequests(): Promise<ApiResponse<ShiftRequest[] | null>> {
  return wrap(async () => {
    const user = await requireAuth()
    const { data: staff, error: staffError } = await supabaseAdmin.from('staff_profiles').select('id').eq('user_profile_id', user.id)
    if (staffError) throw new Error(staffError.message)
    const { data, error } = await supabaseAdmin
      .from('shift_change_requests')
      .select(SHIFT_REQUEST_COLUMNS)
      .in('staff_id', (staff ?? []).map(s => s.id))
      .gte('work_date', kstToday())
      .order('id', { ascending: false })
    if (isMissingTable(error)) return null
    if (error) throw new Error(error.message)
    return data as ShiftRequest[]
  })
}

/** 본인 근무만 요청할 수 있다. 승인 전에는 근무표가 바뀌지 않는다 */
export async function createShiftRequest(input: z.input<typeof CreateSchema>): Promise<ApiResponse<ShiftRequest>> {
  return wrap(async () => {
    const user = await requireAuth()
    const parsed = CreateSchema.safeParse(input)
    if (!parsed.success) throw new ExpectedError('요청 내용을 다시 확인해 주세요.')
    const { assignmentId, kind, wantStart, wantEnd, reason } = parsed.data
    const a = await loadAssignment(assignmentId)
    if (!a) throw new ExpectedError('근무표가 바뀌었어요. 새로고침해 주세요.')
    if (a.staff?.user_profile_id !== user.id) throw new AuthError('권한이 없습니다.')
    const problem = shiftRequestProblem({ kind, workDate: a.work_date, today: kstToday(), startTime: a.start_time, endTime: a.end_time, wantStart, wantEnd })
    if (problem) throw new ExpectedError(problem)

    const { data, error } = await supabaseAdmin
      .from('shift_change_requests')
      .insert([{
        assignment_id: a.id, staff_id: a.staff_id, work_date: a.work_date, start_time: a.start_time, end_time: a.end_time,
        kind, want_start: kind === 'time' ? wantStart : null, want_end: kind === 'time' ? wantEnd : null, reason,
      }])
      .select(SHIFT_REQUEST_COLUMNS)
      .single()
    if (error?.code === '23505') throw new ExpectedError('이미 요청한 근무예요.')
    if (error) throw new Error(error.message)
    const req = data as ShiftRequest
    after(() => notifyDiscord('edit', '🙋 근무 변경 요청', `**${a.staff?.name}** 님 · ${monthDayLabel(a.work_date)} ${shiftRequestSummary(req)}`,
      reason ? [{ name: '이유', value: reason }] : undefined, '/stats'))
    return req
  })
}

/** 기다리는 내 요청 거두기 */
export async function cancelShiftRequest(id: number): Promise<ApiResponse<void>> {
  return wrap(async () => {
    const user = await requireAuth()
    const { data: staff, error: staffError } = await supabaseAdmin.from('staff_profiles').select('id').eq('user_profile_id', user.id)
    if (staffError) throw new Error(staffError.message)
    const { data, error } = await supabaseAdmin
      .from('shift_change_requests')
      .update({ status: 'cancelled', decided_at: new Date().toISOString() })
      .eq('id', IdSchema.parse(id)).eq('status', 'pending').in('staff_id', (staff ?? []).map(s => s.id))
      .select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new ExpectedError('이미 처리된 요청이에요. 새로고침해 주세요.')
  })
}

/** 승인하면 그 근무만 빼거나 시간을 바꾼다. 요청 뒤 근무표가 바뀌었으면 덮어쓰지 않고 알린다 */
export async function decideShiftRequest(id: number, approve: boolean): Promise<ApiResponse<void>> {
  return wrap(async () => {
    const user = await requireAdmin()
    const reqId = IdSchema.parse(id)
    // 먼저 상태를 잡아 두 관리자가 동시에 눌러도 한 번만 반영된다
    const { data, error } = await supabaseAdmin
      .from('shift_change_requests')
      .update({ status: approve ? 'approved' : 'rejected', decided_at: new Date().toISOString(), decided_by: user.id })
      .eq('id', reqId).eq('status', 'pending')
      .select(SHIFT_REQUEST_COLUMNS)
    if (error) throw new Error(error.message)
    const req = data?.[0] as ShiftRequest | undefined
    if (!req) throw new ExpectedError('이미 처리된 요청이에요.')
    if (!approve) return

    try {
      const a = req.assignment_id == null ? null : await loadAssignment(req.assignment_id)
      if (!a || !sameShift(req, a)) throw new ExpectedError('요청 뒤에 근무표가 바뀌었어요. 거절하고 근무표에서 직접 고쳐 주세요.')
      if (a.work_date < kstToday()) throw new ExpectedError('이미 지난 근무예요. 근무표에서 직접 고쳐 주세요.')
      const table = supabaseAdmin.from('roster_assignments')
      const { data: changed, error: applyError } = await (req.kind === 'off'
        ? table.delete()
        : table.update({ start_time: req.want_start, end_time: req.want_end })
      ).eq('id', a.id).eq('staff_id', req.staff_id).eq('work_date', req.work_date).select('id')
      if (applyError?.code === '23503') throw new ExpectedError('출근 기록이 있는 근무라 뺄 수 없어요.')
      if (applyError) throw new Error(applyError.message)
      if (!changed?.length) throw new ExpectedError('요청 뒤에 근무표가 바뀌었어요. 거절하고 근무표에서 직접 고쳐 주세요.')
    } catch (e) {
      // 근무표에 반영하지 못했으면 다시 기다리는 상태로 — 승인됐다고 잘못 보이지 않게
      await supabaseAdmin.from('shift_change_requests').update({ status: 'pending', decided_at: null, decided_by: null }).eq('id', reqId)
      throw e
    }
  })
}
