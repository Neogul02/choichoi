'use server'

import { z } from 'zod'
import { ExpectedError, requireAdmin, wrap } from './_base'
import { isMissingTable } from '@/lib/shiftRequest'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import type { ApiResponse } from '@/types/api'

const IdSchema = z.number().int().positive()
const CostSchema = z.number().int().min(0).max(1_000_000_000).nullable()

/** 팝업 재료비 총액. available=false면 표가 아직 없어 입력 칸을 숨긴다 */
export async function fetchPopupMaterialCost(popupId: number): Promise<ApiResponse<{ available: boolean; cost: number | null }>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin.from('popup_costs').select('material_cost').eq('popup_id', IdSchema.parse(popupId)).maybeSingle()
    if (isMissingTable(error)) return { available: false, cost: null }
    if (error) throw new Error(error.message)
    return { available: true, cost: data?.material_cost ?? null }
  })
}

/** 비우면(null) 지운다 */
export async function setPopupMaterialCost(popupId: number, cost: number | null): Promise<ApiResponse<void>> {
  return wrap(async () => {
    await requireAdmin()
    const id = IdSchema.parse(popupId)
    const parsed = CostSchema.safeParse(cost)
    if (!parsed.success) throw new ExpectedError('재료비는 0원 이상 숫자로 입력해 주세요.')
    const table = supabaseAdmin.from('popup_costs')
    const { error } = await (parsed.data == null
      ? table.delete().eq('popup_id', id)
      : table.upsert({ popup_id: id, material_cost: parsed.data, updated_at: new Date().toISOString() }))
    if (error) throw new Error(error.message)
  })
}
