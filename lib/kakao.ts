import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { normalizePhone } from '@/lib/phone'

// 카카오 로그인(직접 OAuth) — 서버 전용. REST 키·client secret은 클라이언트 번들에 넣지 않는다.
// Supabase 기본 Kakao provider를 쓰지 않는 이유: 처음 들어오는 순간 새 계정을 만들어 버려
// "같은 사람의 기존 계정에 비밀번호 확인 후 연결"을 할 수 없다.

export const KAKAO_STATE_COOKIE = 'kakao_state'
export const KAKAO_PENDING_COOKIE = 'kakao_pending'
export const KAKAO_STATE_TTL_MS = 10 * 60 * 1000
// 가입 폼(주민번호·보건증)을 채우는 동안 만료되지 않게 넉넉히 둔다
export const KAKAO_PENDING_TTL_MS = 30 * 60 * 1000

export interface KakaoConfig {
  restKey: string
  clientSecret: string
  stateSecret: string
}

export function kakaoConfig(): KakaoConfig | null {
  const restKey = process.env.KAKAO_REST_API_KEY
  const clientSecret = process.env.KAKAO_CLIENT_SECRET
  const stateSecret = process.env.KAKAO_STATE_SECRET
  if (!restKey || !clientSecret || !stateSecret) return null
  return { restKey, clientSecret, stateSecret }
}

export const kakaoEnabled = () => kakaoConfig() !== null

/** 돌아올 주소 — 카카오 콘솔에 등록한 것과 글자까지 같아야 한다. 접속한 도메인 기준(www.choichoi.app / localhost:3000) */
export function kakaoRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/auth/kakao/callback`
}

// ── 서명 쿠키 — 내용은 보이되(이름·이메일 정도) 위조·변조는 못 하게 HMAC으로 묶는다 ──

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url')
}

export function signPayload<T extends object>(payload: T, secret: string, ttlMs: number, nowMs = Date.now()): string {
  const body = b64url(JSON.stringify({ ...payload, exp: nowMs + ttlMs }))
  const mac = createHmac('sha256', secret).update(body).digest('base64url')
  return `${body}.${mac}`
}

export function verifyPayload<T extends object>(token: string | undefined | null, secret: string, nowMs = Date.now()): T | null {
  if (!token) return null
  const [body, mac] = token.split('.')
  if (!body || !mac) return null
  const expected = createHmac('sha256', secret).update(body).digest()
  let given: Buffer
  try { given = Buffer.from(mac, 'base64url') } catch { return null }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp?: number }
    if (typeof data.exp !== 'number' || data.exp < nowMs) return null
    return data
  } catch {
    return null
  }
}

export const newNonce = () => randomBytes(16).toString('base64url')

/** login: 로그인 화면 / signup: 계정 만들기 화면 / link: 로그인한 사람이 MY에서 연결 */
export type KakaoMode = 'login' | 'signup' | 'link'

export const parseKakaoMode = (v: string | null | undefined): KakaoMode => (v === 'link' || v === 'signup' ? v : 'login')

/**
 * 연결된 계정이 없는 카카오 사용자를 어느 화면으로 보낼지(/pos?kakao=…).
 * 가입하러 왔어도 기존 계정 후보가 있으면 연결을 먼저 권한다 — 같은 사람 계정이 둘 생기지 않게.
 */
export function kakaoUnlinkedView(mode: KakaoMode, hasSuggestion: boolean): 'signup' | 'link' | 'choice' {
  if (hasSuggestion) return 'link'
  return mode === 'signup' ? 'signup' : 'choice'
}

export interface KakaoState {
  nonce: string
  mode: KakaoMode
  /** link 모드 — 버튼을 누른 로그인 사용자. 돌아왔을 때 같은 사람인지 본다 */
  userId?: string
  /** login·signup 모드 — 고른 근무지('kitchen' 또는 팝업 id). 카톡 앱에서 돌아오면 새 탭이라 sessionStorage가 비어 있어 서버가 들고 간다 */
  popup?: string
}

/** 근무지 값 검사 — 'kitchen' 또는 숫자 id만 */
export function cleanPopupParam(v: string | null | undefined): string | undefined {
  return v && /^(kitchen|\d{1,9})$/.test(v) ? v : undefined
}

/** 카카오가 인증한 정보만 담는다. 30분 뒤 만료. 비밀번호 확인 연결·카카오 가입에서 서버가 다시 읽는다 */
export interface KakaoPending {
  kakaoId: string
  nickname: string | null
  email: string | null
  emailVerified: boolean
  phone: string | null
  /** 같은 이메일·전화번호로 찾은 기존 계정(있으면) */
  suggestUserId: string | null
}

// ── 카카오 API ──

/** 카카오 전화번호 형식(+82 10-1234-5678) → 01012345678. 형식이 이상하면 null */
export function normalizeKakaoPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const digits = raw.replace(/[^\d+]/g, '')
  const local = digits.startsWith('+82') ? `0${digits.slice(3)}` : digits.replace(/\D/g, '')
  const p = normalizePhone(local)
  return /^01\d{8,9}$/.test(p) ? p : null
}

export function kakaoAuthorizeUrl(cfg: KakaoConfig, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: cfg.restKey, redirect_uri: redirectUri, response_type: 'code', state })
  return `https://kauth.kakao.com/oauth/authorize?${q}`
}

export async function exchangeKakaoCode(cfg: KakaoConfig, redirectUri: string, code: string): Promise<string> {
  const res = await fetch('https://kauth.kakao.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.restKey,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
    cache: 'no-store',
  })
  const json = await res.json().catch(() => ({})) as { access_token?: string; error_description?: string }
  if (!res.ok || !json.access_token) throw new Error(`카카오 토큰 발급 실패: ${json.error_description ?? res.status}`)
  return json.access_token
}

export interface KakaoUser {
  kakaoId: string
  nickname: string | null
  email: string | null
  emailVerified: boolean
  phone: string | null
}

interface KakaoMeResponse {
  id?: number
  kakao_account?: {
    profile?: { nickname?: string }
    email?: string
    is_email_valid?: boolean
    is_email_verified?: boolean
    phone_number?: string
  }
}

export function parseKakaoMe(json: KakaoMeResponse): KakaoUser | null {
  if (json.id == null) return null
  const acc = json.kakao_account ?? {}
  const email = acc.email?.trim().toLowerCase() || null
  return {
    kakaoId: String(json.id),
    nickname: acc.profile?.nickname?.trim() || null,
    email,
    emailVerified: !!email && acc.is_email_valid !== false && acc.is_email_verified === true,
    // 전화번호는 동의항목 심사가 통과돼야 온다 — 없으면 이메일로만 찾는다
    phone: normalizeKakaoPhone(acc.phone_number),
  }
}

export async function fetchKakaoUser(accessToken: string): Promise<KakaoUser> {
  const res = await fetch('https://kapi.kakao.com/v2/user/me', {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  })
  const json = await res.json().catch(() => ({})) as KakaoMeResponse
  const user = res.ok ? parseKakaoMe(json) : null
  if (!user) throw new Error('카카오 사용자 정보를 받지 못했습니다.')
  return user
}

/** 이름 가운데 가리기 — 연결 화면에 "홍*동 님 계정" */
export function maskName(name: string): string {
  const n = name.trim()
  if (n.length <= 1) return n
  if (n.length === 2) return `${n[0]}*`
  return `${n[0]}${'*'.repeat(n.length - 2)}${n[n.length - 1]}`
}
