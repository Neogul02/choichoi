'use server'

import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { kstToday } from '@/lib/date'
import { canEditAvailability } from '@/lib/availability'
import { requireAuth, requireManagerOrAdmin, wrap } from './_base'
import type { ApiResponse } from '@/types/api'

const expected = (message: string) => Object.assign(new Error(message), { expected: true })
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** 로그인한 사람의 현재 인사 프로필 id — getMyStaffProfile과 같은 우선순위(확정 > 후보 > 그 외, 최근 것) */
async function myStaffId(userId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin.from('staff_profiles').select('id, status').eq('user_profile_id', userId)
  if (error) throw new Error(error.message)
  const rank = (s: string) => (s === 'confirmed' ? 0 : s === 'candidate' ? 1 : 2)
  const sorted = (data ?? []).sort((a, b) => rank(a.status) - rank(b.status) || b.id - a.id)
  return sorted[0]?.id ?? null
}

/** 내 근무 가능일 — { 'YYYY-MM-DD': true(가능) | false(불가) }, 없는 날은 미응답 */
export async function fetchMyAvailability(from: string, to: string): Promise<ApiResponse<Record<string, boolean>>> {
  return wrap(async () => {
    const user = await requireAuth()
    DateStr.parse(from); DateStr.parse(to)
    const staffId = await myStaffId(user.id)
    if (staffId == null) return {}
    const { data, error } = await supabaseAdmin
      .from('staff_availability')
      .select('avail_date, available')
      .eq('staff_id', staffId)
      .gte('avail_date', from)
      .lte('avail_date', to)
    if (error) throw new Error(error.message)
    return Object.fromEntries((data ?? []).map(r => [r.avail_date as string, r.available as boolean]))
  })
}

/** 내 근무 가능일 표시 — available이 null이면 지운다(미응답으로) */
export async function setMyAvailability(date: string, available: boolean | null): Promise<ApiResponse<null>> {
  return wrap(async () => {
    const user = await requireAuth()
    DateStr.parse(date)
    if (!canEditAvailability(date, kstToday())) throw expected('지난 날짜는 바꿀 수 없어요.')
    const staffId = await myStaffId(user.id)
    if (staffId == null) throw expected('인사에 등록된 뒤에 제출할 수 있어요.')
    const q = available === null
      ? supabaseAdmin.from('staff_availability').delete().eq('staff_id', staffId).eq('avail_date', date)
      : supabaseAdmin.from('staff_availability').upsert(
        { staff_id: staffId, avail_date: date, available, updated_at: new Date().toISOString() },
        { onConflict: 'staff_id,avail_date' },
      )
    const { error } = await q
    if (error) throw new Error(error.message)
    return null
  })
}

/** 근무 배정 화면용 — 그날 제출한 직원별 가능/불가 { staffId: boolean } */
export async function fetchAvailabilityForDate(date: string): Promise<ApiResponse<Record<number, boolean>>> {
  return wrap(async () => {
    await requireManagerOrAdmin()
    DateStr.parse(date)
    const { data, error } = await supabaseAdmin
      .from('staff_availability')
      .select('staff_id, available')
      .eq('avail_date', date)
    if (error) throw new Error(error.message)
    return Object.fromEntries((data ?? []).map(r => [r.staff_id as number, r.available as boolean]))
  })
}
