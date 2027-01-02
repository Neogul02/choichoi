'use server'

import { missingProfileItems } from '@/lib/myTodo'
import { after } from 'next/server'
import { cookies } from 'next/headers'

// 파일명은 레거시 workers 테이블(2026-07-20 삭제, 코드 참조 0건 확인 후 제거)에서 유래.
// 실제로는 user_profiles 기반 계정 관리 액션 — staff_profiles(근무자 프로필)와는 별개.
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { AVATAR_BUCKET, signAvatarPath } from '@/lib/avatar-server'
import { signStoragePath, signStoragePaths } from '@/lib/storage-sign'
import { HEALTH_CERT_BUCKET, healthCertPath } from '@/lib/healthCert'
import { newPasswordProblem, TEMP_PASSWORD_FLAG } from '@/lib/passwordPolicy'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { clearPending, findUserIdByKakaoId, issueSessionForUser, readPending } from '@/lib/kakao-server'
import { kakaoEnabled } from '@/lib/kakao'
import { randomBytes, randomInt } from 'crypto'
import { ExpectedError, getAuthUser, isNextInternalControlFlowError, requireAdmin, requireAuth, wrap } from './_base'
import { ADMIN_CODE_COOKIE, adminCodeProof } from '@/lib/auth-role'
import { afterFailure, codeMatches, lockedMinutesLeft } from '@/lib/adminCodeLock'
import { bucketOrderStats, type MyOrderStats } from '@/lib/orderStats'
import { encryptResidentId, decryptResidentId } from '@/lib/pii-crypto'
import { isValidResidentRegistrationNumber, maskResidentId } from '@/lib/resident-id'
import { isValidKoreanPhone, normalizePhone } from '@/lib/phone'
import { SIGNUP_PHONE_TAKEN } from '@/lib/signup'
import { isValidBankAccount, normalizeBankAccount, BANK_ACCOUNT_RULE_MESSAGE } from '@/lib/bank'
import type { ApiResponse } from '@/types/api'
import { ACCOUNT_ROLE_LABEL, type AccountRole } from '@/types/database'

const USER_PROFILE_COLUMNS = 'id, name, phone, bank_name, bank_account, health_cert_url, worker_role, resident_reg_no_masked, created_at, avatar_path, kakao_id, kakao_only, kakao_linked_at'

export interface UserProfile {
  id: string
  name: string
  phone: string | null
  bank_name: string | null
  bank_account: string | null
  health_cert_url: string | null
  worker_role: string
  resident_reg_no_masked: string | null
  /** 가입 시각 — 유저관리의 가입순 정렬에 쓴다 */
  created_at: string | null
  /** avatars 버킷 안 경로 — 화면엔 avatar_url(signed)로 내준다 */
  avatar_path?: string | null
  avatar_url?: string | null
  /** 카카오 회원번호는 화면에 내보내지 않는다 — 연결 여부만 */
  kakao_id?: string | null
  kakao_linked?: boolean
  /** 카카오로 가입해 비밀번호가 없는 계정 */
  kakao_only?: boolean
  /** 서버에 카카오 키가 설정돼 연결 버튼을 보여도 되는지 */
  kakao_available?: boolean
  kakao_linked_at?: string | null
  /** 로그인 이메일(auth.users) — 관리자 조회에서만 채운다 */
  email?: string | null
  /** 마지막 접속 시각(로그인·세션 연장 중 늦은 쪽) — 관리자 조회에서만 채운다, 유저관리의 최근 접속순 정렬에 쓴다 */
  last_seen_at?: string | null
  /** 가입 때 자동 생성된 인사 프로필에 아직 시급이 없다 — MY에 '근무 준비 중' 안내 (본인 조회에서만 채운다) */
  awaiting_setup?: boolean
}

/** DB 행 → 화면용: 프사·보건증은 비공개 버킷이라 서명 URL로 바꿔 내준다(health_cert_url 칸에 URL을 담아 보냄) */
async function withSignedFiles(p: UserProfile): Promise<UserProfile> {
  const [avatar_url, health_cert_url] = await Promise.all([
    signAvatarPath(p.avatar_path),
    signStoragePath(HEALTH_CERT_BUCKET, healthCertPath(p.health_cert_url)),
  ])
  return { ...p, avatar_url, health_cert_url, kakao_id: undefined, kakao_linked: !!p.kakao_id, kakao_available: kakaoEnabled() }
}

/** MY 탭 빨간 점에 쓸 할 일 개수 — 서명할 계약서 + 비어 있는 내 정보. 관리자·키오스크는 0 */
export async function getMyTodoCount(): Promise<ApiResponse<number>> {
  return wrap(async () => {
    const user = await requireAuth()
    if (user.role === 'admin' || user.role === 'kiosk') return 0
    const [profileRes, staffRes] = await Promise.all([
      supabaseAdmin.from('user_profiles').select('phone, bank_name, bank_account, health_cert_url, resident_reg_no_masked').eq('id', user.id).maybeSingle(),
      supabaseAdmin.from('staff_profiles').select('id').eq('user_profile_id', user.id),
    ])
    if (profileRes.error) throw new Error(profileRes.error.message)
    if (staffRes.error) throw new Error(staffRes.error.message)
    const staffIds = (staffRes.data ?? []).map(s => s.id)
    let unsigned = 0
    if (staffIds.length > 0) {
      const { count, error } = await supabaseAdmin
        .from('contracts').select('id', { count: 'exact', head: true }).in('worker_id', staffIds).is('worker_signed_at', null)
      if (error) throw new Error(error.message)
      unsigned = count ?? 0
    }
    return unsigned + (profileRes.data ? missingProfileItems(profileRes.data).length : 0)
  })
}

export async function getMyProfile(): Promise<ApiResponse<UserProfile>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    const [{ data, error }, setupRes] = await Promise.all([
      supabaseAdmin
        .from('user_profiles')
        .select(USER_PROFILE_COLUMNS)
        .eq('id', user.id)
        .maybeSingle(),
      supabaseAdmin
        .from('staff_profiles')
        .select('id')
        .eq('user_profile_id', user.id)
        .eq('auto_created', true)
        .is('hourly_rate', null)
        .neq('status', 'inactive')
        .limit(1),
    ])

    if (error) return { success: false, error: error.message }
    if (!data) return { success: false, error: '프로필 없음' }
    const profile = await withSignedFiles(data as UserProfile)
    return { success: true, data: { ...profile, awaiting_setup: (setupRes.data ?? []).length > 0 } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}


