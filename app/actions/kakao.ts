'use server'

import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { afterFailure, lockedMinutesLeft, type AdminCodeAttempt } from '@/lib/adminCodeLock'
import { kakaoEnabled, maskName } from '@/lib/kakao'
import { clearPending, findUserIdByEmail, isKioskUser, issueSessionForUser, linkKakaoId, readPending } from '@/lib/kakao-server'
import { requireAdmin, requireAuth, wrap } from './_base'
import { birthMatchesMaskedResident, normalizeBirth } from '@/lib/kakaoLinkMatch'
import { normalizePhone, isValidKoreanPhone } from '@/lib/phone'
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
    if (!userId) throw expected(identifier ? '아이디(이메일 또는 이름)를 찾을 수 없어요.' : '연결할 계정을 찾을 수 없어요.')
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
      throw expected(next.lockedUntilMs ? '비밀번호를 여러 번 틀려서 15분 동안 잠겼어요.' : '비밀번호가 맞지 않아요.')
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

// ── 전화번호 + 생년월일로 연동 요청 → 관리자 승인 ──

/** 맞는 계정이 없을 때와 생일이 틀렸을 때 같은 문구 — 어떤 번호가 가입돼 있는지 알려 주지 않는다 */
const NO_MATCH = '일치하는 계정을 찾지 못했어요. 전화번호와 생년월일을 확인하거나 관리자에게 문의해 주세요.'

/**
 * 카카오에서 막 돌아온 사람이 전화번호 + 생년월일을 넣으면, 맞는 기존 계정에 '연동 요청'을 남긴다.
 * 바로 연결하지 않는다 — 같은 매장 직원끼리 번호·생일을 알기 쉬워서 관리자가 승인해야 붙는다.
 * 생년월일 대입을 막으려고 대상 계정별로 5번 틀리면 15분 잠근다(비밀번호 연결과 같은 표).
 */
export async function requestKakaoLink(phoneInput: string, birthInput: string): Promise<ApiResponse<{ name: string }>> {
  return wrap(async () => {
    const pending = await readPending()
    if (!pending) throw expected('카카오 확인 시간이 지났어요. 카카오로 다시 시작해 주세요.')
    if (!isValidKoreanPhone(phoneInput)) throw expected('전화번호를 확인해 주세요. 예: 010-1234-5678')
    const birth = normalizeBirth(birthInput)
    if (!birth) throw expected('생년월일 6자리를 넣어 주세요. 예: 990101')
    const phone = normalizePhone(phoneInput)

    const { data: rows, error } = await supabaseAdmin
      .from('user_profiles')
      .select('id, name, resident_reg_no_masked, kakao_id')
      .eq('phone', phone)
      .limit(2)
    if (error) throw new Error(error.message)
    // 같은 번호 계정이 둘 이상이면 고르지 않는다 — 관리자에게
    if (!rows || rows.length !== 1) throw expected(NO_MATCH)
    const target = rows[0]
    if (await isKioskUser(target.id)) throw expected(NO_MATCH)

    const { data: row } = await supabaseAdmin.from('kakao_link_attempts').select('failed_count, locked_until').eq('user_id', target.id).maybeSingle()
    const attempt: AdminCodeAttempt | null = row ? { failedCount: row.failed_count, lockedUntilMs: row.locked_until ? Date.parse(row.locked_until) : null } : null
    const left = lockedMinutesLeft(attempt, Date.now())
    if (left) throw expected(`여러 번 틀려서 ${left}분 뒤에 다시 할 수 있어요.`)

    if (!birthMatchesMaskedResident(target.resident_reg_no_masked, birth)) {
      const next = afterFailure(attempt, Date.now())
      await supabaseAdmin.from('kakao_link_attempts').upsert({
        user_id: target.id, failed_count: next.failedCount,
        locked_until: next.lockedUntilMs ? new Date(next.lockedUntilMs).toISOString() : null, updated_at: new Date().toISOString(),
      })
      throw expected(next.lockedUntilMs ? '여러 번 틀려서 15분 동안 잠겼어요.' : NO_MATCH)
    }
    await supabaseAdmin.from('kakao_link_attempts').delete().eq('user_id', target.id)
    if (target.kakao_id) throw expected('이 계정은 이미 다른 카카오와 연결돼 있어요. 관리자에게 문의해 주세요.')

    // 같은 카카오의 대기 요청이 있으면 그 행을 고친다(부분 unique 인덱스)
    const { data: existing } = await supabaseAdmin.from('kakao_link_requests').select('id').eq('kakao_id', pending.kakaoId).eq('status', 'pending').maybeSingle()
    const write = existing
      ? supabaseAdmin.from('kakao_link_requests').update({ user_id: target.id, kakao_nickname: pending.nickname, created_at: new Date().toISOString() }).eq('id', existing.id)
      : supabaseAdmin.from('kakao_link_requests').insert({ user_id: target.id, kakao_id: pending.kakaoId, kakao_nickname: pending.nickname })
    const { error: wErr } = await write
    if (wErr) throw new Error(wErr.message)
    await clearPending()

    after(async () => {
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('edit', '🟡 카카오 연동 요청', `**${target.name}** 님 계정에 카카오 연결을 요청했어요. 설정 › 유저 관리에서 승인해 주세요.`, [
        { name: '카카오 닉네임', value: pending.nickname || '-', inline: true },
      ], '/settings')
    })
    return { name: maskName(target.name) }
  })
}

