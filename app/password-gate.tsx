'use client'

import { hardNavigate } from '@/lib/hardNavigate'
import { startKakao, takeKakaoStarted } from '@/lib/kakaoClient'
import BusinessFooter from '@/components/BusinessFooter'
import { kstToday } from '@/lib/date'
import { withRo } from '@/lib/josa'
import { useEffect, useRef, useState } from 'react'
import { formatBankAccountInput, isValidBankAccount, normalizeBankAccount, BANK_ACCOUNT_MAX_DIGITS, BANK_ACCOUNT_RULE_MESSAGE } from '@/lib/bank'
import { usePathname } from 'next/navigation'
import { createSupabaseBrowserClient } from '@/lib/supabase-browser'
import { fetchActivePopupEvents } from '@/app/actions/schedule'
import { createWorkerAccount, loginWithPassword, checkAdminLoginCode, checkPopupAccess, updateMyProfile, uploadMyAvatar, changeMyPassword, fetchSwitchablePopups } from '@/app/actions/workers'
import { isPhonePassword, newPasswordProblem, MIN_PASSWORD_LENGTH, TEMP_PASSWORD_FLAG } from '@/lib/passwordPolicy'
import { getKakaoPending, linkKakaoWithPassword, cancelKakaoPending, type KakaoPendingInfo } from '@/app/actions/kakao'
import { isValidResidentRegistrationNumber } from '@/lib/resident-id'
import { SIGNUP_PHONE_TAKEN } from '@/lib/signup'
import { formatPhoneInput, isValidKoreanPhone, normalizePhone } from '@/lib/phone'
import { notifyLoginEvent } from '@/app/actions/discord'
import { withTimeout } from '@/lib/utils'
import { PageSkeleton } from '@/components/Skeleton'
import TierAvatar from '@/components/TierAvatar'
import { resizeAvatar } from '@/lib/resizeAvatar'
import { HEALTH_CERT_ISSUE_URL } from '@/lib/links'
import { Button, FieldRow, Group, PasswordInput, Row, Switch, fieldInputCls } from '@/components/ios'
import type { PopupEvent } from '@/types/database'
import {
  CASHIER_NAME_KEY, POPUP_ID_KEY, POPUP_NAME_KEY, WORKER_ROLE_KEY, APP_ROLE_KEY,
  setPopupIdCookie, clearChoichoiStorage,
} from '@/lib/storage-keys'

type View = 'login' | 'signup' | 'admin-code' | 'set-password' | 'signup-choice' | 'kakao-choice' | 'kakao-link' | 'kakao-popup'
type PopupChoice = { id: number | 'kitchen'; name: string }

/**
 * 서버(루트 레이아웃)가 세션 쿠키·근무지 쿠키로 미리 판정한 초기 상태.
 * 예전엔 항상 checked=false로 시작해 서버 HTML이 늘 "로그인 확인 중…" 화면이었고, 서버가 데이터를 미리 받아
 * 만든 페이지는 JS 로드·하이드레이션·세션 확인이 끝날 때까지 보이지 않았다.
 * - checked=true, authed=true  → 첫 렌더부터 페이지를 그린다
 * - checked=true, authed=false → 첫 렌더부터 로그인 폼
 * - checked=false              → 서버가 판정할 수 없음(세션은 있는데 근무지 쿠키가 없는 구버전 로그인) — 예전 흐름
 * 클라이언트 세션 확인은 그대로 돈다. 실제 권한은 proxy.ts와 서버 액션이 건다.
 */
export interface GateInitial {
  checked: boolean
  authed: boolean
  /** 로그인된 admin 세션이 관리자 코드를 아직 통과하지 않았다(코드 도입 전 세션, 쿠키 삭제 등) */
  adminCodePending?: boolean
  /** 로그인 폼이 첫 렌더부터 쓸 활성 팝업 목록 — 로그인된 사람에게는 보내지 않는다 */
  popups?: PopupEvent[]
}

/** 로그인 화면에서 고를 수 있는 팝업 — 끝난 것은 빼고, 오늘 운영 중 → 시작 예정 순 */
function selectablePopups(all: PopupEvent[], today: string) {
  // 끝난 '대구 신세계 #2'를 골라 #3 첫날 주문이 잘못 쌓인 적이 있다
  return all
    .filter(p => p.end_date >= today)
    .sort((a, b) => Number(b.start_date <= today) - Number(a.start_date <= today) || a.start_date.localeCompare(b.start_date))
}
/** 오늘 운영 중인 팝업이 하나뿐이면 그곳을 미리 고른다 */
function onlyOngoingId(list: PopupEvent[], today: string): number | '' {
  const ongoing = list.filter(p => p.start_date <= today)
  return ongoing.length === 1 ? ongoing[0].id : ''
}

type AuthUser = { id: string; user_metadata?: { name?: string }; app_metadata?: Record<string, unknown> }

function routeSkeleton(pathname: string | null) {
  if (!pathname) return 'staff' as const
  if (pathname.startsWith('/pos') || pathname.startsWith('/attendance') || pathname.startsWith('/inventory')) return 'grid' as const
  if (pathname.startsWith('/stats') || pathname.startsWith('/hr') || pathname.startsWith('/settings')) return 'admin' as const
  return 'staff' as const
}

// 카카오로 떠나기 전 고른 근무지 — 돌아와서 같은 근무지로 로그인을 마친다
const KAKAO_POPUP_KEY = 'choichoi_kakao_popup'
const parsePopupId = (v: string | null): number | 'kitchen' | '' => v === 'kitchen' ? 'kitchen' : v && Number(v) > 0 ? Number(v) : ''

const KAKAO_BLOCKED_HINT = '카카오 로그인이 안 됐나요? iPhone은 iCloud 비공개 릴레이를 끄고 다시 해 보세요.'

const KAKAO_ERRORS: Record<string, string> = {
  disabled: '카카오 로그인이 아직 준비되지 않았어요.',
  state: '카카오 로그인을 확인하지 못했어요. 다시 해 주세요.',
  cancelled: '카카오 로그인을 취소했어요.',
  taken: '이 카카오 계정은 이미 다른 직원 계정에 연결돼 있어요.',
  failed: '카카오 로그인 중 문제가 생겼어요. 다시 해 주세요.',
}