export type { DailyOrderStat, PopupOrderStat, MyOrderStats } from '@/lib/orderStats'

// 합산은 DB(get_cashier_order_stats, (KST 날짜·팝업·결제수단) 단위)가 하고 여기선 팝업 버킷에 나눠 담기만 한다.
// 예전엔 그 직원의 주문을 1,000건씩 전부 내려받아 합산했다.
async function computeOrderStatsForCashierName(cashierName: string): Promise<MyOrderStats> {
  const [statsRes, popupsRes] = await Promise.all([
    supabaseAdmin.rpc('get_cashier_order_stats', { p_cashier_name: cashierName }),
    supabaseAdmin.from('popup_events').select('id, name, start_date, end_date').order('start_date', { ascending: true }),
  ])
  if (statsRes.error) throw new Error(statsRes.error.message)
  if (popupsRes.error) throw new Error(popupsRes.error.message)
  const rows = ((statsRes.data ?? []) as Array<{ sale_date: string; popup_id: number | null; payment_method: string | null; orders: number | string; revenue: number | string }>)
    .map(r => ({ date: r.sale_date, popupId: r.popup_id, paymentMethod: r.payment_method, orders: Number(r.orders), revenue: Number(r.revenue) }))
  return bucketOrderStats(rows, popupsRes.data ?? [])
}

export async function getMyOrderStats(): Promise<ApiResponse<MyOrderStats>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    const { data: profile } = await supabaseAdmin
      .from('user_profiles')
      .select('name')
      .eq('id', user.id)
      .maybeSingle()

    const cashierName = profile?.name ?? user.user_metadata?.name
    if (!cashierName) return { success: false, error: '프로필 없음' }

    const data = await computeOrderStatsForCashierName(cashierName)
    return { success: true, data }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 관리자가 MY 페이지에서 다른 근무자의 판매 통계를 조회 */
export async function getOrderStatsAsAdmin(userId: string): Promise<ApiResponse<MyOrderStats>> {
  try {
    const admin = await getAuthUser()
    if (!admin || admin.role !== 'admin') return { success: false, error: '권한이 없습니다.' }

    const { data: profile } = await supabaseAdmin
      .from('user_profiles')
      .select('name')
      .eq('id', userId)
      .maybeSingle()
    if (!profile?.name) return { success: false, error: '프로필 없음' }

    const data = await computeOrderStatsForCashierName(profile.name)
    return { success: true, data }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 관리자가 MY 페이지에서 다른 근무자의 프로필을 조회 */
export async function getUserProfileAsAdmin(userId: string): Promise<ApiResponse<UserProfile>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('user_profiles')
      .select(USER_PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('프로필 없음')
    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId)
    return { ...(await withSignedFiles(data as UserProfile)), email: authUser?.user?.email ?? null }
  })
}

const AVATAR_TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }
// 서버 액션 본문 기본 한도(1MB) 안 — 클라이언트가 256px로 줄여 보내 보통 수십 KB
const AVATAR_MAX_BYTES = 900 * 1024
/** 사용자 입력 문제 — 오류 알림 없이 메시지만 돌려준다 */
const avatarInputError = (message: string) => Object.assign(new Error(message), { expected: true })

/** 본인 프로필 사진 올리기 — 클라이언트가 256px 정사각으로 줄여 보낸다. 옛 사진은 지운다. */
export async function uploadMyAvatar(formData: FormData): Promise<ApiResponse<{ avatarUrl: string | null }>> {
  return wrap(async () => {
    const user = await requireAuth()
    const file = formData.get('file')
    if (!(file instanceof File)) throw avatarInputError('사진을 골라주세요.')
    const ext = AVATAR_TYPES[file.type]
    if (!ext) throw avatarInputError('JPG·PNG·WEBP 사진만 올릴 수 있어요.')
    if (file.size > AVATAR_MAX_BYTES) throw avatarInputError('사진이 너무 커요. 다른 사진으로 해주세요.')

    const { data: prev } = await supabaseAdmin.from('user_profiles').select('avatar_path').eq('id', user.id).maybeSingle()
    const path = `${user.id}/${Date.now()}.${ext}`
    const { error: upErr } = await supabaseAdmin.storage.from(AVATAR_BUCKET)
      .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false })
    if (upErr) throw new Error(upErr.message)
    const { error: dbErr } = await supabaseAdmin.from('user_profiles').update({ avatar_path: path }).eq('id', user.id)
    if (dbErr) {
      await supabaseAdmin.storage.from(AVATAR_BUCKET).remove([path])
      throw new Error(dbErr.message)
    }
    if (prev?.avatar_path) await supabaseAdmin.storage.from(AVATAR_BUCKET).remove([prev.avatar_path])
    return { avatarUrl: await signAvatarPath(path) }
  })
}

/** 본인 프로필 사진 지우기 */
export async function removeMyAvatar(): Promise<ApiResponse<null>> {
  return wrap(async () => {
    const user = await requireAuth()
    const { data: prev } = await supabaseAdmin.from('user_profiles').select('avatar_path').eq('id', user.id).maybeSingle()
    const { error } = await supabaseAdmin.from('user_profiles').update({ avatar_path: null }).eq('id', user.id)
    if (error) throw new Error(error.message)
    if (prev?.avatar_path) await supabaseAdmin.storage.from(AVATAR_BUCKET).remove([prev.avatar_path])
    return null
  })
}

export interface UpdateProfileInput {
  name?: string
  email?: string
  phone?: string
  bankName?: string
  bankAccount?: string
  healthCertUrl?: string
}

