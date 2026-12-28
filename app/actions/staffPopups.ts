'use server'

import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { wrap, requireAdmin } from './_base'
import { joinStaffToPopup } from '@/lib/staff-popup-join'
import type { ApiResponse } from '@/types/api'
import type { StaffPopupAssignment } from '@/types/database'

/** 전체 직원↔팝업 배정 매핑 — HR 부트스트랩에서 한 번에 프리페치, 클라이언트에서 Map으로 가공 */
export async function fetchStaffPopupAssignments(): Promise<ApiResponse<StaffPopupAssignment[]>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('staff_popup_assignments')
      .select('id, staff_id, popup_id, created_at')
    if (error) throw new Error(error.message)
    return (data ?? []) as StaffPopupAssignment[]
  })
}

/** 단일 배정 — 팝업이 선택된 상태에서 신규 직원 등록 시 자동 호출. 이미 배정돼 있으면 조용히 무시 */
export async function assignStaffToPopup(staffId: number, popupId: number): Promise<ApiResponse<{ added: number }>> {
  return wrap(async () => {
    await requireAdmin()
    return joinStaffToPopup([staffId], popupId)
  })
}

/** 일괄 배정 — "기존 근무자 추가" 확인 시 호출. 퇴사 처리된 사람을 다시 부르면 확정으로 되돌린다(퇴사 상태는 근무표에 넣을 수 없다) */
export async function bulkAssignStaffToPopup(staffIds: number[], popupId: number): Promise<ApiResponse<{ added: number }>> {
  return wrap(async () => {
    await requireAdmin()
    if (staffIds.length === 0) return { added: 0 }
    const result = await joinStaffToPopup(staffIds, popupId)
    const { error } = await supabaseAdmin.from('staff_profiles')
      .update({ status: 'confirmed', updated_at: new Date().toISOString() })
      .in('id', staffIds).eq('status', 'inactive')
    if (error) throw new Error(error.message)
    return result
  })
}

/**
 * 팝업 기간 기반 자동 분류 — 이 팝업에 배정된 캐셔(roster_assignments.popup_id로 직접 확정)와,
 * 팝업 기간 중 근무한 주방 직원(주방은 특정 팝업에 속하지 않으므로 popup_id가 항상 null이라
 * 날짜 범위로만 판단)을 이 팝업에 자동 배정한다. 이미 배정된 직원은 upsert ignoreDuplicates로
 * 조용히 건너뛴다 — 여러 번 실행해도 안전.
 */
export async function classifyStaffByPopupSchedule(popupId: number): Promise<ApiResponse<{ added: number }>> {
  return wrap(async () => {
    await requireAdmin()
    const { data: popup, error: popupError } = await supabaseAdmin
      .from('popup_events')
      .select('id, start_date, end_date')
      .eq('id', popupId)
      .maybeSingle()
    if (popupError) throw new Error(popupError.message)
    if (!popup) throw new Error('팝업을 찾을 수 없습니다.')

    const [cashierRes, kitchenRes] = await Promise.all([
      supabaseAdmin.from('roster_assignments').select('staff_id').eq('popup_id', popupId),
      supabaseAdmin.from('roster_assignments').select('staff_id')
        .eq('staff_role', 'kitchen')
        .gte('work_date', popup.start_date)
        .lte('work_date', popup.end_date),
    ])
    if (cashierRes.error) throw new Error(cashierRes.error.message)
    if (kitchenRes.error) throw new Error(kitchenRes.error.message)

    const staffIds = [...new Set([...(cashierRes.data ?? []), ...(kitchenRes.data ?? [])].map(a => a.staff_id))]
    if (staffIds.length === 0) return { added: 0 }

    const { data, error } = await supabaseAdmin
      .from('staff_popup_assignments')
      .upsert(staffIds.map(staffId => ({ staff_id: staffId, popup_id: popupId })), { onConflict: 'staff_id,popup_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw new Error(error.message)
    return { added: (data ?? []).length }
  })
}
