import { supabaseAdmin } from '@/lib/supabase-admin-client'

export type PopupDayRow = { sale_date: string; popup_key: number; revenue: number | string; orders: number | string; corrected: boolean }

/** 팝업별 하루 매출 — 정정(전산값) > POS 우선순위는 DB 함수 get_popup_day_sales 한 곳에 있다 */
export async function getPopupDaySales(startDate: string, endDate: string, popupId?: number): Promise<PopupDayRow[]> {
  let query = supabaseAdmin.rpc('get_popup_day_sales', { p_start: startDate, p_end: endDate })
  if (popupId != null) query = query.eq('popup_key', popupId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as PopupDayRow[]
}