export async function updateMyProfile(input: UpdateProfileInput): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    const { data: before, error: beforeError } = await supabaseAdmin
      .from('user_profiles').select('name, phone, bank_name, bank_account').eq('id', user.id).maybeSingle()
    if (beforeError) return { success: false, error: beforeError.message }

    const updates: Record<string, string | null> = {}
    if (input.name !== undefined) {
      const name = input.name.trim()
      // 이름은 로그인 아이디이자 판매 통계의 기준이다 — 다른 직원의 이름으로 바꾸면 그 사람의 로그인을 막고 통계를 볼 수 있다
      if (name && name !== before?.name) {
        const { data: same, error: sameError } = await supabaseAdmin.from('user_profiles').select('id').eq('name', name).neq('id', user.id).limit(1)
        if (sameError) return { success: false, error: sameError.message }
        if (same.length > 0) return { success: false, error: '같은 이름을 쓰는 직원이 있어요. 관리자에게 문의해 주세요.' }
      }
      updates.name = name || null
    }
    if (input.phone !== undefined) {
      const phone = normalizePhone(input.phone)
      if (phone && !isValidKoreanPhone(phone)) return { success: false, error: '전화번호 형식이 올바르지 않습니다. (예: 010-1234-5678)' }
      updates.phone = phone || null
    }
    if (input.bankName !== undefined) updates.bank_name = input.bankName?.trim() || null
    if (input.bankAccount !== undefined) {
      const account = normalizeBankAccount(input.bankAccount)
      if (account && !isValidBankAccount(account)) return { success: false, error: BANK_ACCOUNT_RULE_MESSAGE }
      updates.bank_account = account || null
    }
    if (input.healthCertUrl !== undefined) {
      // 본인 폴더(<uid>/…)에 올린 파일 경로만 받는다 — 아무 주소나 넣어 관리자 화면 링크로 쓰지 못하게
      const path = healthCertPath(input.healthCertUrl)
      if (input.healthCertUrl && (!path || !path.startsWith(`${user.id}/`))) return { success: false, error: '보건증 파일 경로가 올바르지 않습니다.' }
      updates.health_cert_url = path
    }

    const { error } = await supabaseAdmin
      .from('user_profiles')
      .update(updates)
      .eq('id', user.id)

    if (error) return { success: false, error: error.message }

    // 급여 계좌·전화번호가 바뀌면 관리자에게 알린다 — 남이 계정에 들어와 계좌를 바꿔도 바로 눈에 띄게. 값은 보내지 않는다
    const changed = [
      ('bank_name' in updates && updates.bank_name !== before?.bank_name) || ('bank_account' in updates && updates.bank_account !== before?.bank_account) ? '급여 계좌' : null,
      'phone' in updates && updates.phone !== before?.phone ? '전화번호' : null,
    ].filter(Boolean)
    if (changed.length > 0) {
      after(async () => {
        const { notifyDiscord } = await import('@/lib/discord')
        await notifyDiscord('edit', '📝 직원 정보 변경', `**${before?.name ?? '직원'}** 님이 MY에서 ${changed.join('·')} 정보를 바꿨어요. 본인이 한 게 맞는지 확인해 주세요.`, undefined, '/hr')
      })
    }

    // Auth 업데이트 (이름, 이메일)
    const authUpdates: { email?: string; user_metadata?: Record<string, unknown> } = {}
    if (input.email && input.email !== user.email) authUpdates.email = input.email
    if (input.name) authUpdates.user_metadata = { ...user.user_metadata, name: input.name }
    if (Object.keys(authUpdates).length > 0) {
      const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(user.id, authUpdates)
      if (authError) return { success: false, error: authError.message }
    }

    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function changeMyPassword(currentPassword: string, newPassword: string): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }
    if (!user.email) return { success: false, error: '이메일 계정이 없습니다.' }

    // 새 비밀번호 규칙은 서버가 최종 판정 — 화면 검사를 건너뛰어도 전화번호·짧은 비밀번호로는 못 바꾼다
    const { data: me } = await supabaseAdmin.from('user_profiles').select('phone').eq('id', user.id).maybeSingle()
    const problem = newPasswordProblem(newPassword, newPassword, me?.phone ?? null)
    if (problem) return { success: false, error: problem }

    // 현재 비밀번호 검증
    const { createClient } = await import('@supabase/supabase-js')
    const verify = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
    const { error: signInError } = await verify.auth.signInWithPassword({ email: user.email, password: currentPassword })
    if (signInError) return { success: false, error: '현재 비밀번호가 틀렸습니다.' }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, { password: newPassword, app_metadata: { [TEMP_PASSWORD_FLAG]: false } })
    if (error) return { success: false, error: error.message }
    // 비밀번호를 바꾸는 이유가 '누가 내 계정을 쓰는 것 같아서'일 수 있다 — 다른 기기는 로그아웃시킨다(실패해도 변경은 끝났다)
    const { error: signOutError } = await (await createSupabaseServerClient()).auth.signOut({ scope: 'others' })
    if (signOutError) console.error('[changeMyPassword] 다른 기기 로그아웃 실패:', signOutError.message)
    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 로그인한 사람의 정보 — 화면이 다음 단계(근무지·관리자 코드·비밀번호 바꾸기)를 고르는 데 쓴다 */
export interface LoginUser {
  id: string
  email: string
  user_metadata: { name?: string }
  app_metadata: Record<string, unknown>
}

const LOGIN_FAILED = '아이디 또는 비밀번호가 맞지 않아요.'

/**
 * 이메일 또는 이름 + 비밀번호 로그인. 이름을 이메일로 바꾸는 일과 비밀번호 확인을 서버에서 함께 한다 —
 * 로그인하지 않은 사람에게 직원의 이메일을 돌려주지 않는다. 세션 쿠키도 여기서 심는다.
 */
export async function loginWithPassword(identifier: string, password: string): Promise<ApiResponse<LoginUser>> {
  return wrap(async () => {
    const id = String(identifier ?? '').trim()
    if (!id || typeof password !== 'string' || !password) throw new ExpectedError('아이디와 비밀번호를 넣어 주세요.')
    let email: string | null = id
    if (!id.includes('@')) {
      const { data: profiles, error } = await supabaseAdmin.from('user_profiles').select('id').eq('name', id).limit(2)
      if (error) throw new Error(error.message)
      if (profiles.length > 1) throw new ExpectedError('같은 이름이 여러 명이에요. 이메일로 로그인해 주세요.')
      email = profiles.length === 1 ? (await supabaseAdmin.auth.admin.getUserById(profiles[0].id)).data.user?.email ?? null : null
    }
    // 없는 이름도 틀린 비밀번호와 같은 문구 — 그 이름의 계정이 있는지 드러내지 않는다
    if (!email) throw new ExpectedError(LOGIN_FAILED)
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error?.status === 429) throw new ExpectedError('로그인 시도가 많아요. 잠시 뒤 다시 해 주세요.')
    if (error && (error.status === undefined || error.status === 0 || error.status >= 500)) throw new Error(`로그인 서버 오류: ${error.message}`)
    if (error || !data.user) throw new ExpectedError(LOGIN_FAILED)
    return {
      id: data.user.id,
      email,
      user_metadata: { name: data.user.user_metadata?.name as string | undefined },
      app_metadata: data.user.app_metadata,
    }
  })
}

