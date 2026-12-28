import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import {
  KAKAO_STATE_COOKIE, exchangeKakaoCode, fetchKakaoUser, kakaoConfig, kakaoRedirectUri, kakaoUnlinkedView, verifyPayload, type KakaoState,
} from '@/lib/kakao'
import { findSuggestion, findUserIdByKakaoId, issueSessionForUser, linkKakaoId, writePending, clearPending } from '@/lib/kakao-server'
import { createSupabaseServerClient } from '@/lib/supabase-server'

// 카카오에서 돌아오는 곳.
// 로그인·가입: (a) 연결된 계정 → 바로 세션 / (b)(c) 아니면 카카오 정보를 서명 쿠키에 담아 연결·가입 화면으로
// 연결(MY): 버튼 누른 그 사람 계정에 카카오 회원번호 저장
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin
  const to = (path: string) => NextResponse.redirect(new URL(path, origin))
  const cfg = kakaoConfig()
  if (!cfg) return to('/pos?kakao_error=disabled')

  const store = await cookies()
  const state = verifyPayload<KakaoState>(store.get(KAKAO_STATE_COOKIE)?.value, cfg.stateSecret)
  store.delete(KAKAO_STATE_COOKIE)
  const params = request.nextUrl.searchParams
  const back = state?.mode === 'link' ? '/my' : '/pos'
  // 고른 근무지를 돌려준다 — 카톡 앱에서 돌아오면 새 탭이라 브라우저 저장값이 없다
  const popupQ = state?.popup ? `&popup=${encodeURIComponent(state.popup)}` : ''
  // 가입하다 취소·실패하면 로그인 화면이 아니라 계정 만들기 화면으로 돌아간다
  const errQ = `${popupQ}${state?.mode === 'signup' ? '&from=signup' : ''}`

  // 위조 방지 — 우리가 시작한 요청(쿠키의 nonce)과 돌아온 state가 같아야 한다
  if (!state || params.get('state') !== state.nonce) return to(`${back}?kakao_error=state`)
  if (params.get('error')) return to(`${back}?kakao_error=cancelled${errQ}`)
  const code = params.get('code')
  if (!code) return to(`${back}?kakao_error=failed${errQ}`)

  try {
    const token = await exchangeKakaoCode(cfg, kakaoRedirectUri(origin), code)
    const kakao = await fetchKakaoUser(token)

    if (state.mode === 'link') {
      const supabase = await createSupabaseServerClient()
      const { data } = await supabase.auth.getUser()
      if (!data.user || data.user.id !== state.userId) return to('/my?kakao_error=session')
      await linkKakaoId(data.user.id, kakao.kakaoId)
      return to('/my?kakao=linked')
    }

    const linked = await findUserIdByKakaoId(kakao.kakaoId)
    if (linked) {
      await clearPending()
      await issueSessionForUser(linked)
      return to(`/pos?auth=kakao${popupQ}`)
    }

    const suggestUserId = await findSuggestion(kakao)
    await writePending({ ...kakao, suggestUserId })
    return to(`/pos?kakao=${kakaoUnlinkedView(state.mode, !!suggestUserId)}${popupQ}`)
  } catch (err) {
    console.error('[kakao callback]', err)
    const msg = err instanceof Error && err.message.includes('이미 다른 직원') ? 'taken' : 'failed'
    return to(`${back}?kakao_error=${msg}${errQ}`)
  }
}
