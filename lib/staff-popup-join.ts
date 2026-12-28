import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { kstToday } from '@/lib/date'
import { homePopupAfterJoin } from '@/lib/staffPopups'

/**
 * 캐셔를 팝업에 넣는다 — 배정 이력을 남기고, 소속이 없거나 끝난 팝업이면 대표 소속도 이 팝업으로 옮긴다.
 * 근무표에 넣을 때마다 불려서 따로 '팝업에 추가'하지 않아도 된다. 이미 있던 사람은 첫 upsert 한 번으로 끝난다.
 * 권한 확인은 부르는 액션이 한다.
 */
export async function joinStaffToPopup(staffIds: number[], popupId: number): Promise<{ added: number }> {
  if (staffIds.length === 0) return { added: 0 }
  const { data, error } = await supabaseAdmin
    .from('staff_popup_assignments')
    .upsert(staffIds.map(staffId => ({ staff_id: staffId, popup_id: popupId })), { onConflict: 'staff_id,popup_id', ignoreDuplicates: true })
    .select('staff_id')
  if (error) throw new Error(error.message)
  const added = (data ?? []).map(r => r.staff_id as number)
  if (added.length === 0) return { added: 0 }

  const [staffRes, popupRes] = await Promise.all([
    supabaseAdmin.from('staff_profiles').select('id, popup_id').eq('staff_role', 'cashier').in('id', added),
    supabaseAdmin.from('popup_events').select('id, end_date'),
  ])
  if (staffRes.error) throw new Error(staffRes.error.message)
  if (popupRes.error) throw new Error(popupRes.error.message)
  const popups = popupRes.data ?? []
  const target = popups.find(p => p.id === popupId)
  if (!target) return { added: added.length }
  const today = kstToday()
  const moving = (staffRes.data ?? []).filter(s => homePopupAfterJoin(s.popup_id, target, popups, today) !== s.popup_id).map(s => s.id)
  if (moving.length > 0) {
    const { error: moveError } = await supabaseAdmin.from('staff_profiles').update({ popup_id: popupId }).in('id', moving)
    if (moveError) throw new Error(moveError.message)
  }
  return { added: added.length }
}