export interface CreateWorkerAccountInput {
  inviteCode: string
  email: string
  /** 본인이 정한 비밀번호 — 카카오 가입이면 쓰지 않는다 */
  password?: string
  name: string
  phone: string
  bankName?: string
  bankAccount?: string
  residentIdFront: string
  residentIdBack: string
  /** 카카오로 가입 — 서버가 카카오 확인 쿠키를 다시 읽어 회원번호를 붙이고, 비밀번호는 아무도 모르는 랜덤 값으로 둔다 */
  kakao?: boolean
  /** 가입 화면에서 고른 근무지 — 인사에 같은 사람이 없으면 이 근무지로 자동 배치한다(팝업 → 그 팝업 캐셔, 'kitchen' → 주방) */
  workplace?: number | 'kitchen'
}

/**
 * 이 계정이 들어갈 수 있는 팝업 — 'all'(관리자·매니저) 또는 배정된 팝업 id 집합.
 * 배정은 staff_profiles.popup_id(현재 소속)와 staff_popup_assignments(겸직·이력) 둘 다 본다.
 * 로그인(checkPopupAccess)과 상단 근무지 바꾸기(fetchSwitchablePopups)가 같은 규칙을 쓴다.
 */
async function allowedPopupIdsFor(user: { id: string; accountRole: string | null }): Promise<'all' | Set<number>> {
  if (user.accountRole === 'admin' || user.accountRole === 'manager') return 'all'
  const { data: staffRows, error } = await supabaseAdmin.from('staff_profiles').select('id, popup_id, staff_role').eq('user_profile_id', user.id)
  if (error) throw new Error(error.message)
  const ids = new Set<number>()
  for (const p of staffRows ?? []) if (p.popup_id != null) ids.add(p.popup_id as number)
  const staffIds = (staffRows ?? []).map(p => p.id as number)
  if (staffIds.length > 0) {
    const { data: assigned, error: aErr } = await supabaseAdmin.from('staff_popup_assignments').select('popup_id').in('staff_id', staffIds)
    if (aErr) throw new Error(aErr.message)
    for (const a of assigned ?? []) ids.add(a.popup_id as number)
  }
  return ids
}

/**
 * 주방 접근 — 관리자·매니저·출근부 계정, 그리고 인사에 주방(kitchen)으로 등록된 근무자만.
 * 예전엔 '주방은 누구나'였는데, 캐셔가 주방으로 들어가 주방 화면(일정·출근)을 쓰는 걸 막는다(2026-11).
 */
async function canEnterKitchen(user: { id: string; role: string | null; accountRole: string | null }): Promise<boolean> {
  if (user.accountRole === 'admin' || user.accountRole === 'manager' || user.role === 'kiosk' || user.accountRole === 'kiosk') return true
  const { data, error } = await supabaseAdmin.from('staff_profiles').select('id').eq('user_profile_id', user.id).eq('staff_role', 'kitchen').limit(1)
  if (error) throw new Error(error.message)
  return (data ?? []).length > 0
}

/**
 * 상단 근무지 바꾸기 — 로그아웃 없이 바로 옮길 수 있는 근무지 목록.
 * 오늘 운영 중인 활성 팝업 중 이 계정이 들어갈 수 있는 곳 + 주방(주방 인원·관리자만, 출근부 계정은 주방만).
 * 실제로 옮길 때는 checkPopupAccess로 한 번 더 확인한다(목록은 화면용).
 */
export async function fetchSwitchablePopups(): Promise<ApiResponse<{ id: number | null; name: string }[]>> {
  return wrap(async () => {
    const user = await getAuthUser()
    if (!user) throw new Error('로그인이 필요합니다.')
    const kitchen = { id: null, name: '주방' }
    if (user.role === 'kiosk') return [kitchen]
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
    const { data, error } = await supabaseAdmin
      .from('popup_events').select('id, name, start_date, end_date, is_active')
      .lte('start_date', today).gte('end_date', today)
      .order('start_date', { ascending: false })
    if (error) throw new Error(error.message)
    const allowed = await allowedPopupIdsFor(user)
    const popups = (data ?? [])
      .filter(p => p.is_active !== false && (allowed === 'all' || allowed.has(p.id as number)))
      .map(p => ({ id: p.id as number, name: p.name as string }))
    return (await canEnterKitchen(user)) ? [...popups, kitchen] : popups
  })
}

/**
 * 근무지(팝업) 접근 권한 검증 — 인사탭에서 그 팝업에 배정해둔 캐셔만 그 팝업으로 로그인된다.
 *
 * 주방은 주방 인원만(canEnterKitchen). 관리자·매니저는 전 팝업·주방을 오가야 하므로 통과시킨다.
 * 배정 판정은 staff_profiles.popup_id(현재 소속)와 staff_popup_assignments(겸직·이력) 둘 다 본다 —
 * 한 캐셔가 여러 팝업을 오가는 경우가 실제로 있어서 한쪽만 보면 멀쩡한 사람이 잠긴다.
 *
 * 로그인 직후, 화면을 열어주기 전에 호출한다. 판정은 전부 서버에서 한다.
 */