export interface KakaoLinkRequestRow {
  id: number
  userId: string
  name: string
  phone: string | null
  kakaoNickname: string | null
  createdAt: string
}

/** 설정 › 유저 관리 — 승인을 기다리는 카카오 연동 요청 */
export async function fetchKakaoLinkRequests(): Promise<ApiResponse<KakaoLinkRequestRow[]>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin
      .from('kakao_link_requests')
      .select('id, user_id, kakao_nickname, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    const rows = data ?? []
    if (rows.length === 0) return []
    const { data: profiles, error: pErr } = await supabaseAdmin.from('user_profiles').select('id, name, phone').in('id', rows.map(r => r.user_id))
    if (pErr) throw new Error(pErr.message)
    const byId = new Map((profiles ?? []).map(p => [p.id as string, p]))
    return rows.map(r => ({
      id: r.id as number,
      userId: r.user_id as string,
      name: (byId.get(r.user_id)?.name as string | undefined) ?? '(삭제된 계정)',
      phone: (byId.get(r.user_id)?.phone as string | null | undefined) ?? null,
      kakaoNickname: r.kakao_nickname as string | null,
      createdAt: r.created_at as string,
    }))
  })
}

/** 연동 요청 승인·거절 — 승인하면 그 계정에 카카오 회원번호를 붙인다. 직원은 카카오로 로그인을 다시 누르면 바로 들어온다 */
export async function decideKakaoLinkRequest(id: number, approve: boolean): Promise<ApiResponse<null>> {
  return wrap(async () => {
    const admin = await requireAdmin()
    const { data: req, error } = await supabaseAdmin
      .from('kakao_link_requests')
      .select('id, user_id, kakao_id, status')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!req || req.status !== 'pending') throw expected('이미 처리된 요청이에요.')
    if (approve) {
      try {
        await linkKakaoId(req.user_id, req.kakao_id)
      } catch (e) {
        throw expected(e instanceof Error ? e.message : '카카오를 연결하지 못했어요.')
      }
    }
    const { error: uErr } = await supabaseAdmin.from('kakao_link_requests')
      .update({ status: approve ? 'approved' : 'rejected', decided_at: new Date().toISOString(), decided_by: admin.id })
      .eq('id', id)
    if (uErr) throw new Error(uErr.message)
    after(async () => {
      const { data: prof } = await supabaseAdmin.from('user_profiles').select('name').eq('id', req.user_id).maybeSingle()
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord(approve ? 'add' : 'delete', approve ? '🟢 카카오 연동 승인' : '⚪ 카카오 연동 거절',
        `**${prof?.name ?? '직원'}** 님의 카카오 연동 요청을 ${approve ? '승인했어요. 다음부터 카카오로 로그인해요.' : '거절했어요.'}`, undefined, '/settings')
    })
    return null
  })
}
