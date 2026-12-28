'use client'

import { hardNavigate } from '@/lib/hardNavigate'
import type { KakaoMode } from '@/lib/kakao'

// 폰에서는 카카오 JS SDK로 카톡 앱 간편로그인을 연다 — 브라우저의 카카오계정 로그인(2단계 인증)은
// iCloud 비공개 릴레이처럼 IP가 바뀌는 환경에서 "접속 정보를 확인해 주세요"로 막힌다.
// 인가 코드는 똑같이 /api/auth/kakao/callback 으로 오므로 서버 흐름은 그대로다.
// JS 키가 없거나 PC거나 SDK가 실패하면 예전처럼 서버 라우트로 이동한다.

const JS_KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY
const SDK_SRC = 'https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js'
const SDK_INTEGRITY = 'sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj'

interface KakaoSdk {
  init(key: string): void
  isInitialized(): boolean
  Auth: { authorize(opts: { redirectUri: string; state: string; throughTalk?: boolean }): void }
}

let sdkPromise: Promise<KakaoSdk> | null = null

function loadSdk(): Promise<KakaoSdk> {
  const w = window as unknown as { Kakao?: KakaoSdk }
  if (w.Kakao) return Promise.resolve(w.Kakao)
  sdkPromise ??= new Promise<KakaoSdk>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SDK_SRC
    s.integrity = SDK_INTEGRITY
    s.crossOrigin = 'anonymous'
    s.async = true
    s.onload = () => (w.Kakao ? resolve(w.Kakao) : reject(new Error('Kakao SDK 없음')))
    s.onerror = () => { sdkPromise = null; reject(new Error('Kakao SDK 로드 실패')) }
    document.head.appendChild(s)
  })
  return sdkPromise
}

function isMobile(): boolean {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
}

// 카카오로 떠난 시각 — 로그인 없이 되돌아오면(카카오 화면에서 막힘) 안내를 한 번 띄운다
const STARTED_KEY = 'choichoi_kakao_started'
const STARTED_TTL_MS = 10 * 60 * 1000

/** 카카오로 떠났다가 결과 없이 돌아왔는지 — 확인하면서 표시를 지운다 */
export function takeKakaoStarted(): boolean {
  try {
    const t = Number(sessionStorage.getItem(STARTED_KEY))
    sessionStorage.removeItem(STARTED_KEY)
    return t > 0 && Date.now() - t < STARTED_TTL_MS
  } catch { return false }
}

export async function startKakao(mode: KakaoMode, popup?: string): Promise<void> {
  try { sessionStorage.setItem(STARTED_KEY, String(Date.now())) } catch { /* ignore */ }
  const route = `/api/auth/kakao/start?mode=${mode}${popup ? `&popup=${encodeURIComponent(popup)}` : ''}`
  if (!JS_KEY || !isMobile()) { hardNavigate(route); return }
  try {
    const [Kakao, res] = await Promise.all([
      loadSdk(),
      fetch(`${route}&format=json`, { cache: 'no-store', credentials: 'same-origin' }),
    ])
    if (!res.ok) throw new Error(`start ${res.status}`)
    const { state, redirectUri } = (await res.json()) as { state: string; redirectUri: string }
    if (!Kakao.isInitialized()) Kakao.init(JS_KEY)
    Kakao.Auth.authorize({ redirectUri, state, throughTalk: true })
  } catch {
    hardNavigate(route)
  }
}