export async function checkPopupAccess(
  popupId: number | null,
): Promise<ApiResponse<{ allowed: boolean }>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    // 주방(popupId null) — 인사에 주방으로 등록된 근무자·관리자·매니저·출근부 계정만
    if (popupId == null) {
      return (await canEnterKitchen(user))
        ? { success: true, data: { allowed: true } }
        : { success: false, error: '주방 근무자만 주방으로 들어갈 수 있습니다. 배정된 팝업을 선택해 주세요.' }
    }
    // 출근부 키오스크 계정은 주방 아이패드 전용 — 팝업 POS로 들어가 결제를 칠 이유가 없다
    if (user.role === 'kiosk') return { success: false, error: '출근부 계정은 근무지를 "주방"으로 선택해 로그인하세요.' }

    // 2차 코드는 이 판정 다음 단계라 아직 통과 전일 수 있다 — 근무지 판정은 계정 역할로 한다(권한 부여가 아님)
    const allowed = await allowedPopupIdsFor(user)
    if (allowed === 'all' || allowed.has(popupId)) return { success: true, data: { allowed: true } }

    const { data: staffRows, error: staffError } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, name, popup_id, staff_role, popup_events(name)')
      .eq('user_profile_id', user.id)
    if (staffError) throw new Error(staffError.message)
    const profiles = staffRows ?? []

    // 어디로 가야 하는지 알려준다 — 그냥 "권한 없음"만 띄우면 현장에서 문의가 몰린다
    const mine = profiles
      .map(p => (Array.isArray(p.popup_events) ? p.popup_events[0] : p.popup_events) as { name: string } | null)
      .map(e => e?.name)
      .filter((n): n is string => !!n)
    const hint = mine.length > 0 ? ` 배정된 근무지는 ${[...new Set(mine)].join(', ')}입니다.` : ''
    return { success: false, error: `이 근무지에 배정되어 있지 않습니다.${hint}` }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/**
 * 관리자 2차 코드 검증 — 비밀번호만으로는 관리자 화면에 들어오지 못하게 한다.
 *
 * 로그인(signInWithPassword) 직후, 아직 화면을 열어주기 전에 호출한다.
 * code 없이 부르면 "코드가 필요한 계정인지"만 알려주고, code를 주면 맞는지 판정한다.
 * 역할 판정과 코드 비교는 전부 서버에서 한다 — 코드 값이 브라우저 번들에 실리면 의미가 없다.
 *
 * ADMIN_LOGIN_CODE가 설정돼 있지 않으면 게이트를 끈 것으로 본다.
 * 미설정을 "항상 실패"로 다루면 환경변수를 빠뜨린 배포에서 관리자 둘 다 영영 못 들어온다.
 */
