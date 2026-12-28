import { NextResponse, type NextRequest } from 'next/server'
import { cleanPopupParam, KAKAO_STATE_COOKIE, KAKAO_STATE_TTL_MS, kakaoAuthorizeUrl, kakaoConfig, kakaoRedirectUri, newNonce, parseKakaoMode, signPayload, type KakaoState } from '@/lib/kakao'
import { createSupabaseServerClient } from '@/lib/supabase-server'

// 카카오 로그인 시작 — state(위조 방지)를 서명 쿠키에 담고 카카오 동의 화면으로 보낸다.
// mode=login: 로그인 화면에서 / mode=signup: 계정 만들기 화면에서 / mode=link: 로그인한 사람이 MY에서 카카오를 연결
export async function GET(request: NextRequest) {
  const cfg = kakaoConfig()
  const origin = request.nextUrl.origin
  // format=json: 폰에서 JS SDK(카톡 앱 간편로그인)로 넘어갈 때 — 이동 대신 state·redirectUri만 돌려준다
  const asJson = request.nextUrl.searchParams.get('format') === 'json'
  if (!cfg) return asJson ? NextResponse.json({ error: 'disabled' }, { status: 404 }) : NextResponse.redirect(new URL('/pos?kakao_error=disabled', origin))

  const mode = parseKakaoMode(request.nextUrl.searchParams.get('mode'))
  const state: KakaoState = { nonce: newNonce(), mode }
  if (mode !== 'link') state.popup = cleanPopupParam(request.nextUrl.searchParams.get('popup'))
  if (mode === 'link') {
    const supabase = await createSupabaseServerClient()
    const { data } = await supabase.auth.getUser()
    if (!data.user) return asJson ? NextResponse.json({ error: 'auth' }, { status: 401 }) : NextResponse.redirect(new URL('/pos', origin))
    state.userId = data.user.id
  }

  const redirectUri = kakaoRedirectUri(origin)
  const res = asJson
    ? NextResponse.json({ state: state.nonce, redirectUri }, { headers: { 'Cache-Control': 'no-store' } })
    : NextResponse.redirect(kakaoAuthorizeUrl(cfg, redirectUri, state.nonce))
  res.cookies.set(KAKAO_STATE_COOKIE, signPayload(state, cfg.stateSecret, KAKAO_STATE_TTL_MS), {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: KAKAO_STATE_TTL_MS / 1000,
  })
  return res
}
