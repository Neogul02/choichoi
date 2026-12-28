'use server'

import { z } from 'zod'
import { requireAdmin, wrap } from './_base'
import { importRosterShifts } from './roster'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { kstToday } from '@/lib/date'
import { computeOpenings } from '@/lib/roster/hiring'
import { duplicateNameIds } from '@/lib/roster/shiftImport'
import { isPlaceholderShift, popupPrepItems, type PrepItem } from '@/lib/popupPrep'
import { selectAllRows } from '@/lib/selectAllRows'
import { shiftFollowsPopupPeriod } from '@/lib/popupPeriod'
import type { ApiResponse } from '@/types/api'
import type { PopupEvent, RosterShift } from '@/types/database'

const IdSchema = z.number().int().positive()

/** 팝업 하나의 오픈 준비 상태 — 설정 > 팝업 시트 */
export async function fetchPopupPrep(popupId: number): Promise<ApiResponse<PrepItem[]>> {
  return wrap(async () => {
    await requireAdmin()
    const id = IdSchema.parse(popupId)
    const [popupRes, menuRes, hiddenRes, priceRes, shiftRes, closedRes] = await Promise.all([
      supabaseAdmin.from('popup_events').select('*').eq('id', id).maybeSingle(),
      supabaseAdmin.from('menu_items').select('id').eq('is_active', true),
      supabaseAdmin.from('popup_menu_hidden').select('menu_item_id').eq('popup_id', id),
      supabaseAdmin.from('popup_menu_prices').select('menu_item_id').eq('popup_id', id),
      supabaseAdmin.from('roster_shifts').select('*').eq('popup_id', id).eq('staff_role', 'cashier'),
      supabaseAdmin.from('popup_closed_days').select('popup_id, closed_date, reason').eq('popup_id', id),
    ])
    for (const r of [popupRes, menuRes, hiddenRes, priceRes, shiftRes, closedRes]) if (r.error) throw new Error(r.error.message)
    const popup = popupRes.data as PopupEvent | null
    if (!popup) throw new Error('팝업을 찾을 수 없습니다.')
    const shifts = (shiftRes.data ?? []) as RosterShift[]
    const shiftIds = shifts.map(s => s.id)
    const today = kstToday()

    const [assignments, requirements] = shiftIds.length === 0 ? [[], []] : await Promise.all([
      selectAllRows<{ work_date: string; shift_id: number }>((from, to) => supabaseAdmin
        .from('roster_assignments').select('work_date, shift_id').in('shift_id', shiftIds).gte('work_date', today).order('id').range(from, to)),
      selectAllRows<{ work_date: string; shift_id: number; required: number }>((from, to) => supabaseAdmin
        .from('roster_shift_requirements').select('work_date, shift_id, required').in('shift_id', shiftIds).gte('work_date', today).order('id').range(from, to)),
    ])
    const openings = computeOpenings({ popups: [popup], shifts, assignments, requirements, closedDays: closedRes.data ?? [] }, today)[0]

    const activeIds = new Set((menuRes.data ?? []).map(m => m.id as number))
    const hiddenCount = (hiddenRes.data ?? []).filter(h => activeIds.has(h.menu_item_id)).length
    return popupPrepItems({
      popup, shifts, hiddenCount,
      sellingCount: activeIds.size - hiddenCount,
      priceCount: (priceRes.data ?? []).filter(p => activeIds.has(p.menu_item_id)).length,
      totalRequired: openings?.totalRequired ?? 0,
      totalShort: openings?.totalShort ?? 0,
      closedCount: closedRes.data?.length ?? 0,
    })
  })
}

const CopySchema = z.object({
  targetId: IdSchema,
  sourceId: IdSchema,
  menu: z.boolean(), fee: z.boolean(), weekend: z.boolean(), shifts: z.boolean(),
}).refine(v => v.targetId !== v.sourceId, '같은 팝업에서는 가져올 수 없습니다.')

/**
 * 지난 팝업의 설정을 새 팝업으로 가져온다.
 * 메뉴·가격과 파트는 새 팝업에 없는 것만 더하고 이미 정한 값은 그대로 둔다. 수수료·주말은 고른 경우에만 덮어쓴다.
 */
