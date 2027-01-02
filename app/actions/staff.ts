'use server'

import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { getAuthUser, isNextInternalControlFlowError } from './_base'
import { STAFF_COLUMNS } from '@/lib/staff-columns'
import type { ApiResponse } from '@/types/api'
import { normalizePhone } from '@/lib/phone'
import { isValidBankAccount, normalizeBankAccount, BANK_ACCOUNT_RULE_MESSAGE } from '@/lib/bank'
import type { StaffProfile, StaffStatus, StaffRole, AvailabilityRange } from '@/types/database'

export async function uploadHealthCert(staffId: number, file: FormData): Promise<ApiResponse<{ url: string }>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const f = file.get('file') as File | null
    if (!f) return { success: false, error: '파일이 없습니다.' }
    const ext = f.name.split('.').pop() ?? 'jpg'
    const path = `staff/${staffId}/health_cert.${ext}`
    const { error: uploadError } = await supabaseAdmin.storage
      .from('health-certs')
      .upload(path, f, { upsert: true, contentType: f.type })
    if (uploadError) return { success: false, error: uploadError.message }
    const { data: signed } = await supabaseAdmin.storage
      .from('health-certs')
      .createSignedUrl(path, 60 * 60) // 1시간 — 비공개 버킷, 다시 볼 땐 getHealthCertUrl로 새로 서명
    if (!signed?.signedUrl) return { success: false, error: '서명 URL 생성 실패' }
    // staff_profiles에 저장 경로 기록
    const { error: dbError } = await supabaseAdmin
      .from('staff_profiles')
      .update({ health_cert_url: path, has_health_cert: true, updated_at: new Date().toISOString() })
      .eq('id', staffId)
    if (dbError) return { success: false, error: dbError.message }
    return { success: true, data: { url: signed.signedUrl } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function getHealthCertUrl(path: string): Promise<ApiResponse<{ url: string }>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const { data } = await supabaseAdmin.storage
      .from('health-certs')
      .createSignedUrl(path, 60 * 60 * 2) // 2시간
    if (!data?.signedUrl) return { success: false, error: 'URL 생성 실패' }
    return { success: true, data: { url: data.signedUrl } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export interface StaffProfileInput {
  name: string
  phone?: string | null
  bank_name?: string | null
  bank_account?: string | null
  staff_role: StaffRole
  popup_id?: number | null
  preferred_shift_ids: number[]
  preferred_days: number[]
  available_ranges: AvailabilityRange[]
  has_health_cert: boolean
  health_cert_url?: string | null
  wants_insurance: boolean
  hourly_rate?: number | null
  max_days_per_week?: number | null
  status: StaffStatus
  notes?: string | null
  user_profile_id?: string | null
}

export interface StaffPickerItem {
  id: number
  name: string
  staff_role: StaffRole
  status: StaffStatus
}

// 관리자가 '스케줄' 탭에서 다른 직원의 근무표를 조회할 대상을 고르는 목록 — 급여/연락처 등 민감 정보는 제외
export async function fetchStaffPickerList(): Promise<ApiResponse<StaffPickerItem[]>> {
  try {
    const user = await getAuthUser()
    if (!user || (user.role !== 'admin' && user.role !== 'manager')) return { success: false, error: '권한이 없습니다.' }
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, name, staff_role, status')
      .eq('status', 'confirmed')
      .order('sort_order', { ascending: true })
    if (error) return { success: false, error: error.message }
    return { success: true, data: (data ?? []) as StaffPickerItem[] }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function fetchStaffProfiles(): Promise<ApiResponse<StaffProfile[]>> {
  try {
    const user = await getAuthUser()
    if (!user || (user.role !== 'admin' && user.role !== 'manager')) return { success: false, error: '권한이 없습니다.' }
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .select(STAFF_COLUMNS)
      .order('sort_order', { ascending: true })
    if (error) return { success: false, error: error.message }
    return { success: true, data: (data ?? []) as StaffProfile[] }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function updateStaffOrder(updates: { id: number; sort_order: number }[]): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    await Promise.all(updates.map(({ id, sort_order }) =>
      supabaseAdmin.from('staff_profiles').update({ sort_order }).eq('id', id)
    ))
    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function createStaffProfile(input: StaffProfileInput): Promise<ApiResponse<StaffProfile>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const bankAccount = normalizeBankAccount(input.bank_account)
    if (bankAccount && !isValidBankAccount(bankAccount)) return { success: false, error: BANK_ACCOUNT_RULE_MESSAGE }
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .insert([{
        name: input.name.trim(),
        phone: normalizePhone(input.phone ?? '') || null,
        bank_name: input.bank_name?.trim() || null,
        bank_account: bankAccount || null,
        staff_role: input.staff_role,
        popup_id: input.staff_role === 'cashier' ? (input.popup_id ?? null) : null,
        preferred_shift_ids: input.preferred_shift_ids,
        preferred_days: input.preferred_days,
        available_ranges: input.available_ranges,
        has_health_cert: input.has_health_cert,
        health_cert_url: input.health_cert_url ?? null,
        wants_insurance: input.wants_insurance,
        // 정산 방식 원천징수 → 급여 기본 공제도 원천징수(세율은 지급일 기준, lib/payroll-deductions)
        default_deduction: input.wants_insurance ? null : 'withholding33',
        hourly_rate: input.hourly_rate ?? null,
        max_days_per_week: input.max_days_per_week ?? null,
        status: input.status,
        notes: input.notes?.trim() || null,
        user_profile_id: input.user_profile_id ?? null,
      }])
      .select(STAFF_COLUMNS)
      .single()
    if (error) return { success: false, error: error.message }
    return { success: true, data: data as StaffProfile }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function updateStaffProfile(id: number, input: StaffProfileInput): Promise<ApiResponse<StaffProfile>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const bankAccount = normalizeBankAccount(input.bank_account)
    if (bankAccount && !isValidBankAccount(bankAccount)) return { success: false, error: BANK_ACCOUNT_RULE_MESSAGE }
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .update({
        name: input.name.trim(),
        phone: normalizePhone(input.phone ?? '') || null,
        bank_name: input.bank_name?.trim() || null,
        bank_account: bankAccount || null,
        staff_role: input.staff_role,
        popup_id: input.staff_role === 'cashier' ? (input.popup_id ?? null) : null,
        preferred_shift_ids: input.preferred_shift_ids,
        preferred_days: input.preferred_days,
        available_ranges: input.available_ranges,
        has_health_cert: input.has_health_cert,
        health_cert_url: input.health_cert_url ?? null,
        wants_insurance: input.wants_insurance,
        hourly_rate: input.hourly_rate ?? null,
        max_days_per_week: input.max_days_per_week ?? null,
        status: input.status,
        notes: input.notes?.trim() || null,
        user_profile_id: input.user_profile_id ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select(STAFF_COLUMNS)
      .single()
    if (error) return { success: false, error: error.message }
    // 정산 방식과 급여 기본 공제를 맞춘다 — 원천징수면 원천징수, 4대보험으로 바꾸면 원천징수 기본 공제만 지운다(고용보험 0.9% 등은 둔다)
    const sync = input.wants_insurance
      ? supabaseAdmin.from('staff_profiles').update({ default_deduction: null }).eq('id', id).eq('default_deduction', 'withholding33')
      : supabaseAdmin.from('staff_profiles').update({ default_deduction: 'withholding33' }).eq('id', id)
    const { error: syncError } = await sync
    if (syncError) return { success: false, error: syncError.message }
    return { success: true, data: data as StaffProfile }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function updateStaffStatus(id: number, status: StaffStatus): Promise<ApiResponse<StaffProfile>> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(STAFF_COLUMNS)
      .single()
    if (error) return { success: false, error: error.message }
    return { success: true, data: data as StaffProfile }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function deleteStaffProfile(id: number): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user || user.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    const { error } = await supabaseAdmin.from('staff_profiles').delete().eq('id', id)
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function getMyStaffProfile(): Promise<ApiResponse<StaffProfile | null>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }
    // 한 계정에 staff_profiles가 둘 이상 붙어 있는 경우가 실제로 있다(주방 프로필 + 지난 팝업의
    // 캐셔 프로필 등). maybeSingle()을 쓰면 그런 계정에서 PostgREST가 PGRST116으로 406을 돌려줘
    // 본인 화면만 통째로 비었다 — 전부 받아서 현재 유효한 프로필을 고른다.
    const { data, error } = await supabaseAdmin
      .from('staff_profiles')
      .select(STAFF_COLUMNS)
      .eq('user_profile_id', user.id)
    if (error) return { success: false, error: error.message }

    // 우선순위: 확정 > 후보 > 퇴사/비활성, 같은 등급이면 최근에 만든 것
    const rank = (s: StaffProfile) => (s.status === 'confirmed' ? 0 : s.status === 'candidate' ? 1 : 2)
    const profiles = ((data ?? []) as unknown as StaffProfile[])
      .sort((a, b) => rank(a) - rank(b) || b.id - a.id)
    return { success: true, data: profiles[0] ?? null }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}
