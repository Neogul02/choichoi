import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import {
  KAKAO_PENDING_COOKIE, KAKAO_PENDING_TTL_MS, kakaoConfig, signPayload, verifyPayload,
  type KakaoPending, type KakaoUser,
} from '@/lib/kakao'

// 카카오 로그인 서버 공용 — 라우트(start/callback)와 서버 액션(app/actions/kakao.ts)이 같이 쓴다. 서버 코드에서만 import.

const cookieBase = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' }

export async function readPending(): Promise<KakaoPending | null> {
  const cfg = kakaoConfig()
  if (!cfg) return null
  const store = await cookies()
  return verifyPayload<KakaoPending>(store.get(KAKAO_PENDING_COOKIE)?.value, cfg.stateSecret)
}

export async function writePending(p: KakaoPending): Promise<void> {
  const cfg = kakaoConfig()
  if (!cfg) throw new Error('카카오 로그인이 설정되지 않았습니다.')
  const store = await cookies()
  store.set(KAKAO_PENDING_COOKIE, signPayload(p, cfg.stateSecret, KAKAO_PENDING_TTL_MS), { ...cookieBase, maxAge: KAKAO_PENDING_TTL_MS / 1000 })
}

export async function clearPending(): Promise<void> {
  const store = await cookies()
  store.delete(KAKAO_PENDING_COOKIE)
}

export async function findUserIdByKakaoId(kakaoId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('user_profiles').select('id').eq('kakao_id', kakaoId).maybeSingle()
  return data?.id ?? null
}

/** 이메일로 auth 계정 찾기 — 직원 수가 적어(수십 명) 목록에서 찾는다 */
export async function findUserIdByEmail(email: string): Promise<string | null> {
  const target = email.trim().toLowerCase()
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(error.message)
    const users = data.users as { id: string; email?: string }[]
    const hit = users.find(u => u.email?.toLowerCase() === target)
    if (hit) return hit.id
    if (users.length < 200) return null
  }
  return null
}

/** 출근부(kiosk) 계정은 카카오로 연결하지 않는다 */
export async function isKioskUser(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId)
  return data.user?.app_metadata?.role === 'kiosk'
}

/**
 * 연결 안 된 카카오 사용자의 기존 계정 후보 — 카카오가 인증한 전화번호가 딱 한 계정과 같으면 그 계정,
 * 아니면 인증된 이메일이 같은 계정. 동명이인 때문에 이름은 쓰지 않는다. 후보여도 바로 연결하지 않고 비밀번호를 한 번 받는다.
 */
export async function findSuggestion(k: KakaoUser): Promise<string | null> {
  if (k.phone) {
    const { data } = await supabaseAdmin.from('user_profiles').select('id').eq('phone', k.phone).is('kakao_id', null).limit(2)
    if (data && data.length === 1 && !(await isKioskUser(data[0].id))) return data[0].id
    if (data && data.length > 1) return null // 같은 번호 계정이 둘 이상 — 고르지 않는다
  }
  if (k.email && k.emailVerified) {
    const id = await findUserIdByEmail(k.email)
    if (id && !(await isKioskUser(id))) {
      const { data } = await supabaseAdmin.from('user_profiles').select('kakao_id').eq('id', id).maybeSingle()
      if (data && !data.kakao_id) return id
    }
  }
  return null
}

/**
 * 그 계정으로 로그인 세션 쿠키를 만든다 — 이메일을 보내지 않는 매직링크 토큰을 서버에서 바로 확인한다.
 * 라우트 핸들러·서버 액션 안에서만 부를 것(쿠키를 쓴다).
 */
export async function issueSessionForUser(userId: string): Promise<{ email: string }> {
  const { data: u, error: uErr } = await supabaseAdmin.auth.admin.getUserById(userId)
  const email = u.user?.email
  if (uErr || !email) throw new Error('계정 정보를 불러올 수 없습니다.')
  const { data: link, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email })
  const tokenHash = link?.properties?.hashed_token
  if (linkErr || !tokenHash) throw new Error(`로그인 토큰 발급 실패: ${linkErr?.message ?? ''}`)
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: tokenHash })
  if (error) throw new Error(`로그인 실패: ${error.message}`)
  return { email }
}

export async function linkKakaoId(userId: string, kakaoId: string): Promise<void> {
  const owner = await findUserIdByKakaoId(kakaoId)
  if (owner && owner !== userId) throw new Error('이 카카오 계정은 이미 다른 직원 계정에 연결돼 있어요.')
  const { error } = await supabaseAdmin.from('user_profiles')
    .update({ kakao_id: kakaoId, kakao_linked_at: new Date().toISOString() })
    .eq('id', userId)
  if (error) throw new Error(error.message)
}

/** 이 카카오 계정으로 관리자 승인을 기다리는 연동 요청이 있는지 — 다시 카카오로 들어오면 대기 화면을 보여준다 */
export async function hasPendingLinkRequest(kakaoId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from('kakao_link_requests').select('id').eq('kakao_id', kakaoId).eq('status', 'pending').limit(1)
  return (data ?? []).length > 0
}
