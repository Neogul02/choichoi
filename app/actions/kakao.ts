'use server'

import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { afterFailure, lockedMinutesLeft, type AdminCodeAttempt } from '@/lib/adminCodeLock'
import { kakaoEnabled, maskName } from '@/lib/kakao'
import { clearPending, findUserIdByEmail, isKioskUser, issueSessionForUser, linkKakaoId, readPending } from '@/lib/kakao-server'
import { requireAuth, wrap } from './_base'
import type { ApiResponse } from '@/types/api'

const expected = (message: string) => Object.assign(new Error(message), { expected: true })

export interface KakaoPendingInfo {
  nickname: string | null
  email: string | null
  emailVerified: boolean
  /** 같은 전화번호·이메일로 찾은 기존 계정 이름(가운데 가림) */
  suggestedName: string | null
}

/** 카카오에서 막 돌아온 사람의 정보 — 연결·가입 화면 채우기용 */
export async function getKakaoPending(): Promise<ApiResponse<KakaoPendingInfo | null>> {
  return wrap(async () => {
    if (!kakaoEnabled()) return null
    const p = await readPending()
    if (!p) return null
    let suggestedName: string | null = null
    if (p.suggestUserId) {
      const { data } = await supabaseAdmin.from('user_profiles').select('name').eq('id', p.suggestUserId).maybeSingle()
      suggestedName = data?.name ? maskName(data.name) : null
    }
    return { nickname: p.nickname, email: p.email, emailVerified: p.emailVerified, suggestedName }
  })
}

export async function cancelKakaoPending(): Promise<ApiResponse<null>> {
  return wrap(async () => { await clearPending(); return null })
}

/** 아이디(이메일 또는 이름) → 계정 id */
async function resolveIdentifier(identifier: string): Promise<string | null> {
  const t = identifier.trim()
  if (!t) return null
  if (t.includes('@')) return findUserIdByEmail(t)
  const { data } = await supabaseAdmin.from('user_profiles').select('id').eq('name', t).limit(2)
  return data && data.length === 1 ? data[0].id : null
}

/**
 * 기존 계정 비밀번호를 한 번 확인하고 카카오를 연결한 뒤 그 계정으로 로그인시킨다.
 * identifier가 없으면 카카오 정보로 찾은 후보 계정에 연결한다.
 * 연결 화면으로 남의 비밀번호를 대입하지 못하게 대상 계정별로 5번 틀리면 15분 잠근다(관리자 코드와 같은 규칙).
 */
export async function linkKakaoWithPassword(identifier: string | null, password: string): Promise<ApiResponse<null>> {
  return wrap(async () => {
    const pending = await readPending()
    if (!pending) throw expected('카카오 확인 시간이 지났어요. 카카오로 다시 시작해 주세요.')
    const userId = identifier ? await resolveIdentifier(identifier) : pending.suggestUserId
    if (!userId) throw expected(identifier ? '아이디 또는 비밀번호가 맞지 않아요.' : '연결할 계정을 찾을 수 없어요.')
    if (await isKioskUser(userId)) throw expected('이 계정은 카카오로 연결할 수 없어요.')

    const { data: row } = await supabaseAdmin.from('kakao_link_attempts').select('failed_count, locked_until').eq('user_id', userId).maybeSingle()
    const attempt: AdminCodeAttempt | null = row ? { failedCount: row.failed_count, lockedUntilMs: row.locked_until ? Date.parse(row.locked_until) : null } : null
    const left = lockedMinutesLeft(attempt, Date.now())
    if (left) throw expected(`비밀번호를 여러 번 틀려서 ${left}분 뒤에 다시 할 수 있어요.`)

    const { data: u } = await supabaseAdmin.auth.admin.getUserById(userId)
    const email = u.user?.email
    if (!email) throw expected('계정 정보를 불러올 수 없어요.')
    const verify = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
    const { error: signInError } = await verify.auth.signInWithPassword({ email, password })
    if (signInError) {
      const next = afterFailure(attempt, Date.now())
      await supabaseAdmin.from('kakao_link_attempts').upsert({
        user_id: userId, failed_count: next.failedCount,
        locked_until: next.lockedUntilMs ? new Date(next.lockedUntilMs).toISOString() : null, updated_at: new Date().toISOString(),
      })
      throw expected(next.lockedUntilMs ? '비밀번호를 여러 번 틀려서 15분 동안 잠겼어요.' : identifier ? '아이디 또는 비밀번호가 맞지 않아요.' : '비밀번호가 맞지 않아요.')
    }
    await supabaseAdmin.from('kakao_link_attempts').delete().eq('user_id', userId)

    try {
      await linkKakaoId(userId, pending.kakaoId)
    } catch (e) {
      throw expected(e instanceof Error ? e.message : '카카오를 연결하지 못했어요.')
    }
    await issueSessionForUser(userId)
    await clearPending()

    const { data: prof } = await supabaseAdmin.from('user_profiles').select('name').eq('id', userId).maybeSingle()
    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('edit', '🟡 카카오 연결', `**${prof?.name ?? '직원'}** 님이 기존 계정에 카카오를 연결했어요. 다음부터 카카오로 로그인해요.`, undefined, '/settings')
    })
    return null
  })
}

/** MY에서 카카오 연결 해제 — 카카오로만 가입한 계정은 해제하면 들어올 방법이 없어 막는다 */
export async function unlinkMyKakao(): Promise<ApiResponse<null>> {
  return wrap(async () => {
    const user = await requireAuth()
    const { data } = await supabaseAdmin.from('user_profiles').select('kakao_only').eq('id', user.id).maybeSingle()
    if (data?.kakao_only) throw expected('카카오로 가입한 계정이라 연결을 끊을 수 없어요.')
    const { error } = await supabaseAdmin.from('user_profiles').update({ kakao_id: null, kakao_linked_at: null }).eq('id', user.id)
    if (error) throw new Error(error.message)
    after(async () => {
      const { data: prof } = await supabaseAdmin.from('user_profiles').select('name').eq('id', user.id).maybeSingle()
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('edit', '⚪ 카카오 연결 해제', `**${prof?.name ?? '직원'}** 님이 카카오 연결을 끊었어요. 비밀번호로 로그인해요.`, undefined, '/settings')
    })
    return null
  })
}