export async function checkAdminLoginCode(
  code?: string | null,
): Promise<ApiResponse<{ required: boolean; verified: boolean }>> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    // 역할은 권한 판단과 같은 출처(app_metadata.role)로 — user_profiles.worker_role을 보면 둘이 어긋났을 때
    // 실제 admin은 코드 없이 들어오고 admin이 아닌 사람에게 코드를 묻는다
    const expected = process.env.ADMIN_LOGIN_CODE?.trim()
    if (user.accountRole !== 'admin' || !expected) return { success: true, data: { required: false, verified: true } }

    if (code == null) return { success: true, data: { required: true, verified: !user.adminCodePending } }

    // 계정별 연속 실패 5회면 15분 잠금 — 횟수 제한이 없으면 비밀번호를 아는 사람이 코드를 무제한 대입할 수 있다
    const { data: attemptRow, error: attemptError } = await supabaseAdmin
      .from('admin_code_attempts').select('failed_count, locked_until').eq('user_id', user.id).maybeSingle()
    if (attemptError) throw attemptError
    const nowMs = Date.now()
    const attempt = attemptRow
      ? { failedCount: attemptRow.failed_count, lockedUntilMs: attemptRow.locked_until ? Date.parse(attemptRow.locked_until) : null }
      : null
    const lockedFor = lockedMinutesLeft(attempt, nowMs)
    if (lockedFor != null) return { success: false, error: `관리자 코드를 여러 번 틀려 잠겼습니다. ${lockedFor}분 뒤 다시 시도하세요.` }
    if (!codeMatches(code.trim(), expected)) {
      const next = afterFailure(attempt, nowMs)
      const { error: saveError } = await supabaseAdmin.from('admin_code_attempts').upsert({
        user_id: user.id,
        failed_count: next.failedCount,
        locked_until: next.lockedUntilMs ? new Date(next.lockedUntilMs).toISOString() : null,
        updated_at: new Date(nowMs).toISOString(),
      })
      if (saveError) throw saveError
      return { success: false, error: next.lockedUntilMs ? '관리자 코드를 5회 틀려 15분 동안 잠겼습니다.' : '관리자 코드가 올바르지 않습니다.' }
    }
    if (attemptRow) await supabaseAdmin.from('admin_code_attempts').delete().eq('user_id', user.id)

    // 통과 증명을 httpOnly 쿠키로 — proxy.ts와 getAuthUser가 이 쿠키가 있어야 admin으로 본다(lib/auth-role.ts)
    const proof = user.sessionId ? await adminCodeProof(user.id, user.sessionId) : null
    if (!proof) return { success: false, error: '세션 정보를 확인할 수 없습니다. 다시 로그인해주세요.' }
    ;(await cookies()).set(ADMIN_CODE_COOKIE, proof, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    })

    return { success: true, data: { required: true, verified: true } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function createWorkerAccount(
  input: CreateWorkerAccountInput,
): Promise<ApiResponse<{ userId: string }>> {
  try {
    // 1. 초대 코드 검증
    const expected = process.env.SIGNUP_CODE
    if (!expected || input.inviteCode.trim() !== expected.trim()) {
      return { success: false, error: '초대 코드가 올바르지 않습니다.' }
    }

    // 1-1. 주민등록번호 형식·체크섬 검증 — 고용/산재보험 신고 목적, 오탈자로 인한 잘못된 신고 방지
    const residentFront = input.residentIdFront.trim()
    const residentBack = input.residentIdBack.trim()
    if (!isValidResidentRegistrationNumber(residentFront, residentBack)) {
      return { success: false, error: '주민등록번호가 올바르지 않습니다.' }
    }

    // 1-2. 전화번호 정규화 강제 — 출근부와 중복 가입 확인이 이 형식에 기댄다. 직접 호출하더라도 여기서 막힌다.
    const phone = normalizePhone(input.phone)
    if (!isValidKoreanPhone(phone)) {
      return { success: false, error: '전화번호 형식이 올바르지 않습니다. 0으로 시작하는 국내 번호를 입력해주세요. (예: 010-1234-5678)' }
    }
    // 같은 번호 계정이 있으면 새로 만들지 않는다 — 기존 직원이 다른 이메일의 카카오로 가입해 계정·인사 프로필이 둘 생기는 걸 막는다.
    // 초대 코드를 통과한 뒤에만 알려주므로 외부인이 직원 번호를 알아내는 데 쓸 수 없다.
    const { data: samePhone, error: phoneError } = await supabaseAdmin.from('user_profiles').select('id').eq('phone', phone).limit(1)
    if (phoneError) return { success: false, error: '가입 정보를 확인하지 못했어요. 다시 해 주세요.' }
    if (samePhone.length > 0) return { success: false, error: SIGNUP_PHONE_TAKEN }

    // 카카오 가입은 카카오로만 들어오므로 아무도 모르는 랜덤 비밀번호, 아니면 본인이 정한 비밀번호(규칙은 서버가 최종 판정)
    const kakaoPending = input.kakao ? await readPending() : null
    if (input.kakao && !kakaoPending) return { success: false, error: '카카오 확인 시간이 지났어요. 카카오로 다시 시작해 주세요.' }
    if (kakaoPending && await findUserIdByKakaoId(kakaoPending.kakaoId)) return { success: false, error: '이 카카오 계정은 이미 다른 직원 계정에 연결돼 있어요.' }
    const password = kakaoPending ? randomBytes(32).toString('base64url') : String(input.password ?? '')
    const passwordProblem = kakaoPending ? null : newPasswordProblem(password, password, phone)
    if (passwordProblem) return { success: false, error: passwordProblem }
    // 카카오가 인증한 이메일이 있으면 그걸 쓴다(화면에서 바꿔 보내도 무시)
    const email = kakaoPending?.email && kakaoPending.emailVerified ? kakaoPending.email : input.email.trim()

    // 1-3. 계좌번호도 숫자만으로 강제 — 하이픈이 섞이면 송금 붙여넣기가 깨지고 같은 계좌가 중복 저장된다
    const bankAccount = normalizeBankAccount(input.bankAccount)
    if (bankAccount && !isValidBankAccount(bankAccount)) {
      return { success: false, error: BANK_ACCOUNT_RULE_MESSAGE }
    }

    // 2. admin API로 유저 생성 (이메일 인증 메일 없음, rate limit 없음)
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: input.name.trim() },
      // 역할은 본인이 바꿀 수 없는 app_metadata에만 — proxy.ts·_base.ts가 여기서 읽는다
      app_metadata: { role: 'user' },
    })

    if (authError || !authData.user) {
      const msg = authError?.message ?? '계정 생성 실패'
      if (msg.includes('already been registered') || msg.includes('already registered')) {
        return { success: false, error: '이미 가입된 이메일입니다.' }
      }
      return { success: false, error: `계정 생성 오류: ${msg}` }
    }

    const userId = authData.user.id

    // 3. user_profiles INSERT
    const { error: profileError } = await supabaseAdmin.from('user_profiles').insert([{
      id: userId,
      name: input.name.trim(),
      phone,
      bank_name: input.bankName?.trim() || null,
      bank_account: bankAccount || null,
      worker_role: 'user',
      resident_reg_no_enc: encryptResidentId(`${residentFront}${residentBack}`),
      resident_reg_no_masked: maskResidentId(residentFront, residentBack),
      ...(kakaoPending ? { kakao_id: kakaoPending.kakaoId, kakao_linked_at: new Date().toISOString(), kakao_only: true } : {}),
    }])

    if (profileError) {
      // 프로필 실패 시 생성된 auth 유저도 정리
      await supabaseAdmin.auth.admin.deleteUser(userId)
      return { success: false, error: `프로필 저장 실패: ${profileError.message}` }
    }

    // 인사관리(staff_profiles)에 같은 이름의 미연결 프로필이 있으면 자동 연결
    // → 가입 즉시 마이페이지에서 본인 근무 일정을 볼 수 있다
    // 없으면 가입 화면에서 고른 근무지로 새로 만든다 — 관리자가 배치하기 전까지 로그인조차 못 하던 걸 막는다
    let placedAt: string | null = null
    let linkedExisting = false
    try {
      const { data: staffMatches } = await supabaseAdmin
        .from('staff_profiles')
        .select('id, phone')
        .is('user_profile_id', null)
        .eq('name', input.name.trim())
      const match = (staffMatches ?? []).find(s => {
        const staffPhone = normalizePhone(s.phone ?? '')
        // 양쪽에 전화번호가 있으면 일치해야 하고, 동명이인(2건 이상)은 전화번호 일치만 허용
        if (staffPhone && phone) return staffPhone === phone
        return (staffMatches ?? []).length === 1
      })
      if (match) {
        await supabaseAdmin.from('staff_profiles').update({ user_profile_id: userId }).eq('id', match.id)
        linkedExisting = true
      } else if (input.workplace != null) {
        let popupId: number | null = null
        if (input.workplace === 'kitchen') {
          placedAt = '주방'
        } else {
          // 지금 운영 중인 활성 팝업만 — 직접 호출로 아무 팝업 id나 넣지 못하게
          const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
          const { data: popup } = await supabaseAdmin.from('popup_events').select('id, name, is_active')
            .eq('id', input.workplace).lte('start_date', today).gte('end_date', today).maybeSingle()
          if (popup && popup.is_active !== false) { popupId = popup.id as number; placedAt = popup.name as string }
        }
        if (placedAt) {
          const { error: staffError } = await supabaseAdmin.from('staff_profiles').insert([{
            name: input.name.trim(),
            phone: phone || null,
            bank_name: input.bankName?.trim() || null,
            bank_account: bankAccount || null,
            staff_role: popupId != null ? 'cashier' : 'kitchen',
            popup_id: popupId,
            status: 'confirmed',
            // 임시 프로필 표시 — 시급이 들어가면 인사의 '가입 · 시급 필요' 뱃지가 저절로 사라진다
            auto_created: true,
            user_profile_id: userId,
          }])
          if (staffError) placedAt = null
        }
      }
    } catch { placedAt = null /* 자동 연결·배치 실패는 가입을 막지 않는다 */ }

    // 카카오 가입은 비밀번호 로그인이 없으니 여기서 바로 세션을 만든다
    if (kakaoPending) {
      await issueSessionForUser(userId)
      await clearPending()
    }

    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      // 연락처·주민번호·계좌는 외부(디스코드)로 보내지 않는다 — 이름과 배치 상태만
      await notifyDiscord('add', '👤 새 직원 가입', `**${input.name.trim()}**`, [
        { name: '가입 방식', value: kakaoPending ? '카카오' : '이메일·비밀번호', inline: true },
        {
          name: '인사',
          value: linkedExisting ? '등록돼 있던 프로필에 연결'
            : placedAt ? `${placedAt}(으)로 자동 배치 — 시급·스케줄을 넣어 주세요`
            : '배치 안 됨 — 인사에서 근무지를 정해 주세요',
          inline: true,
        },
      ], '/hr')
    })

    return { success: true, data: { userId } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

export async function setUserRole(userId: string, role: AccountRole): Promise<ApiResponse> {
  return wrap(async () => {
    await requireAdmin()
    // 직접 호출로 임의 문자열이 역할로 저장되지 않게 — 역할 값은 proxy·게이트가 그대로 신뢰한다
    if (!(role in ACCOUNT_ROLE_LABEL)) throw new Error('알 수 없는 권한입니다.')

    const { data: profile } = await supabaseAdmin.from('user_profiles').select('name, worker_role').eq('id', userId).maybeSingle()
    if (!profile) throw new Error('계정 프로필을 찾을 수 없습니다.')

    // 권한의 기준은 app_metadata.role이므로 먼저 쓴다. 다음 worker_role 저장이 실패하면 되돌려 둘이 갈라지지 않게 한다
    // — 갈라지면 설정 화면은 새 역할을 보여주는데 실제 권한은 옛 역할로 남는다(2026-10 장애와 같은 상태).
    // DB 트리거(sync_worker_role_to_app_metadata)도 worker_role 변경을 app_metadata에 반영하지만,
    // 트리거 적용 전 배포에서도 맞게 동작하도록 여기서 직접 쓴다(같은 값이라 트리거는 아무것도 바꾸지 않는다).
    // Auth는 app_metadata를 키 단위로 병합하므로 provider 등 기존 값은 유지된다.
    // 새 역할은 다음 토큰 갱신(최대 JWT 만료 시간) 또는 재로그인부터 적용된다.
    const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(userId, { app_metadata: { role } })
    if (authError) throw new Error(`권한 반영 실패: ${authError.message}`)

    const { error } = await supabaseAdmin
      .from('user_profiles')
      .update({ worker_role: role })
      .eq('id', userId)
    if (error) {
      const { error: revertError } = await supabaseAdmin.auth.admin.updateUserById(userId, { app_metadata: { role: profile.worker_role } })
      throw new Error(revertError
        ? `권한 저장 실패(${error.message}) — 되돌리기도 실패했습니다: ${revertError.message}. 다시 시도해주세요.`
        : error.message)
    }

    const label = ACCOUNT_ROLE_LABEL[role]
    const prevLabel = ACCOUNT_ROLE_LABEL[profile.worker_role as AccountRole] ?? profile.worker_role ?? '-'
    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('edit', '🔐 권한 변경', `**${profile?.name ?? userId}**`, [
        { name: '변경', value: `${prevLabel} → ${label}` },
      ], '/settings')
    })
  })
}