export async function copyPopupSetup(input: z.input<typeof CopySchema>): Promise<ApiResponse<{ popup: PopupEvent; copied: string[] }>> {
  return wrap(async () => {
    await requireAdmin()
    const parsed = CopySchema.safeParse(input)
    if (!parsed.success) throw new Error(parsed.error.issues[0].message)
    const { targetId, sourceId, ...parts } = parsed.data

    const { data: pair, error } = await supabaseAdmin.from('popup_events').select('*').in('id', [targetId, sourceId])
    if (error) throw new Error(error.message)
    const source = (pair ?? []).find(p => p.id === sourceId) as PopupEvent | undefined
    let target = (pair ?? []).find(p => p.id === targetId) as PopupEvent | undefined
    if (!source || !target) throw new Error('팝업을 찾을 수 없습니다.')
    const copied: string[] = []

    if (parts.menu) {
      const [hidden, prices] = await Promise.all([
        supabaseAdmin.from('popup_menu_hidden').select('menu_item_id').eq('popup_id', sourceId),
        supabaseAdmin.from('popup_menu_prices').select('menu_item_id, price').eq('popup_id', sourceId),
      ])
      if (hidden.error) throw new Error(hidden.error.message)
      if (prices.error) throw new Error(prices.error.message)
      const conflict = { onConflict: 'popup_id,menu_item_id', ignoreDuplicates: true }
      let added = 0
      if (hidden.data.length > 0) {
        const r = await supabaseAdmin.from('popup_menu_hidden').upsert(hidden.data.map(h => ({ ...h, popup_id: targetId })), conflict).select('menu_item_id')
        if (r.error) throw new Error(r.error.message)
        added += r.data.length
      }
      if (prices.data.length > 0) {
        const r = await supabaseAdmin.from('popup_menu_prices').upsert(prices.data.map(p => ({ ...p, popup_id: targetId })), conflict).select('menu_item_id')
        if (r.error) throw new Error(r.error.message)
        added += r.data.length
      }
      if (added > 0) copied.push(`메뉴와 가격 ${added}건`)
    }

    const patch: Partial<PopupEvent> = {}
    if (parts.fee && source.fee_percent != null) { patch.fee_percent = source.fee_percent; copied.push('수수료') }
    if (parts.weekend && source.weekend_days) {
      patch.weekend_days = source.weekend_days
      patch.holidays_as_weekend = source.holidays_as_weekend
      copied.push('주말 요일')
    }
    if (Object.keys(patch).length > 0) {
      const r = await supabaseAdmin.from('popup_events').update(patch).eq('id', targetId).select().single()
      if (r.error) throw new Error(r.error.message)
      target = r.data as PopupEvent
    }

    if (parts.shifts) {
      const { data, error: shiftError } = await supabaseAdmin
        .from('roster_shifts').select('*').in('popup_id', [sourceId, targetId]).eq('staff_role', 'cashier')
      if (shiftError) throw new Error(shiftError.message)
      const all = (data ?? []) as RosterShift[]
      const existing = all.filter(s => s.popup_id === targetId)
      const candidates = all.filter(s => s.popup_id === sourceId && !isPlaceholderShift(s))
      const dup = duplicateNameIds(candidates, existing)
      const ids = candidates.filter(s => !dup.has(s.id)).map(s => s.id)
      if (ids.length > 0) {
        const r = await importRosterShifts({ staffRole: 'cashier', popupId: targetId }, ids, { from: target.start_date, to: target.end_date })
        if (!r.success) throw new Error(r.error ?? '파트를 가져오지 못했습니다.')
        copied.push(`근무 파트 ${ids.length}개`)
        await removeUnusedPlaceholder(existing, target)
      }
    }
    return { popup: target, copied }
  })
}

// 진짜 파트를 가져오면 자동으로 만든 '종일' 파트는 필요 인원만 늘린다 — 아무도 배정되지 않은 것만 지운다
async function removeUnusedPlaceholder(existing: RosterShift[], target: PopupEvent) {
  const ids = existing.filter(s => isPlaceholderShift(s) && shiftFollowsPopupPeriod(s, target)).map(s => s.id)
  if (ids.length === 0) return
  const { data, error } = await supabaseAdmin.from('roster_assignments').select('shift_id').in('shift_id', ids)
  if (error) throw new Error(error.message)
  const used = new Set((data ?? []).map(a => a.shift_id))
  const unused = ids.filter(id => !used.has(id))
  if (unused.length === 0) return
  const r = await supabaseAdmin.from('roster_shifts').delete().in('id', unused)
  if (r.error) throw new Error(r.error.message)
}