export default function PasswordGate({ children, initial, kakao = false }: { children: React.ReactNode; initial?: GateInitial; kakao?: boolean }) {
  const pathname = usePathname()

  const [checked, setChecked] = useState(initial?.checked ?? false)
  const [isAuthed, setIsAuthed] = useState(initial?.authed ?? false)
  const [view, setView] = useState<View>(initial?.adminCodePending ? 'admin-code' : 'login')
  // 이미 로그인된 세션의 관리자 코드 재확인 — 통과하면 로그인 후처리 없이 화면만 다시 연다
  const resumingAdminCode = useRef(!!initial?.adminCodePending)
  const [popupEvents, setPopupEvents] = useState<PopupEvent[]>(() => selectablePopups(initial?.popups ?? [], kstToday()))
  const [popupsLoaded, setPopupsLoaded] = useState(initial?.popups != null)
  const [selectedPopupId, setSelectedPopupId] = useState<number | 'kitchen' | ''>(() => onlyOngoingId(popupEvents, kstToday()))

  // 로그인 필드
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')

  // 회원가입 필드
  const [signupPw, setSignupPw] = useState('')
  const [signupPwConfirm, setSignupPwConfirm] = useState('')
  const [signupName, setSignupName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupPhone, setSignupPhone] = useState('')
  const [signupBankName, setSignupBankName] = useState('')
  const [signupBankAccount, setSignupBankAccount] = useState('')
  const [signupResidentFront, setSignupResidentFront] = useState('')
  const [signupResidentBack, setSignupResidentBack] = useState('')
  const [signupHealthCert, setSignupHealthCert] = useState<File | null>(null)
  // 프로필 사진(선택) — 고를 때 256px로 줄여 두고, 가입·자동 로그인 뒤 본인 업로드로 올린다
  const [signupAvatar, setSignupAvatar] = useState<Blob | null>(null)
  const [signupAvatarUrl, setSignupAvatarUrl] = useState<string | null>(null)
  const signupAvatarRef = useRef<HTMLInputElement>(null)
  const [signupInviteCode, setSignupInviteCode] = useState('')
  const [signupConsent, setSignupConsent] = useState(false)
  const [showPrivacyDetail, setShowPrivacyDetail] = useState(false)

  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  // 관리자 2차 코드 단계 — 로그인은 통과했지만 아직 화면을 열어주지 않은 상태의 보류 정보
  const [adminCode, setAdminCode] = useState('')
  const [pendingAuth, setPendingAuth] = useState<{ user: AuthUser; email: string } | null>(null)
  // 비밀번호가 아직 초기값(전화번호)인 사람 — 들어가기 전에 새 비밀번호를 만들게 한다
  const [pwChange, setPwChange] = useState<{ user: AuthUser; email: string; current: string; phone: string | null } | null>(null)
  const [newPw, setNewPw] = useState('')
  const [newPwConfirm, setNewPwConfirm] = useState('')
  // 카카오에서 돌아왔는데 연결된 계정이 없을 때 — 기존 계정 연결 또는 카카오로 가입
  const [kakaoInfo, setKakaoInfo] = useState<KakaoPendingInfo | null>(null)
  const [kakaoSignup, setKakaoSignup] = useState(false)
  const [linkId, setLinkId] = useState('')
  const [linkPw, setLinkPw] = useState('')
  // 카카오에서 돌아와 로그인을 마무리하는 동안의 단계 문구 — 있으면 폼 대신 전체 대기 화면을 띄운다
  const [kakaoStep, setKakaoStep] = useState<string | null>(null)
  // 고른 근무지로 못 들어갈 때 바로 들어갈 수 있는 오늘 근무지(배정된 곳) — 버튼으로 보여준다
  const [popupChoices, setPopupChoices] = useState<PopupChoice[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const loginPasswordRef = useRef<HTMLInputElement>(null)
  const signupEmailRef = useRef<HTMLInputElement>(null)
  const signupPhoneRef = useRef<HTMLInputElement>(null)
  const signupBankNameRef = useRef<HTMLInputElement>(null)
  const signupBankAccountRef = useRef<HTMLInputElement>(null)
  const signupResidentFrontRef = useRef<HTMLInputElement>(null)
  const signupResidentBackRef = useRef<HTMLInputElement>(null)
  const signupInviteCodeRef = useRef<HTMLInputElement>(null)

  // 프로필 사진 미리보기 URL — 바뀌거나 빠질 때 이전 것을 해제
  useEffect(() => () => { if (signupAvatarUrl) URL.revokeObjectURL(signupAvatarUrl) }, [signupAvatarUrl])

  const pickSignupAvatar = async (file: File) => {
    try {
      const blob = await resizeAvatar(file)
      setSignupAvatar(blob)
      setSignupAvatarUrl(URL.createObjectURL(blob))
    } catch {
      setError('이 사진은 쓸 수 없어요. 다른 사진을 골라주세요.')
    }
  }
  const clearSignupAvatar = () => { setSignupAvatar(null); setSignupAvatarUrl(null) }

  // PasswordGate는 라우트 전환에도 리마운트되지 않으므로(위 주석 참고) pathname을 deps에 넣어야
  // "/"로 처음 들어왔다가 /pos로 클라이언트 사이드 이동한 경우에도 팝업 목록을 뒤늦게 가져올 수 있다.
  // 한 번 성공하면 다시 부르지 않는다(hasFetchedPopupsRef) — /display, /는 로그인 폼 자체를 안 쓰므로 계속 건너뜀.
  const hasFetchedPopupsRef = useRef(false)
  useEffect(() => {
    if (hasFetchedPopupsRef.current) return
    if (pathname === '/display' || pathname === '/') return
    // 로그인된 사람은 이 목록을 쓰지 않는다 — 화면을 열 때마다 나가던 요청을 없애고, 로그아웃되면 그때 받는다
    if (!checked || isAuthed) return
    hasFetchedPopupsRef.current = true
    const source = initial?.popups ? Promise.resolve({ success: true, data: initial.popups, error: undefined }) : fetchActivePopupEvents()
    source.then((result) => {
      setPopupsLoaded(true)
      if (!result.success) { hasFetchedPopupsRef.current = false; setError('근무지 목록을 불러오지 못했어요. 새로고침해 주세요.'); return }
      if (result.data) {
        const today = kstToday()
        const list = selectablePopups(result.data, today)
        setPopupEvents(list)
        const only = onlyOngoingId(list, today)
        if (only) { setSelectedPopupId(only); return }
        // 여러 곳이 운영 중이면 지난번 고른 근무지를 미리 골라 둔다 — 아직 목록에 있을 때만('0'은 주방)
        let last: string | null = null
        try { last = localStorage.getItem(POPUP_ID_KEY) } catch { /* ignore */ }
        if (last === '0') setSelectedPopupId('kitchen')
        else if (last && list.some(p => String(p.id) === last)) setSelectedPopupId(Number(last))
      }
    }).catch(() => { hasFetchedPopupsRef.current = false; setPopupsLoaded(true); setError('근무지 목록을 불러오지 못했어요. 새로고침해 주세요.') })
    // initial은 첫 렌더에만 쓰는 서버 값
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, checked, isAuthed])

  // 분기 페이지의 "처음이라면? 회원가입" 링크(/pos?view=signup)로 들어왔을 때 바로 회원가입 화면을 띄움
  // useSearchParams 대신 window.location을 직접 읽어 전체 앱의 정적 렌더링에 영향을 주지 않는다.
  // PasswordGate는 레이아웃에 상주해 라우트 전환 시 리마운트되지 않으므로, pathname을 의존성에 넣어
  // "/" → "/pos?view=signup" 같은 클라이언트 사이드 이동 후에도 쿼리를 다시 읽도록 한다.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (new URLSearchParams(window.location.search).get('view') === 'signup') setView(kakao ? 'signup-choice' : 'signup')
  }, [pathname, kakao])


  useEffect(() => {
    const supabase = createSupabaseBrowserClient()

    // 낙관적 렌더: 이전 로그인 흔적(근무지 선택 기록)이 있으면 화면을 먼저 보여주고 세션은 뒤에서 검증
    // — 검증 실패 시 아래 checkAuth가 로그인 화면으로 되돌린다
    try {
      if (localStorage.getItem(POPUP_ID_KEY) && !resumingAdminCode.current) { setIsAuthed(true); setChecked(true) }
    } catch { /* ignore */ }

    const checkAuth = async () => {
      if (resumingAdminCode.current) return
      // getSession()은 저장된 세션을 로컬에서 읽어 네트워크 왕복 없이 판정한다 (만료 시에만 갱신 요청)
      // 실제 권한 검증은 proxy.ts와 서버 액션이 담당하므로 이 게이트는 UX용 판정으로 충분
      const { data: { session } } = await supabase.auth.getSession()
      setIsAuthed(!!session && !!localStorage.getItem(POPUP_ID_KEY))
      setChecked(true)
    }

    checkAuth()

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { clearChoichoiStorage(); setIsAuthed(false) }
    })

    return () => subscription.unsubscribe()
  }, [])


  // 로그인 성공(비밀번호 로그인 또는 회원가입 직후 자동 로그인) 후 공통 후처리.
  // 권한은 서버가 app_metadata.role에 기록한다(setUserRole·createWorkerAccount) — 여기서는 이름만 동기화한다.
  const finishAuth = async (user: AuthUser, popupOverride?: { id: number | 'kitchen'; name: string }, method?: 'kakao' | 'password') => {
    const supabase = createSupabaseBrowserClient()

    // user_profiles에서 이름 조회 — localStorage 기록(캐셔 이름 등)에 필요하므로 이것만 기다린다
    const { data: profile } = await withTimeout(
      Promise.resolve(supabase.from('user_profiles').select('name').eq('id', user.id).maybeSingle()),
      8000,
      '프로필 조회',
    )

    // 역할은 서버 권한 판단과 같은 출처(app_metadata.role, 로그인 응답의 user에 실려 온다)에서 읽는다 — 화면 캐시용.
    // kiosk는 주방 출근부 전용 계정(UserAppRole에 넣지 않은 별도 역할) — 'user'로 뭉개면 출근부로 보내지 못한다
    const appRole = user.app_metadata?.role
    const syncedRole =
      appRole === 'admin' ? 'admin' :
      appRole === 'manager' ? 'manager' :
      appRole === 'kiosk' ? 'kiosk' : 'user'
    // 이름 동기화는 백그라운드로 — 실패해도 로그인을 막지 않는다
    supabase.auth.updateUser({
      data: { name: profile?.name ?? user.user_metadata?.name },
    }).catch(() => { /* 다음 로그인 시 재동기화됨 */ })

    const name = profile?.name ?? user.user_metadata?.name ?? ''
    const popupId = popupOverride?.id ?? selectedPopupId
    const isKitchen = popupId === 'kitchen'
    const popup = isKitchen ? null : (popupOverride ? { name: popupOverride.name } : popupEvents.find((p) => p.id === popupId))
    try {
      if (name) localStorage.setItem(CASHIER_NAME_KEY, name)
      localStorage.setItem(POPUP_ID_KEY, isKitchen ? '0' : String(popupId))
      setPopupIdCookie(isKitchen ? '0' : String(popupId))
      localStorage.setItem(POPUP_NAME_KEY, isKitchen ? '주방' : (popup?.name ?? ''))
      localStorage.setItem(WORKER_ROLE_KEY, isKitchen ? 'kitchen' : '')
      localStorage.setItem(APP_ROLE_KEY, syncedRole)
    } catch { /* ignore */ }

    // 카카오 로그인·연결은 popupOverride로, 카카오 가입은 kakaoSignup으로 들어온다
    notifyLoginEvent(isKitchen ? '주방' : (popup?.name ?? ''), method ?? (popupOverride || kakaoSignup ? 'kakao' : 'password')).catch(() => {})
    setIsAuthed(true)

    if (syncedRole === 'kiosk') {
      if (!window.location.pathname.startsWith('/attendance')) hardNavigate('/attendance')
      return
    }

    // 주방은 POS를 쓰지 않으므로 바로 내 근무 일정으로 보낸다.
    // 이미 /schedule에 있으면 그대로 두어 불필요한 새로고침을 막는다.
    if (isKitchen && !window.location.pathname.startsWith('/schedule')) {
      hardNavigate('/schedule')
    }
  }

  // 비밀번호까지 확인된 뒤 — 전화번호 비밀번호(옛 가입자)나 관리자가 준 임시 비밀번호면 새 비밀번호부터 만들게 하고, 아니면 바로 들어간다
  // popup: 방금 고른 근무지 — 근무지 버튼으로 다시 로그인하면 화면 상태가 아직 옛 값일 수 있어 직접 넘긴다
  const afterVerified = async (user: AuthUser, email: string, password: string | null, popup?: number | 'kitchen') => {
    if (password) {
      const { data: me } = await withTimeout(
        Promise.resolve(createSupabaseBrowserClient().from('user_profiles').select('phone').eq('id', user.id).maybeSingle()),
        8000,
        '프로필 조회',
      )
      const phone = (me as { phone: string | null } | null)?.phone ?? null
      if (isPhonePassword(password, phone) || user.app_metadata?.[TEMP_PASSWORD_FLAG] === true) {
        setPwChange({ user, email, current: password, phone })
        setNewPw(''); setNewPwConfirm(''); setError('')
        setView('set-password')
        return
      }
    }
    const override = popup != null && popup !== selectedPopupId
      ? { id: popup, name: popup === 'kitchen' ? '주방' : (popupEvents.find(p => p.id === popup)?.name ?? '') }
      : undefined
    await finishAuth(user, override, override ? 'password' : undefined)
  }

  const onSetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pwChange) { setView('login'); return }
    const problem = newPasswordProblem(newPw, newPwConfirm, pwChange.phone)
    if (problem) { setError(problem); return }
    setError('')
    setIsSubmitting(true)
    try {
      const r = await withTimeout(changeMyPassword(pwChange.current, newPw), 10000, '비밀번호 변경')
      if (!r.success) { setError(r.error ?? '비밀번호를 바꾸지 못했어요.'); return }
      const done = pwChange
      setPwChange(null); setNewPw(''); setNewPwConfirm(''); setLoginPassword('')
      await finishAuth(done.user)
    } catch (err) {
      setError(err instanceof Error ? err.message : '비밀번호를 바꾸지 못했어요. 다시 해 주세요.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // 새 비밀번호를 안 만들고 나가면 세션도 남기지 않는다
  const onSetPasswordCancel = async () => {
    setPwChange(null); setNewPw(''); setNewPwConfirm(''); setError('')
    setView('login')
    await createSupabaseBrowserClient().auth.signOut()
  }

  // 로그인은 됐는데 고른 근무지가 틀렸을 때 — 이 계정이 오늘 들어갈 수 있는 근무지를 받아 둔다(로그아웃 전에 불러야 한다)
  const loadPopupChoices = async (excludeId?: number | 'kitchen' | null): Promise<PopupChoice[]> => {
    try {
      const r = await withTimeout(fetchSwitchablePopups(), 6000, '근무지 목록')
      const list = r.success && r.data ? r.data.map(p => ({ id: p.id ?? 'kitchen' as const, name: p.name })) : []
      return list.filter(p => p.id !== excludeId)
    } catch {
      return []
    }
  }

  // ── 카카오 ──
  const onKakaoStart = () => {
    if (!selectedPopupId) { setError('근무지를 먼저 골라 주세요.'); return }
    try { sessionStorage.setItem(KAKAO_POPUP_KEY, String(selectedPopupId)) } catch { /* ignore */ }
    void startKakao('login', String(selectedPopupId))
  }

  // 계정 만들기에서 카카오로 — 근무지는 가입 폼에서 고르므로 없어도 떠난다
  const onKakaoSignupStart = () => {
    setError('')
    try {
      if (selectedPopupId) sessionStorage.setItem(KAKAO_POPUP_KEY, String(selectedPopupId))
      else sessionStorage.removeItem(KAKAO_POPUP_KEY)
    } catch { /* ignore */ }
    void startKakao('signup', selectedPopupId ? String(selectedPopupId) : undefined)
  }

  // 서버가 카카오 계정으로 세션을 만든 뒤 — 비밀번호 로그인과 같은 순서(근무지 확인 → 관리자 코드 → 마무리)
  const finishKakaoLogin = async (popupRaw: string | null) => {
    const popupId = parsePopupId(popupRaw)
    const supabase = createSupabaseBrowserClient()
    // 대기 화면을 거둘 때 — 근무지 고르기·관리자 코드처럼 다음 화면이 있으면 그 화면으로
    const stop = (next: View, message = '') => { setKakaoStep(null); setError(message); setView(next) }
    try {
      setKakaoStep('카카오 계정을 확인하고 있어요')
      const { data: { user } } = await supabase.auth.getUser()
      if (!user?.email) { stop('login', KAKAO_ERRORS.failed); return }
      if (!popupId) {
        // 근무지 기록이 없다(카톡 앱에서 새 탭으로 돌아옴 등) — 로그인은 살려 두고 이 자리에서 근무지만 고르게 한다
        setPopupChoices(await loadPopupChoices())
        stop('kakao-popup')
        return
      }
      setIsSubmitting(true)
      setKakaoStep('근무지를 확인하고 있어요')
      const access = await withTimeout(checkPopupAccess(popupId === 'kitchen' ? null : popupId), 8000, '근무지 확인')
      if (!access.success || !access.data?.allowed) {
        // 근무지만 틀렸다 — 카카오를 다시 왕복하지 않게 로그인은 두고 들어갈 수 있는 근무지를 보여준다
        setPopupChoices(await loadPopupChoices(popupId))
        stop('kakao-popup', access.error ?? '근무지를 확인하지 못했어요. 다시 해 주세요.')
        return
      }
      const gate = await withTimeout(checkAdminLoginCode(null), 8000, '관리자 확인')
      if (!gate.success || !gate.data) {
        await supabase.auth.signOut()
        stop('login', gate.error ?? '관리자 확인을 하지 못했어요. 다시 해 주세요.'); return
      }
      if (gate.data.required && !gate.data.verified) {
        setPendingAuth({ user, email: user.email }); setAdminCode(''); stop('admin-code'); return
      }
      setKakaoStep('거의 다 됐어요')
      let name = '주방'
      if (popupId !== 'kitchen') {
        const list = await fetchActivePopupEvents()
        name = (list.success ? list.data?.find(p => p.id === popupId)?.name : undefined) ?? ''
      }
      try { sessionStorage.removeItem(KAKAO_POPUP_KEY) } catch { /* ignore */ }
      setSelectedPopupId(popupId)
      await finishAuth(user, { id: popupId, name })
      setKakaoStep(null)
    } catch (err) {
      stop('login', err instanceof Error ? err.message : KAKAO_ERRORS.failed)
    } finally {
      setIsSubmitting(false)
    }
  }

  // 카카오 근무지 고르기 화면 — 고른 근무지로 마무리를 다시 돈다
  const onKakaoPopupContinue = (choice?: number | 'kitchen') => {
    const pick = choice ?? selectedPopupId
    if (!pick) { setError('근무지를 골라 주세요.'); return }
    setSelectedPopupId(pick)
    try { sessionStorage.setItem(KAKAO_POPUP_KEY, String(pick)) } catch { /* ignore */ }
    setError('')
    void finishKakaoLogin(String(pick))
  }

  const onKakaoPopupCancel = async () => {
    setPopupChoices([]); setError(''); setView('login')
    try { sessionStorage.removeItem(KAKAO_POPUP_KEY) } catch { /* ignore */ }
    await createSupabaseBrowserClient().auth.signOut()
  }

  // Safari 뒤로가기는 페이지를 그대로 되살려(bfcache) 마운트 효과가 다시 돌지 않는다 — pageshow로 잡는다
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted && takeKakaoStarted()) setInfo(KAKAO_BLOCKED_HINT) }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  const openKakaoSignup = (info: KakaoPendingInfo | null) => {
    setKakaoSignup(true)
    if (info?.email) setSignupEmail(info.email)
    setError(''); setInfo('')
    setView('signup')
  }

  // 카카오에서 돌아옴 — ?auth=kakao(연결된 계정, 세션 발급됨) / ?kakao=signup(가입 폼)·link(기존 계정 후보 연결)·choice(신규·기존 고르기) / ?kakao_error=…
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const auth = params.get('auth'), k = params.get('kakao'), kErr = params.get('kakao_error')
    const cameBack = takeKakaoStarted()
    if (!auth && !k && !kErr) {
      // 카카오로 갔다가 결과 없이 돌아옴 — 대개 카카오 화면에서 막힌 경우(iCloud 비공개 릴레이)
      if (cameBack) setInfo(KAKAO_BLOCKED_HINT)
      return
    }
    window.history.replaceState(null, '', window.location.pathname) // 새로고침해도 다시 돌지 않게
    // 서버가 돌려준 근무지가 먼저 — 카톡 앱에서 돌아오면 새 탭이라 sessionStorage가 비어 있다
    let popup: string | null = params.get('popup')
    if (!popup) { try { popup = sessionStorage.getItem(KAKAO_POPUP_KEY) } catch { /* ignore */ } }
    if (popup) { setSelectedPopupId(parsePopupId(popup)); try { sessionStorage.setItem(KAKAO_POPUP_KEY, popup) } catch { /* ignore */ } }
    if (kErr) { setError(KAKAO_ERRORS[kErr] ?? KAKAO_ERRORS.failed); setView(params.get('from') === 'signup' ? 'signup-choice' : 'login'); return }
    if (auth === 'kakao') {
      resumingAdminCode.current = false
      void finishKakaoLogin(popup)
      return
    }
    if (k === 'link' || k === 'choice' || k === 'signup') {
      setKakaoStep('카카오 계정을 확인하고 있어요')
      getKakaoPending().then(r => {
        setKakaoStep(null)
        if (r.success && r.data) {
          setKakaoInfo(r.data); setLinkId(''); setLinkPw(''); setError('')
          if (k === 'signup') openKakaoSignup(r.data)
          else setView(k === 'choice' ? 'kakao-choice' : 'kakao-link')
        } else {
          setError('카카오 확인 시간이 지났어요. 카카오로 다시 시작해 주세요.'); setView('login')
        }
      }).catch(() => {
        setKakaoStep(null); setError(KAKAO_ERRORS.failed); setView('login')
      })
    }
    // finishKakaoLogin은 렌더마다 새로 만들어지는 함수 — 돌아온 직후 한 번만 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onKakaoLink = async (e: React.FormEvent) => {
    e.preventDefault()
    const withId = !kakaoInfo?.suggestedName
    if (withId && !linkId.trim()) { setError('기존 아이디(이메일 또는 이름)를 넣어 주세요.'); return }
    if (!linkPw) { setError('기존 비밀번호를 넣어 주세요.'); return }
    setError('')
    setIsSubmitting(true)
    try {
      const r = await withTimeout(linkKakaoWithPassword(withId ? linkId.trim() : null, linkPw), 12000, '카카오 연결')
      if (!r.success) { setError(r.error ?? '카카오를 연결하지 못했어요.'); return }
      setLinkPw('')
      let popup: string | null = null
      try { popup = sessionStorage.getItem(KAKAO_POPUP_KEY) } catch { /* ignore */ }
      await finishKakaoLogin(popup ?? (selectedPopupId ? String(selectedPopupId) : null))
    } catch (err) {
      setError(err instanceof Error ? err.message : '카카오를 연결하지 못했어요. 다시 해 주세요.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const onKakaoCancel = async () => {
    setKakaoInfo(null); setKakaoSignup(false); setLinkId(''); setLinkPw(''); setError('')
    setView('login')
    await cancelKakaoPending()
  }

  // 카카오 확인은 끝났고 이미 계정이 있는 사람 — 가입 폼·고르기 화면에서 연결 화면으로
  const onKakaoToLink = () => {
    setKakaoSignup(false); setLinkPw(''); setError('')
    setView('kakao-link')
  }

  const onLogin = (e: React.FormEvent) => {
    e.preventDefault()
    void doLogin(selectedPopupId)
  }

  // 근무지가 틀렸다는 안내 아래 버튼 — 입력해 둔 아이디·비밀번호 그대로 그 근무지로 다시 로그인
  const loginTo = (pick: number | 'kitchen') => {
    setSelectedPopupId(pick)
    void doLogin(pick)
  }

  const doLogin = async (pickedPopupId: number | 'kitchen' | '') => {
    const selectedPopupId = pickedPopupId
    if (!selectedPopupId) { setError('근무지를 골라 주세요.'); return }
    setPopupChoices([])
    if (!loginEmail.trim() || !loginPassword) {
      setError('아이디와 비밀번호를 넣어 주세요.')
      return
    }
    setError('')
    setIsSubmitting(true)

    try {
      // 이름 → 이메일 확인과 비밀번호 검사는 서버가 함께 하고 세션 쿠키도 서버가 심는다
      const login = await withTimeout(loginWithPassword(loginEmail.trim(), loginPassword), 10000, '로그인')
      if (!login.success || !login.data) {
        setError(login.error ?? '로그인하지 못했어요. 다시 해 주세요.')
        return
      }
      const loginUser = login.data
      const supabase = createSupabaseBrowserClient()

      // 고른 근무지에 배정된 사람인지 먼저 확인한다 — 인사탭 배정이 곧 접근 권한이다.
      // 주방은 제한이 없어 null로 보낸다.
      //
      // 로그인 직후에는 세션 쿠키가 아직 서버 액션 요청에 실리지 않는 순간이 있을 수
      // 있다. 그때 "로그인이 필요합니다"로 떨어지면 멀쩡한 사람이 못 들어오므로 한 번만 다시 묻는다.
      // 로그인은 영업 중 가장 치명적인 경로라 이 한 번이 보험 역할을 한다.
      const askAccess = () =>
        withTimeout(
          checkPopupAccess(selectedPopupId === 'kitchen' ? null : Number(selectedPopupId)),
          8000,
          '근무지 확인',
        )
      let access = await askAccess()
      if (!access.success && access.error?.includes('로그인이 필요')) {
        await new Promise(r => setTimeout(r, 400))
        access = await askAccess()
      }
      if (!access.success || !access.data?.allowed) {
        // 로그아웃 전에 들어갈 수 있는 근무지를 받아 둔다 — 버튼 한 번으로 그 근무지로 다시 로그인
        const choices = access.error?.includes('로그인이 필요') ? [] : await loadPopupChoices(selectedPopupId)
        await supabase.auth.signOut()
        setPopupChoices(choices)
        setError(access.error ?? '근무지를 확인하지 못했어요. 다시 해 주세요.')
        return
      }

      // 관리자는 비밀번호만으로 들어올 수 없다 — 코드가 필요한 계정인지 서버에 묻는다.
      // 판정이 실패하면(네트워크 등) 열어주지 않고 로그인을 되돌린다.
      const gate = await withTimeout(checkAdminLoginCode(null), 8000, '관리자 확인')
      if (!gate.success || !gate.data) {
        await supabase.auth.signOut()
        setError(gate.error ?? '관리자 확인을 하지 못했어요. 다시 해 주세요.')
        return
      }
      if (gate.data.required && !gate.data.verified) {
        setPendingAuth({ user: loginUser, email: loginUser.email })
        setAdminCode('')
        setError('')
        setView('admin-code')
        return
      }

      await afterVerified(loginUser, loginUser.email, loginPassword, selectedPopupId)
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인하지 못했어요. 다시 해 주세요.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const onAdminCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pendingAuth && !resumingAdminCode.current) { setView('login'); return }
    if (!adminCode.trim()) { setError('관리자 코드를 넣어 주세요.'); return }
    setError('')
    setIsSubmitting(true)
    try {
      const r = await withTimeout(checkAdminLoginCode(adminCode), 8000, '관리자 코드 확인')
      if (!r.success || !r.data?.verified) {
        setError(r.error ?? '관리자 코드가 맞지 않아요.')
        return
      }
      if (!pendingAuth) {
        // 기존 세션 재확인 — 서버가 그린 화면(관리자 메뉴 등)을 코드 쿠키 기준으로 다시 받는다
        window.location.reload()
        return
      }
      const done = pendingAuth
      setPendingAuth(null)
      await afterVerified(done.user, done.email, loginPassword || null)
      setAdminCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '확인하지 못했어요. 다시 해 주세요.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // 코드를 포기하면 세션을 남겨두지 않는다 — 남겨두면 다음 방문 때 코드 없이 들어올 여지가 생긴다
  const onAdminCodeCancel = async () => {
    setPendingAuth(null)
    resumingAdminCode.current = false
    setAdminCode('')
    setError('')
    setView('login')
    await createSupabaseBrowserClient().auth.signOut()
  }

  const onSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    // 긴 폼이라 오류 문구(맨 아래)만으론 어느 칸인지 모른다 — 그 칸으로 스크롤하고 커서를 둔다
    const form = e.currentTarget as HTMLFormElement
    const fail = (msg: string, field?: string) => {
      setError(msg)
      const el = field ? form.elements.namedItem(field) : null
      if (el instanceof HTMLElement) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }) }
    }
    if (!selectedPopupId) return fail('근무지를 골라 주세요.', 'popup')
    if (!signupInviteCode.trim()) return fail('초대 코드를 넣어 주세요.', 'signupInviteCode')
    if (!signupName.trim()) return fail('이름을 넣어 주세요.', 'signupName')
    if (!signupEmail.trim()) return fail('이메일을 넣어 주세요.', 'signupEmail')
    if (!signupPhone.trim()) return fail('전화번호를 넣어 주세요.', 'signupPhone')
    if (!isValidKoreanPhone(signupPhone)) return fail('전화번호를 확인해 주세요. 예: 010-1234-5678', 'signupPhone')
    // 카카오 가입은 비밀번호를 쓰지 않는다
    const pwProblem = kakaoSignup ? null : newPasswordProblem(signupPw, signupPwConfirm, normalizePhone(signupPhone))
    if (pwProblem) return fail(pwProblem, 'signupPassword')
    const residentFront = signupResidentFront.trim()
    const residentBack = signupResidentBack.trim()
    if (!isValidResidentRegistrationNumber(residentFront, residentBack)) {
      return fail(residentFront || residentBack ? '주민등록번호를 확인해 주세요.' : '주민등록번호를 넣어 주세요.', residentFront.length === 6 ? 'signupResidentBack' : 'signupResidentFront')
    }
    // 계좌는 선택 입력이지만, 넣었다면 자리수까지 맞아야 한다 — 급여 송금에 그대로 쓰는 값이다
    if (signupBankAccount.trim() && !isValidBankAccount(signupBankAccount)) return fail(BANK_ACCOUNT_RULE_MESSAGE, 'signupBankAccount')
    if (!signupConsent) return fail('개인정보 수집·이용에 동의해 주세요.')

    setError('')
    setIsSubmitting(true)

    const email = signupEmail.trim()
    // DB에는 항상 하이픈 없는 숫자만 넣는다 — 표시 포맷과 저장 포맷이 섞이면 로그인이 안 된다
    const phone = normalizePhone(signupPhone)
    const password = signupPw

    // 서버 액션: 초대코드 검증 + 계정 생성 + 프로필 INSERT (이메일 발송 없음)
    const result = await createWorkerAccount({
      inviteCode: signupInviteCode,
      email,
      password: kakaoSignup ? undefined : password,
      name: signupName.trim(),
      phone,
      bankName: signupBankName.trim() || undefined,
      bankAccount: normalizeBankAccount(signupBankAccount) || undefined,
      residentIdFront: residentFront,
      residentIdBack: residentBack,
      kakao: kakaoSignup || undefined,
      workplace: selectedPopupId,
    })

    if (!result.success) {
      setError(result.error ?? '가입하지 못했어요. 다시 해 주세요.')
      setIsSubmitting(false)
      return
    }

    const supabase = createSupabaseBrowserClient()
    // 가입 직후 자동 로그인 (방금 만든 계정 이메일 + 비밀번호로 즉시 세션 발급)
    // 카카오 가입은 서버가 세션 쿠키를 이미 만들었다 — 비밀번호 로그인 대신 그 세션을 읽는다
    const { data, error: authError } = kakaoSignup
      ? await supabase.auth.getUser().then(r => ({ data: { user: r.data.user }, error: r.error }))
      : await withTimeout(supabase.auth.signInWithPassword({ email, password }), 8000, '로그인')

    setIsSubmitting(false)

    if (authError || !data.user) {
      // 자동 로그인만 실패한 경우 — 계정은 이미 생성됐으므로 로그인 화면으로 안내
      setInfo(`${kakaoSignup ? '가입 완료! 카카오로 로그인해 주세요.' : '가입 완료! 방금 만든 비밀번호로 로그인해 주세요.'}${signupHealthCert || signupAvatar ? ' 보건증·프로필 사진은 로그인 후 MY에서 올려주세요.' : ''}`)
      setKakaoSignup(false)
      setView('login')
      setSignupName(''); setSignupEmail(''); setSignupPhone('')
      setSignupBankName(''); setSignupBankAccount(''); setSignupResidentFront(''); setSignupResidentBack('')
      setSignupHealthCert(null); clearSignupAvatar(); setSignupInviteCode(''); setSignupConsent(false)
      return
    }

    // 보건증은 로그인 세션이 생긴 뒤에 올린다 — 버킷 정책이 본인(auth.uid()) 폴더 업로드만 허용하고, 프로필 기록도
    // 본인 수정 서버 액션으로만 된다. 가입 직후(비로그인)에 올리던 때는 업로드·URL 기록이 둘 다 조용히 실패했다.
    if (signupHealthCert) {
      const ext = signupHealthCert.name.split('.').pop()
      const path = `${data.user.id}/health_cert.${ext}`
      const { error: uploadError } = await supabase.storage
        .from('health-certs')
        .upload(path, signupHealthCert, { upsert: true })
      const saved = uploadError
        ? { success: false, error: uploadError.message }
        : await updateMyProfile({ healthCertUrl: path })
      if (!saved.success) console.error('[signup] 보건증 저장 실패:', saved.error)
    }
    if (signupAvatar) {
      const fd = new FormData()
      fd.append('file', new File([signupAvatar], signupAvatar.type === 'image/webp' ? 'avatar.webp' : 'avatar.jpg', { type: signupAvatar.type }))
      const saved = await uploadMyAvatar(fd)
      if (!saved.success) console.error('[signup] 프로필 사진 저장 실패:', saved.error)
    }

    await afterVerified(data.user, email, kakaoSignup ? null : password)
    setKakaoSignup(false)
    setSignupName(''); setSignupEmail(''); setSignupPhone('')
    setSignupPw(''); setSignupPwConfirm('')
    setSignupBankName(''); setSignupBankAccount(''); setSignupHealthCert(null); clearSignupAvatar(); setSignupInviteCode(''); setSignupConsent(false)
  }


  const today = kstToday()
  const popupSelectField = (
    <label className='ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white'>
      <span className='w-[88px] shrink-0 text-[16px] text-label'>근무지</span>
      <select
        name='popup'
        className={`min-w-0 flex-1 h-[44px] appearance-none border-0 bg-transparent text-[16px] outline-none cursor-pointer ${!selectedPopupId ? 'text-label-3' : 'text-label'}`}
        value={selectedPopupId}
        onChange={(e) => {
          const v = e.target.value
          setSelectedPopupId(v === 'kitchen' ? 'kitchen' : v ? Number(v) : '')
        }}
      >
        <option value=''>선택하세요</option>
        <option value='kitchen'>주방</option>
        {!popupsLoaded && <option value='loading' disabled>팝업 불러오는 중…</option>}
        {popupEvents.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({Number(p.start_date.slice(5, 7))}/{Number(p.start_date.slice(8))}~{Number(p.end_date.slice(5, 7))}/{Number(p.end_date.slice(8))}){p.start_date <= today ? ' · 오늘 운영' : ''}
          </option>
        ))}
      </select>
      <svg width='12' height='8' viewBox='0 0 12 8' fill='none' aria-hidden className='pointer-events-none shrink-0 text-label-3'>
        <path d='M1.5 1.5 6 6l4.5-4.5' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
      </svg>
    </label>
  )

  // 다음 칸으로 넘기는 엔터 — 키보드의 '다음'으로 폼을 끝까지 채운다
  const nextOnEnter = (name: string) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const el = e.currentTarget.form?.elements.namedItem(name)
    if (el instanceof HTMLElement) el.focus()
  }
  // 아래 이른 return은 함수 정의들 뒤에 둔다 — 카카오에서 돌아온 직후 effect가 이 함수들을 부르므로
  // 첫 렌더에서 return이 먼저 나면 함수가 만들어지지 않은 채(TDZ) 불려 깨진다
  if (pathname === '/display' || pathname === '/') return <>{children}</>
  // 확인 중에는 대부분 이미 로그인한 사람이라, 곧 뜰 그 화면 모양으로 자리를 잡는다
  if (!checked) return <PageSkeleton variant={routeSkeleton(pathname)} />

  // 비밀번호를 틀렸을 때만 다음 할 일을 한 줄 덧붙인다 — 평소엔 안 보인다
  const pwWrong = error === '아이디 또는 비밀번호가 맞지 않아요.' || error === '비밀번호가 맞지 않아요.'
  const errorFooter = error && (
    <span role='alert' className='text-danger'>
      {error}
      {pwWrong && <span className='block text-label-2'>비밀번호를 잊었다면 관리자에게 초기화를 요청해 주세요.</span>}
    </span>
  )
  const switchView = (v: View) => { setError(''); if (v !== 'login') setInfo(''); setKakaoSignup(false); setView(v) }
  const errorText = error && <p role='alert' className='m-0 px-4 text-[14px] text-danger'>{error}</p>
  // 카카오 디자인 가이드 — 노란 바탕(#FEE500), 검은 85% 글자, 말풍선 심볼
  const kakaoButton = (label: string, onClick: () => void) => (
    <button type='button' onClick={onClick} disabled={isSubmitting}
      className='flex h-[50px] w-full items-center justify-center gap-2 rounded-[12px] border-0 bg-[#FEE500] text-[17px] font-semibold text-black/85 cursor-pointer active:opacity-80 disabled:opacity-50'>
      <svg width='18' height='18' viewBox='0 0 24 24' aria-hidden><path fill='currentColor' d='M12 3C6.48 3 2 6.48 2 10.78c0 2.77 1.86 5.2 4.66 6.58l-.95 3.48c-.08.3.26.54.52.37l4.15-2.74c.53.06 1.06.09 1.62.09 5.52 0 10-3.48 10-7.78S17.52 3 12 3z' /></svg>
      {label}
    </button>
  )
  // 들어갈 수 있는 근무지 바로가기 — 근무지를 잘못 골랐을 때 한 번에 옮긴다
  const popupChoiceButtons = (onPick: (id: number | 'kitchen') => void) => popupChoices.length > 0 && (
    <div className='flex flex-col gap-2'>
      <p className='m-0 px-4 text-[13px] text-label-2'>오늘 들어갈 수 있는 근무지</p>
      {popupChoices.map(c => (
        <Button key={String(c.id)} variant='gray' onClick={() => onPick(c.id)} disabled={isSubmitting}>{withRo(c.name)} 들어가기</Button>
      ))}
    </div>
  )

  // 카카오에서 돌아와 마무리하는 동안 — 폼을 그대로 두면 다시 누르기 쉬워 전체 대기 화면으로 바꾼다
  if (!isAuthed && kakaoStep) {
    return (
      <div className='min-h-[100dvh] bg-grouped flex flex-col items-center justify-center gap-5 px-6 text-center' role='status' aria-live='polite'>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src='/brand/hiyori-sando-sm.png' alt='' width={64} height={64} />
        <div className='h-8 w-8 rounded-full border-[3px] border-tint/25 border-t-tint motion-safe:animate-spin' aria-hidden />
        <div>
          <p className='m-0 text-[19px] font-semibold text-label'>카카오로 들어가는 중</p>
          <p className='m-0 mt-1 text-[15px] text-label-2'>{kakaoStep}…</p>
        </div>
      </div>
    )
  }

  if (!isAuthed) {
    return (
      <div className='min-h-[100dvh] bg-grouped select-text'>
        <div className='mx-auto flex min-h-[100dvh] w-full max-w-[420px] flex-col px-4 pt-[max(48px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]'>
          {view === 'login' ? (
            // 로그인 화면은 히요리산도 로고가 제목을 대신한다
            <div className='flex flex-col items-center text-center'>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src='/brand/hiyori-logo.png' alt='' width={180} height={178} />
              <h1 className='sr-only'>히요리산도 직원 로그인</h1>
            </div>
          ) : (
            <div className='flex flex-col items-center text-center'>
              {/* 가입 화면은 바로 아래 프사 고르기가 있어 그림을 빼 둘이 겹치지 않게 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {view !== 'signup' && <img src='/brand/hiyori-sando-sm.png' alt='' width={56} height={56} className='mb-2' />}
              <h1 className='m-0 text-[28px] font-bold leading-tight tracking-[-0.02em] text-label'>
                {view === 'signup' ? (kakaoSignup ? '카카오로 가입하기' : '직원 계정 만들기') : view === 'signup-choice' ? '직원 계정 만들기' : view === 'kakao-choice' ? '처음 오셨나요?' : view === 'admin-code' ? '관리자 확인' : view === 'set-password' ? '새 비밀번호 만들기' : view === 'kakao-popup' ? '근무지 고르기' : '카카오 연결'}
              </h1>
              {view !== 'kakao-link' && (
                <p className='m-0 mt-1 text-[15px] text-label-2'>
                  {view === 'kakao-choice' ? '이 카카오와 연결된 계정이 아직 없어요.' : view === 'signup' || view === 'signup-choice' ? '초대 코드가 있어야 가입할 수 있어요.' : view === 'admin-code' ? '관리자 코드를 넣으면 로그인이 끝나요.' : view === 'kakao-popup' ? '카카오 로그인은 됐어요. 오늘 일할 곳만 고르면 돼요.' : '나만 아는 비밀번호로 바꿔야 들어갈 수 있어요.'}
                </p>
              )}
            </div>
          )}

          {/* 화면 전환은 짧은 페이드 하나 — key로 다시 그려 이전 폼이 남지 않게 */}
          <div key={view} className='mt-8 flex flex-col gap-6 motion-safe:animate-[fadeIn_160ms_ease-out]'>

          {view === 'admin-code' && (
            <form className='flex flex-col gap-6' onSubmit={onAdminCodeSubmit}>
              <Group>
                <FieldRow label='관리자 코드'>
                  <PasswordInput inputMode='numeric' autoFocus autoComplete='one-time-code'
                    className={fieldInputCls} value={adminCode} onChange={(e) => setAdminCode(e.target.value)} placeholder='코드 입력' />
                </FieldRow>
              </Group>
              {errorText}
              <div className='flex flex-col gap-3'>
                <Button type='submit' disabled={isSubmitting}>{isSubmitting ? '확인하는 중…' : '확인'}</Button>
                <Button variant='plain' onClick={onAdminCodeCancel} disabled={isSubmitting} className='self-center'>다른 계정으로 로그인</Button>
              </div>
            </form>
          )}

          {view === 'set-password' && (
            <form className='flex flex-col gap-6' onSubmit={onSetPassword}>
              <Group footer={error ? <span role='alert' className='text-danger'>{error}</span> : `${MIN_PASSWORD_LENGTH}자 이상, 영문과 숫자를 섞어 나만 아는 비밀번호로 만들어 주세요.`}>
                <FieldRow label='새 비밀번호'>
                  <PasswordInput autoFocus className={fieldInputCls} value={newPw} name='newPassword'
                    onChange={(e) => setNewPw(e.target.value)} onKeyDown={nextOnEnter('newPasswordConfirm')}
                    placeholder={`${MIN_PASSWORD_LENGTH}자 이상`} autoComplete='new-password' enterKeyHint='next' />
                </FieldRow>
                <FieldRow label='한 번 더'>
                  <PasswordInput className={fieldInputCls} value={newPwConfirm} name='newPasswordConfirm'
                    onChange={(e) => setNewPwConfirm(e.target.value)} placeholder='같은 비밀번호' autoComplete='new-password' enterKeyHint='go' />
                </FieldRow>
              </Group>
              <div className='flex flex-col gap-3'>
                <Button type='submit' disabled={isSubmitting}>{isSubmitting ? '바꾸는 중…' : '비밀번호 바꾸고 들어가기'}</Button>
                <Button variant='plain' onClick={onSetPasswordCancel} disabled={isSubmitting} className='self-center'>나중에 하기 (로그아웃)</Button>
              </div>
            </form>
          )}

          {view === 'kakao-popup' && (
            <form className='flex flex-col gap-6' onSubmit={(e) => { e.preventDefault(); onKakaoPopupContinue() }}>
              {errorText}
              {popupChoiceButtons(onKakaoPopupContinue)}
              <Group header={popupChoices.length > 0 ? '다른 근무지' : undefined}>
                {popupSelectField}
              </Group>
              <div className='flex flex-col gap-3'>
                <Button type='submit' disabled={isSubmitting || !selectedPopupId}>{isSubmitting ? '확인하는 중…' : '이 근무지로 들어가기'}</Button>
                <Button variant='plain' onClick={onKakaoPopupCancel} disabled={isSubmitting} className='self-center'>다른 계정으로 로그인</Button>
              </div>
            </form>
          )}

          {view === 'signup-choice' && (
            <div className='flex flex-col gap-3'>
              {info && <p role='status' className='m-0 rounded-[12px] bg-tint-soft px-4 py-3 text-[14px] leading-snug text-tint'>{info}</p>}
              {errorText}
              {kakao && kakaoButton('카카오로 가입하기', onKakaoSignupStart)}
              <Button variant='gray' onClick={() => switchView('signup')} disabled={isSubmitting}>이메일로 가입하기</Button>
              <p className='m-0 px-4 text-center text-[13px] text-label-2'>카카오로 가입하면 비밀번호 없이 카카오로 로그인해요.</p>
              <p className='m-0 mt-3 text-center text-[15px] text-label-2'>
                이미 계정이 있나요?{' '}
                <button type='button' onClick={() => switchView('login')} className='border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>로그인</button>
              </p>
            </div>
          )}

          {view === 'kakao-choice' && (
            <div className='flex flex-col gap-3'>
              <Button onClick={() => openKakaoSignup(kakaoInfo)}>처음이에요 · 가입하기</Button>
              <Button variant='gray' onClick={onKakaoToLink}>기존 계정이 있어요 · 연결하기</Button>
              <Button variant='plain' onClick={onKakaoCancel} className='self-center'>취소</Button>
            </div>
          )}

          {view === 'kakao-link' && (
            <form className='flex flex-col gap-6' onSubmit={onKakaoLink}>
              <Group
                header={kakaoInfo?.suggestedName ? `${kakaoInfo.suggestedName} 님 계정이 있어요` : '이미 계정이 있다면'}
                footer={error ? errorFooter : '기존 비밀번호를 한 번 확인하면 다음부터 카카오로 바로 들어와요.'}>
                {!kakaoInfo?.suggestedName && (
                  <FieldRow label='아이디'>
                    <input type='text' className={fieldInputCls} value={linkId} name='linkId' autoFocus
                      onChange={(e) => setLinkId(e.target.value)} onKeyDown={nextOnEnter('linkPw')}
                      placeholder='이메일 또는 이름' autoComplete='username' autoCapitalize='off' enterKeyHint='next' />
                  </FieldRow>
                )}
                <FieldRow label='비밀번호'>
                  <PasswordInput className={fieldInputCls} value={linkPw} name='linkPw' autoFocus={!!kakaoInfo?.suggestedName}
                    onChange={(e) => setLinkPw(e.target.value)} placeholder='기존 비밀번호' autoComplete='current-password' enterKeyHint='go' />
                </FieldRow>
              </Group>
              <div className='flex flex-col gap-3'>
                <Button type='submit' disabled={isSubmitting}>{isSubmitting ? '연결하는 중…' : '카카오 연결하고 들어가기'}</Button>
                {kakaoInfo?.suggestedName && (
                  // 같은 전화번호·이메일로 찾은 계정이 내 것이 아닐 때 — 아이디를 직접 넣게 칸을 연다
                  <Button variant='plain' onClick={() => { setKakaoInfo({ ...kakaoInfo, suggestedName: null }); setLinkPw(''); setError('') }}
                    disabled={isSubmitting} className='self-center'>제 계정이 아니에요</Button>
                )}
                <p className='m-0 text-center text-[15px] text-label-2'>
                  처음이세요?{' '}
                  <button type='button' onClick={() => openKakaoSignup(kakaoInfo)} className='border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>카카오로 가입하기</button>
                </p>
                <Button variant='plain' onClick={onKakaoCancel} disabled={isSubmitting} className='self-center'>취소</Button>
              </div>
            </form>
          )}

          {view === 'login' && (
            <form className='flex flex-col gap-6' onSubmit={onLogin}>
              {info && <p role='status' className='m-0 rounded-[12px] bg-tint-soft px-4 py-3 text-[14px] leading-snug text-tint'>{info}</p>}
              {/* 근무지부터 — 고르기 전엔 로그인 수단을 숨겨 '카카오 눌렀다가 근무지 고르고 다시 누르기'를 없앤다 */}
              <Group footer={!selectedPopupId ? (error ? <span role='alert' className='text-danger'>{error}</span> : '근무지를 고르면 로그인할 수 있어요.') : undefined}>
                {popupSelectField}
              </Group>
              {selectedPopupId && (
              <div className='login-reveal flex flex-col gap-6'>
              <Group footer={error ? errorFooter : undefined}>
                <FieldRow label='아이디'>
                  <input type='text' className={fieldInputCls} value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)} onKeyDown={nextOnEnter('loginPassword')}
                    placeholder='이메일 또는 이름' autoComplete='username' autoCapitalize='off' enterKeyHint='next' />
                </FieldRow>
                <FieldRow label='비밀번호'>
                  <PasswordInput ref={loginPasswordRef} name='loginPassword' className={fieldInputCls} value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)} placeholder='비밀번호' autoComplete='current-password' enterKeyHint='go' />
                </FieldRow>
              </Group>
              {error && popupChoiceButtons(loginTo)}
              <div className='flex flex-col items-center gap-4'>
                <Button type='submit' disabled={isSubmitting} className='w-full'>{isSubmitting ? '로그인하는 중…' : '로그인'}</Button>
                {kakao && kakaoButton('카카오로 로그인', onKakaoStart)}
              </div>
              </div>
              )}
              <div className='flex flex-col items-center'>
                <p className='m-0 text-[15px] text-label-2'>
                  처음이세요?{' '}
                  <button type='button' onClick={() => switchView(kakao ? 'signup-choice' : 'signup')} className='border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>계정 만들기</button>
                </p>
              </div>
            </form>
          )}

          {view === 'signup' && (
            <form className='flex flex-col gap-6' onSubmit={onSignup}>
              <div className='flex flex-col items-center gap-2'>
                <button type='button' onClick={() => signupAvatarRef.current?.click()} aria-label='프로필 사진 고르기'
                  className='relative rounded-full border-0 bg-transparent p-0 cursor-pointer'>
                  <TierAvatar src={signupAvatarUrl} name={signupName.trim() || '나'} tierIdx={0} size={84} />
                  <span aria-hidden className='absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-tint text-white'>
                    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' strokeLinejoin='round'><path d='M4 8h3l2-3h6l2 3h3v11H4z' /><circle cx='12' cy='13' r='3.5' /></svg>
                  </span>
                </button>
                <input ref={signupAvatarRef} type='file' accept='image/*' className='hidden'
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pickSignupAvatar(f) }} />
                {signupAvatarUrl
                  ? <button type='button' onClick={clearSignupAvatar} className='border-0 bg-transparent p-0 text-[13px] text-label-2 cursor-pointer'>사진 빼기</button>
                  : <span className='text-[13px] text-label-2'>프로필 사진 (선택)</span>}
              </div>

              <Group header='근무'>
                {popupSelectField}
                <FieldRow label='초대 코드'>
                  <input ref={signupInviteCodeRef} name='signupInviteCode' type='text' className={fieldInputCls} value={signupInviteCode}
                    onChange={(e) => setSignupInviteCode(e.target.value)} placeholder='관리자에게 받은 코드' autoComplete='off' autoCapitalize='off' />
                </FieldRow>
              </Group>

              <Group header='기본 정보'>
                <FieldRow label='이름'>
                  <input name='signupName' type='text' className={fieldInputCls} value={signupName} onChange={(e) => setSignupName(e.target.value)}
                    onKeyDown={nextOnEnter('signupEmail')} placeholder='홍길동' autoComplete='name' enterKeyHint='next' />
                </FieldRow>
                <FieldRow label='이메일'>
                  <input ref={signupEmailRef} name='signupEmail' type='email' className={fieldInputCls} value={signupEmail} onChange={(e) => setSignupEmail(e.target.value)}
                    readOnly={kakaoSignup && !!kakaoInfo?.emailVerified}
                    onKeyDown={nextOnEnter('signupPhone')} placeholder='name@example.com' autoComplete='email' autoCapitalize='off' enterKeyHint='next' />
                </FieldRow>
                <FieldRow label='전화번호'>
                  <input ref={signupPhoneRef} name='signupPhone' type='tel' className={fieldInputCls} value={signupPhone} onChange={(e) => setSignupPhone(formatPhoneInput(e.target.value))}
                    onKeyDown={nextOnEnter(kakaoSignup ? 'signupResidentFront' : 'signupPassword')} placeholder='010-0000-0000' autoComplete='tel' maxLength={13} enterKeyHint='next' />
                </FieldRow>
              </Group>

              {!kakaoSignup && (
                <Group header='비밀번호' footer={`${MIN_PASSWORD_LENGTH}자 이상, 영문과 숫자를 섞어 주세요.`}>
                  <FieldRow label='비밀번호'>
                    <PasswordInput className={fieldInputCls} value={signupPw} name='signupPassword'
                      onChange={(e) => setSignupPw(e.target.value)} onKeyDown={nextOnEnter('signupPasswordConfirm')}
                      placeholder={`${MIN_PASSWORD_LENGTH}자 이상`} autoComplete='new-password' enterKeyHint='next' />
                  </FieldRow>
                  <FieldRow label='한 번 더'>
                    <PasswordInput className={fieldInputCls} value={signupPwConfirm} name='signupPasswordConfirm'
                      onChange={(e) => setSignupPwConfirm(e.target.value)} onKeyDown={nextOnEnter('signupResidentFront')}
                      placeholder='같은 비밀번호' autoComplete='new-password' enterKeyHint='next' />
                  </FieldRow>
                </Group>
              )}

              <Group header='주민등록번호' footer='고용·산재보험 신고에만 쓰고 암호화해서 보관해요. 관리자만 볼 수 있어요.'>
                <FieldRow label='앞자리'>
                  <input ref={signupResidentFrontRef} name='signupResidentFront' type='text' inputMode='numeric' maxLength={6} className={`${fieldInputCls} tabular-nums`} value={signupResidentFront}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '').slice(0, 6)
                      setSignupResidentFront(v)
                      if (v.length === 6) signupResidentBackRef.current?.focus()
                    }}
                    placeholder='6자리' autoComplete='off' />
                </FieldRow>
                <FieldRow label='뒷자리'>
                  <input ref={signupResidentBackRef} name='signupResidentBack' type='password' inputMode='numeric' maxLength={7} className={`${fieldInputCls} tabular-nums`} value={signupResidentBack}
                    onChange={(e) => setSignupResidentBack(e.target.value.replace(/\D/g, '').slice(0, 7))}
                    onKeyDown={nextOnEnter('signupBankName')} placeholder='7자리' autoComplete='off' />
                </FieldRow>
              </Group>

              <Group header='급여 받을 계좌 (선택)'>
                <FieldRow label='은행'>
                  <input ref={signupBankNameRef} name='signupBankName' type='text' className={fieldInputCls} value={signupBankName} onChange={(e) => setSignupBankName(e.target.value)}
                    onKeyDown={nextOnEnter('signupBankAccount')} placeholder='예: 카카오뱅크' enterKeyHint='next' />
                </FieldRow>
                <FieldRow label='계좌번호'>
                  <input ref={signupBankAccountRef} name='signupBankAccount' type='text' inputMode='numeric' className={fieldInputCls} value={signupBankAccount}
                    onChange={(e) => setSignupBankAccount(formatBankAccountInput(e.target.value))} maxLength={BANK_ACCOUNT_MAX_DIGITS} placeholder='숫자만' />
                </FieldRow>
              </Group>

              <Group header='보건증 (선택)' footer='계좌·보건증은 비워 두고 나중에 MY › 내 정보에서 넣어도 돼요.'>
                <input ref={fileInputRef} type='file' accept='image/*,application/pdf' className='hidden'
                  onChange={(e) => setSignupHealthCert(e.target.files?.[0] ?? null)} />
                <Row onClick={() => fileInputRef.current?.click()} label='보건증' value={signupHealthCert ? <span className='block max-w-[160px] truncate'>{signupHealthCert.name}</span> : '올리기'} chevron />
                <Row href={HEALTH_CERT_ISSUE_URL} label='보건증 발급하러 가기' sub='정부24 · 새 창' tone='tint' />
              </Group>

              <Group
                footer={showPrivacyDetail ? (
                  <span className='block space-y-1'>
                    <span className='block'>수집 항목: 이름, 이메일, 전화번호, 계좌정보, 보건증 사본, 주민등록번호</span>
                    <span className='block'>수집 목적: 근무 일정 관리, 급여 지급, 위생 관리(보건증 확인), 고용보험·산재보험 신고(주민등록번호)</span>
                    <span className='block'>주민등록번호는 4대보험 신고 목적으로만 쓰고 암호화해서 저장해요. 관리자만 열람할 수 있고 열람 기록이 남아요.</span>
                    <span className='block'>보유 기간: 고용 관계 종료 후 1년 · 제3자 제공: 없음</span>
                    <span className='block'>동의하지 않을 수 있지만, 그러면 직원 화면을 쓸 수 없어요.</span>
                  </span>
                ) : (
                  <button type='button' onClick={() => setShowPrivacyDetail(true)} className='border-0 bg-transparent p-0 text-[13px] text-tint cursor-pointer'>수집 항목과 목적 보기</button>
                )}
              >
                <Row label='개인정보 수집·이용 동의 (필수)' value={<Switch checked={signupConsent} onChange={setSignupConsent} label='개인정보 수집·이용 동의' />} />
              </Group>

              {errorText}
              {error === SIGNUP_PHONE_TAKEN && (
                <Button variant='gray' onClick={() => (kakaoSignup ? onKakaoToLink() : switchView('login'))}>
                  {kakaoSignup ? '기존 계정에 카카오 연결하기' : '기존 계정으로 로그인하기'}
                </Button>
              )}
              <div className='flex flex-col items-center gap-4'>
                <Button type='submit' disabled={isSubmitting} className='w-full'>{isSubmitting ? '계정 만드는 중…' : '계정 만들기'}</Button>
                <p className='m-0 text-[15px] text-label-2'>
                  이미 계정이 있나요?{' '}
                  <button type='button' onClick={() => (kakaoSignup ? onKakaoToLink() : switchView('login'))} className='border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>{kakaoSignup ? '기존 계정에 연결' : '로그인'}</button>
                </p>
              </div>
            </form>
          )}

          </div>
          <BusinessFooter className='mt-auto pt-12' />
        </div>
      </div>
    )
  }

  return <>{children}</>
}