/** user_profiles + auth 계정 삭제 공통 로직 — 실패 시 error.message, 성공 시 삭제된 계정 이름을 반환 */
async function deleteUserAccountById(userId: string, fallbackName: string): Promise<{ error: string } | { name: string }> {
  const { data: profile } = await supabaseAdmin.from('user_profiles').select('name').eq('id', userId).maybeSingle()
  const name = profile?.name ?? fallbackName

  // Auth 계정을 먼저 지운다 — user_profiles는 ON DELETE CASCADE로 함께 지워진다. 프로필을 먼저 지우고
  // deleteUser가 실패하면 목록에서는 사라졌는데 app_metadata.role로 로그인·관리자 권한은 남는 계정이 생긴다.
  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId)
  if (error) return { error: error.message }

  // 본인이 올린 보건증·프사 파일도 지운다 — 계정이 없어진 뒤 개인 서류가 스토리지에 남지 않게.
  // 인사 기록(staff_profiles, staff/<id>/ 보건증)은 근무 기록이라 그대로 둔다. 실패해도 탈퇴는 끝난 것으로 본다.
  await Promise.all([HEALTH_CERT_BUCKET, AVATAR_BUCKET].map(async bucket => {
    const { data: files } = await supabaseAdmin.storage.from(bucket).list(userId, { limit: 100 })
    const paths = (files ?? []).map(f => `${userId}/${f.name}`)
    if (paths.length > 0) await supabaseAdmin.storage.from(bucket).remove(paths)
  })).catch(err => console.error('[deleteUser] 파일 정리 실패:', err))
  return { name }
}

export async function deleteMyAccount(): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    const result = await deleteUserAccountById(user.id, user.email ?? user.id)
    if ('error' in result) return { success: false, error: result.error }

    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('delete', '🚪 직원 탈퇴', `**${result.name}** 님이 직접 탈퇴했어요. 계정과 프로필 정보가 지워졌어요.`, undefined, '/hr')
    })

    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 관리자가 다른 직원 계정을 강제 탈퇴시킨다 — staff_profiles 연결은 ON DELETE SET NULL로 자동 해제(HR 기록은 유지) */
export async function adminDeleteUserAccount(userId: string): Promise<ApiResponse> {
  try {
    const admin = await getAuthUser()
    if (!admin || admin.role !== 'admin') return { success: false, error: '권한이 없습니다.' }
    if (admin.id === userId) return { success: false, error: '본인 계정은 여기서 탈퇴할 수 없습니다.' }

    const result = await deleteUserAccountById(userId, userId)
    if ('error' in result) return { success: false, error: result.error }

    // 관리자 삭제도 알림 — 직접 탈퇴만 알리고 관리자 삭제는 조용하던 걸 맞춘다
    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('delete', '🗑️ 계정 삭제(관리자)', `**${result.name}** 계정을 관리자가 삭제했어요.`, undefined, '/settings')
    })
    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

// 헷갈리는 글자(0·o, 1·l·i)를 뺀 임시 비밀번호 — 말로 불러 주거나 카톡으로 보내 한 번만 쓴다
const TEMP_LETTERS = 'abcdefghjkmnpqrstuvwxyz'
const TEMP_DIGITS = '23456789'
function makeTempPassword(): string {
  const pick = (set: string, n: number) => Array.from({ length: n }, () => set[randomInt(set.length)]).join('')
  return `${pick(TEMP_LETTERS, 4)}${pick(TEMP_DIGITS, 4)}${pick(TEMP_LETTERS, 2)}`
}

/** 관리자가 직원 비밀번호를 무작위 임시 비밀번호로 바꾼다 — 관리자에게 한 번만 보여 주고 저장하지 않는다. 다음 로그인 때 본인이 새로 만든다 */
export async function resetWorkerPassword(userId: string): Promise<ApiResponse<{ name: string; tempPassword: string }>> {
  return wrap(async () => {
    await requireAdmin()

    const { data: profile } = await supabaseAdmin.from('user_profiles').select('name').eq('id', userId).maybeSingle()
    if (!profile) throw new Error('사용자를 찾을 수 없습니다.')

    const tempPassword = makeTempPassword()
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { password: tempPassword, app_metadata: { [TEMP_PASSWORD_FLAG]: true } })
    if (error) throw new Error(error.message)
    // 카카오로 가입한 계정도 이제 비밀번호로 들어온다 — 표시를 풀어야 MY에서 비밀번호를 바꾸고 카카오를 다시 연결할 수 있다
    const { error: flagError } = await supabaseAdmin.from('user_profiles').update({ kakao_only: false }).eq('id', userId).eq('kakao_only', true)
    if (flagError) throw new Error(flagError.message)

    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('edit', '🔑 비밀번호 초기화', `**${profile.name}** 님의 비밀번호를 임시 비밀번호로 바꿨어요. 다음 로그인 때 새 비밀번호를 만들어요.`, undefined, '/settings')
    })

    return { name: profile.name, tempPassword }
  })
}

/** auth.users의 id → 이메일·마지막 로그인 (페이지를 끝까지 넘긴다) */
async function fetchAuthInfo(): Promise<Map<string, { email: string | null; last_sign_in_at: string | null }>> {
  const out = new Map<string, { email: string | null; last_sign_in_at: string | null }>()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(error.message)
    const users = data.users as { id: string; email?: string; last_sign_in_at?: string | null }[]
    for (const u of users) out.set(u.id, { email: u.email || null, last_sign_in_at: u.last_sign_in_at ?? null })
    if (users.length < 1000) break
  }
  return out
}

/**
 * id → 마지막 접속 시각. 로그인 시각만 보면 자동 로그인으로 계속 쓰는 사람이 뒤로 밀려서 세션 연장 시각까지 본다.
 * 못 읽어도 유저관리 화면은 열려야 하므로 빈 Map을 주고, 부르는 쪽이 로그인 시각으로 대신한다.
 */
async function fetchLastSeen(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin.rpc('list_user_last_seen')
  if (error) {
    console.error('[fetchLastSeen]', error.message)
    return new Map()
  }
  const rows = (data ?? []) as { user_id: string; last_seen_at: string | null }[]
  return new Map(rows.flatMap(r => (r.last_seen_at ? [[r.user_id, new Date(r.last_seen_at).toISOString()] as const] : [])))
}

export async function fetchAllUserProfiles(): Promise<ApiResponse<UserProfile[]>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('user_profiles')
      .select(USER_PROFILE_COLUMNS)
      .order('name')
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as UserProfile[]
    // 보건증은 비공개 버킷 — 목록 전체를 요청 하나로 서명
    const [certUrls, authInfo, lastSeen] = await Promise.all([
      signStoragePaths(HEALTH_CERT_BUCKET, rows.map(r => healthCertPath(r.health_cert_url)).filter((p): p is string => !!p)),
      fetchAuthInfo(),
      fetchLastSeen(),
    ])
    return rows.map(r => {
      const path = healthCertPath(r.health_cert_url)
      return { ...r, health_cert_url: path ? certUrls.get(path) ?? null : null, kakao_id: undefined, kakao_linked: !!r.kakao_id, email: authInfo.get(r.id)?.email ?? null, last_seen_at: lastSeen.get(r.id) ?? authInfo.get(r.id)?.last_sign_in_at ?? null }
    })
  })
}

/** 관리자가 4대보험 신고 등 목적으로 특정 직원의 주민등록번호 전체를 열람 */
export async function getResidentIdForInsurance(userId: string): Promise<ApiResponse<{ residentId: string }>> {
  try {
    await requireAdmin()

    const { data, error } = await supabaseAdmin
      .from('user_profiles')
      .select('name, resident_reg_no_enc')
      .eq('id', userId)
      .maybeSingle()
    if (error) return { success: false, error: error.message }
    if (!data?.resident_reg_no_enc) return { success: false, error: '등록된 주민등록번호가 없습니다.' }

    const residentId = decryptResidentId(data.resident_reg_no_enc)

    return { success: true, data: { residentId } }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}

/** 기존 가입자가 /my 페이지에서 본인 주민등록번호를 소급 입력 — 이미 등록된 경우 재입력 불가(관리 화면에서만 정정) */
export async function setMyResidentId(residentIdFront: string, residentIdBack: string): Promise<ApiResponse> {
  try {
    const user = await getAuthUser()
    if (!user) return { success: false, error: '로그인이 필요합니다.' }

    const front = residentIdFront.trim()
    const back = residentIdBack.trim()
    if (!isValidResidentRegistrationNumber(front, back)) {
      return { success: false, error: '주민등록번호가 올바르지 않습니다.' }
    }

    const { data: existing } = await supabaseAdmin
      .from('user_profiles')
      .select('resident_reg_no_enc')
      .eq('id', user.id)
      .maybeSingle()
    if (existing?.resident_reg_no_enc) {
      return { success: false, error: '이미 등록되어 있습니다. 정정이 필요하면 관리자에게 문의해주세요.' }
    }

    const { error } = await supabaseAdmin
      .from('user_profiles')
      .update({
        resident_reg_no_enc: encryptResidentId(`${front}${back}`),
        resident_reg_no_masked: maskResidentId(front, back),
      })
      .eq('id', user.id)
    if (error) return { success: false, error: error.message }

    return { success: true }
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: String(err) }
  }
}
