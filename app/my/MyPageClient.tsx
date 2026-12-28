'use client'

import { hardNavigate } from '@/lib/hardNavigate'
import { startKakao } from '@/lib/kakaoClient'
import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { formatBankAccountInput, normalizeBankAccount, isValidBankAccount, BANK_ACCOUNT_MAX_DIGITS, BANK_ACCOUNT_RULE_MESSAGE } from '@/lib/bank'
import { toast } from 'sonner'
import { getWorkerTier, TIER_DOT_COLORS, TIER_TEXT_COLORS, WORKER_TIERS } from '@/lib/tiers'
import { DAY_NAMES } from '@/lib/staffing'
import { createSupabaseBrowserClient } from '@/lib/supabase-browser'
import NavBar from '@/components/NavBar'
import { isStaffView } from '@/lib/staff-view'
import TierAvatar from '@/components/TierAvatar'
import { resizeAvatar } from '@/lib/resizeAvatar'
import { HEALTH_CERT_ISSUE_URL } from '@/lib/links'
import { utcToKstDateStr } from '@/lib/date'
import { newPasswordProblem } from '@/lib/passwordPolicy'
import { unlinkMyKakao } from '@/app/actions/kakao'
import { GroupSkeleton, Skeleton } from '@/components/Skeleton'
import {
  getMyProfile, getMyOrderStats, uploadMyAvatar, removeMyAvatar, updateMyProfile, changeMyPassword, deleteMyAccount, setMyResidentId,
  getUserProfileAsAdmin, getOrderStatsAsAdmin, fetchAllUserProfiles,
} from '@/app/actions/workers'
import { isValidResidentRegistrationNumber } from '@/lib/resident-id'
import { formatPhoneInput, normalizePhone } from '@/lib/phone'
import { withIga } from '@/lib/josa'
import { missingProfileItems, saveMyTodoCount } from '@/lib/myTodo'
import { getMyContracts, getContractsAsAdmin } from '@/app/actions/contracts'
import { getMyRoster, getMyCumulativeWorkedHours, getRosterAsAdmin, getCumulativeWorkedHoursAsAdmin, getWorkerTierRanking, type MyShift, type WorkerTierRankingByRole } from '@/app/actions/roster'
import { formatPrice } from '@/lib/utils'
import { buildMilestones, type MyRecords } from '@/lib/myRecords'
import AnimatedNumber from '@/components/AnimatedNumber'
import { USER_SORT_OPTIONS, isUserSortKey, sortUsers, type UserSortKey } from '@/lib/userSort'
import type { UserProfile, MyOrderStats, PopupOrderStat } from '@/app/actions/workers'
import type { ContractRecord } from '@/app/actions/contracts'
import dynamic from 'next/dynamic'
import { Button, FieldRow, Group, PasswordInput, Row, Segmented, StaffPage, fieldInputCls } from '@/components/ios'

type MyTab = 'home' | 'info' | 'account'

const WorkerSignModal = dynamic(() => import('@/components/WorkerSignModal'), { ssr: false })
// recharts(무거운 차트 라이브러리)를 본 번들에서 분리 — 차트가 보이는 경우에만 로드
const DailyRevenueChart = dynamic(() => import('./_components/DailyRevenueChart'), {
  ssr: false,
  loading: () => <div className='h-[200px] rounded-lg skeleton' />,
})

function pad(n: number) { return String(n).padStart(2, '0') }
function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function hhmm(t: string) { return t.slice(0, 5) }

// 랭킹 개인정보 보호 — 이름 가운데 글자를 * 처리 ("김수현" → "김*현", 2글자는 뒷글자)
function maskMiddleName(name: string): string {
  const chars = Array.from(name)
  if (chars.length <= 1) return name
  if (chars.length === 2) return `${chars[0]}*`
  const mid = Math.floor(chars.length / 2)
  return chars.map((c, i) => (i === mid ? '*' : c)).join('')
}

// 서버 컴포넌트(page.tsx)가 프리페치한 초기 데이터 — null이면 기존 클라이언트 조회로 폴백
export interface InitialMyData {
  profile: UserProfile | null
  stats: MyOrderStats | null
  contracts: ContractRecord[]
  shifts: MyShift[] | null
  cumulativeHours: number | null
  records?: MyRecords | null
}

export default function MyPageClient({ initial }: { initial: InitialMyData | null }) {
  const [profile, setProfile] = useState<UserProfile | null>(initial?.profile ?? null)
  const [authName, setAuthName] = useState<string | null>(null)
  const [authEmail, setAuthEmail] = useState<string | null>(null)
  // 사용자 선택기 노출 여부 — 서버 권한 판단과 같은 출처(app_metadata.role). 실제 조회 권한은 서버 액션이 건다
  const [isAdmin, setIsAdmin] = useState(false)
  const [stats, setStats] = useState<MyOrderStats | null>(initial?.stats ?? null)
  // 0번 탭은 팝업이 2개 이상일 때 자동으로 붙는 "전체" 합산 탭 — 기본 선택
  const [activePopupIdx, setActivePopupIdx] = useState(0)
  const [loading, setLoading] = useState(initial == null)
  const [myShifts, setMyShifts] = useState<MyShift[] | null>(initial?.shifts ?? null)
  const [workedHours, setWorkedHours] = useState<number>(initial?.cumulativeHours ?? 0)
  const [records, setRecords] = useState<MyRecords | null>(initial?.records ?? null)

  // 관리자가 다른 근무자의 MY 페이지를 조회하는 기능 — 스케줄 탭의 직원 선택기와 동일한 패턴.
  // ownUserId(로그인 계정)와 viewingUserId(현재 화면에 보이는 대상)를 분리한다.
  const [ownUserId, setOwnUserId] = useState<string | null>(null)
  const [viewingUserId, setViewingUserId] = useState<string | null>(null)
  const [viewingUserName, setViewingUserName] = useState<string | null>(null)
  const [userPicker, setUserPicker] = useState<UserProfile[] | null>(null)
  const [isSwitchingUser, setIsSwitchingUser] = useState(false)
  const isOwnView = viewingUserId == null || viewingUserId === ownUserId
  // 한 화면에 다 있던 것을 세 탭으로 — 홈(티어·판매 통계) / 내 정보(정보·계약서) / 계정(비밀번호·탈퇴)
  const [myTab, setMyTab] = useState<MyTab>('home')

  const [isEditing, setIsEditing] = useState(false)
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editPhone, setEditPhone] = useState('')
  const [editBankName, setEditBankName] = useState('')
  const [editBankAccount, setEditBankAccount] = useState('')
  const [editHealthCert, setEditHealthCert] = useState<File | null>(null)
  const [isEditPending, startEditTransition] = useTransition()
  const editFileRef = useRef<HTMLInputElement>(null)

  const [residentFront, setResidentFront] = useState('')
  const [residentBack, setResidentBack] = useState('')
  const [isResidentPending, startResidentTransition] = useTransition()

  const [isPwOpen, setIsPwOpen] = useState(false)
  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [newPwConfirm, setNewPwConfirm] = useState('')
  const [isPwPending, startPwTransition] = useTransition()

  const [showDelete, setShowDelete] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [isDeletePending, startDeleteTransition] = useTransition()

  const [contracts, setContracts] = useState<ContractRecord[]>(initial?.contracts ?? [])
  const [signingContract, setSigningContract] = useState<ContractRecord | null>(null)
  const [tierRanking, setTierRanking] = useState<WorkerTierRankingByRole>({ all: [], kitchen: [], cashier: [] })
  const [rankingTab, setRankingTab] = useState<'all' | 'cashier' | 'kitchen'>('all')
  const [showAllRanking, setShowAllRanking] = useState(false)
  const [isAvatarPending, startAvatarTransition] = useTransition()
  const avatarFileRef = useRef<HTMLInputElement>(null)
  const headerTier = getWorkerTier(workedHours)

  // 카카오 연결에서 돌아옴(/my?kakao=linked | kakao_error=…)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const ok = params.get('kakao'), err = params.get('kakao_error')
    if (!ok && !err) return
    window.history.replaceState(null, '', window.location.pathname)
    if (ok === 'linked') {
      toast.success('카카오를 연결했어요. 다음부터 카카오로 로그인할 수 있어요.')
      getMyProfile().then(r => { if (r.success && r.data) setProfile(r.data) })
      setMyTab('account')
    } else {
      toast.error(err === 'taken' ? '이 카카오 계정은 이미 다른 직원 계정에 연결돼 있어요.' : err === 'cancelled' ? '카카오 연결을 취소했어요.' : '카카오를 연결하지 못했어요. 다시 시도해 주세요.')
    }
  }, [])

  const refreshRanking = () => getWorkerTierRanking().then(res => { if (res.success && res.data) setTierRanking(res.data) })

  const handleAvatarPick = (file: File) => {
    if (!file.type.startsWith('image/')) { toast.error('사진 파일을 골라주세요.'); return }
    startAvatarTransition(async () => {
      let blob: Blob
      try { blob = await resizeAvatar(file) } catch { toast.error('이 사진은 쓸 수 없어요. 다른 사진을 골라주세요.'); return }
      const fd = new FormData()
      fd.append('file', new File([blob], blob.type === 'image/webp' ? 'avatar.webp' : 'avatar.jpg', { type: blob.type }))
      const res = await uploadMyAvatar(fd)
      if (!res.success) { toast.error(res.error ?? '사진을 올리지 못했어요.'); return }
      setProfile(p => p ? { ...p, avatar_url: res.data?.avatarUrl ?? null } : p)
      toast.success('프로필 사진을 바꿨어요.')
      refreshRanking()
    })
  }

  const handleAvatarRemove = () => {
    if (!confirm('프로필 사진을 삭제할까요?')) return
    startAvatarTransition(async () => {
      const res = await removeMyAvatar()
      if (!res.success) { toast.error(res.error ?? '사진을 삭제하지 못했어요.'); return }
      setProfile(p => p ? { ...p, avatar_url: null } : p)
      toast.success('프로필 사진을 삭제했어요.')
      refreshRanking()
    })
  }

  // 근무 티어 랭킹 — 조회 대상과 무관한 전체 순위라 프리페치 여부와 별개로 한 번만 불러온다
  useEffect(() => {
    getWorkerTierRanking().then(res => {
      if (res.success && res.data) setTierRanking(res.data)
    })
  }, [])

  useEffect(() => {
    const load = async () => {
      // getSession()은 로컬 쿠키 판독 — getUser()의 인증 서버 왕복을 제거
      const supabase = createSupabaseBrowserClient()
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (user) {
        setAuthName(user.user_metadata?.name ?? null)
        setAuthEmail(user.email ?? null)
        setOwnUserId(user.id)
        setViewingUserId(user.id)
        setIsAdmin(user.app_metadata?.role === 'admin' && !isStaffView())
      }
      if (initial != null) return // 서버 프리페치 성공 시 마운트 조회 생략
      const [profileRes, statsRes, contractsRes, rosterRes, hoursRes] = await Promise.all([
        getMyProfile(),
        getMyOrderStats(),
        getMyContracts(),
        getMyRoster(),
        getMyCumulativeWorkedHours(),
      ])
      if (profileRes.success && profileRes.data) {
        setProfile(profileRes.data)
      }
      if (statsRes.success && statsRes.data) {
        setStats(statsRes.data)
        setActivePopupIdx(0)
      }
      if (contractsRes.success && contractsRes.data) {
        setContracts(contractsRes.data)
      }
      if (rosterRes.success && rosterRes.data) {
        setMyShifts(rosterRes.data.shifts)
      }
      if (hoursRes.success && hoursRes.data) {
        setWorkedHours(hoursRes.data.totalHours)
        setRecords(hoursRes.data.records)
      }
      setLoading(false)
    }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 관리자 확정 시 직원 선택기 목록을 조회 — 일반 근무자는 호출조차 하지 않는다
  useEffect(() => {
    if (!isAdmin) return
    fetchAllUserProfiles().then(res => {
      if (res.success && res.data) setUserPicker(res.data)
    })
  }, [isAdmin])

  const handlePickUser = (userId: string, name: string) => {
    if (userId === viewingUserId) return
    setViewingUserId(userId)
    setViewingUserName(name)
    setIsSwitchingUser(true)
    const own = userId === ownUserId
    const load = own
      ? Promise.all([getMyProfile(), getMyOrderStats(), getMyContracts(), getMyRoster(), getMyCumulativeWorkedHours()])
      : Promise.all([getUserProfileAsAdmin(userId), getOrderStatsAsAdmin(userId), getContractsAsAdmin(userId), getRosterAsAdmin(userId), getCumulativeWorkedHoursAsAdmin(userId)])
    load.then(([profileRes, statsRes, contractsRes, rosterRes, hoursRes]) => {
      setProfile(profileRes.success ? profileRes.data ?? null : null)
      setStats(statsRes.success ? statsRes.data ?? null : null)
      setActivePopupIdx(0)
      setContracts(contractsRes.success && contractsRes.data ? contractsRes.data : [])
      setMyShifts(rosterRes.success && rosterRes.data ? rosterRes.data.shifts : [])
      setWorkedHours(hoursRes.success && hoursRes.data ? hoursRes.data.totalHours : 0)
      setRecords(hoursRes.success && hoursRes.data ? hoursRes.data.records : null)
      setIsSwitchingUser(false)
    })
  }

  const today = todayStr()
  const nextShift = useMemo(
    () => myShifts?.find(s => s.work_date >= today) ?? null,
    [myShifts, today],
  )
  const monthSummary = useMemo(() => {
    if (!myShifts) return null
    const prefix = today.slice(0, 7)
    const inMonth = myShifts.filter(s => s.work_date.startsWith(prefix))
    if (inMonth.length === 0) return { days: 0, hours: 0 }
    const days = new Set(inMonth.map(s => s.work_date)).size
    const hours = Math.round(inMonth.reduce((sum, s) => sum + s.hours, 0) * 10) / 10
    return { days, hours }
  }, [myShifts, today])

  const unsignedContracts = contracts.filter(c => !c.worker_signed_at)

  const missingItems = useMemo(() => (profile ? missingProfileItems(profile) : []), [profile])
  // 내 정보 '편집'에서 채우는 것 — 주민등록번호는 아래 따로 있는 칸에서 넣는다
  const editableMissing = missingItems.filter(i => i !== '주민등록번호')
  const showTodo = isOwnView && !isAdmin && (unsignedContracts.length > 0 || missingItems.length > 0)

  // 서명하거나 정보를 채우면 탭의 빨간 점도 바로 맞춘다
  const todoCount = unsignedContracts.length + missingItems.length
  useEffect(() => {
    if (ownUserId && isOwnView && !isAdmin && profile) saveMyTodoCount(todoCount)
  }, [ownUserId, isOwnView, isAdmin, profile, todoCount])

  // 팝업이 2개 이상이면 일자별로 합산한 "전체" 탭을 맨 앞에 붙인다
  const allPopupStat: PopupOrderStat | null = useMemo(() => {
    if (!stats || stats.byPopup.length < 2) return null
    const dailyMap = new Map<string, { orders: number; revenue: number }>()
    for (const p of stats.byPopup) {
      for (const d of p.daily) {
        const cur = dailyMap.get(d.date) ?? { orders: 0, revenue: 0 }
        cur.orders += d.orders
        cur.revenue += d.revenue
        dailyMap.set(d.date, cur)
      }
    }
    const daily = [...dailyMap.entries()]
      .map(([date, v]) => ({ date, orders: v.orders, revenue: v.revenue }))
      .sort((a, b) => a.date.localeCompare(b.date))
    return { popupId: -1, popupName: '전체', orders: stats.totalOrders, revenue: stats.totalRevenue, daily, byPaymentMethod: {} }
  }, [stats])

  const handleSaveResidentId = () => {
    const front = residentFront.trim()
    const back = residentBack.trim()
    if (!isValidResidentRegistrationNumber(front, back)) {
      toast.error('주민등록번호를 올바르게 입력해주세요.')
      return
    }
    startResidentTransition(async () => {
      const res = await setMyResidentId(front, back)
      if (res.success) {
        toast.success('주민등록번호가 등록됐습니다.')
        setResidentFront(''); setResidentBack('')
        const profileRes = await getMyProfile()
        if (profileRes.success && profileRes.data) setProfile(profileRes.data)
      } else {
        toast.error(res.error ?? '등록 실패')
      }
    })
  }

  const startEdit = () => {
    setEditName(profile?.name ?? authName ?? '')
    setEditEmail(authEmail ?? '')
    setEditPhone(profile?.phone ? formatPhoneInput(profile.phone) : '')
    setEditBankName(profile?.bank_name ?? '')
    setEditBankAccount(normalizeBankAccount(profile?.bank_account))
    setEditHealthCert(null)
    setIsEditing(true)
  }

  const handleSaveProfile = () => {
    // 계좌는 선택 입력이지만, 넣었다면 자리수까지 맞아야 한다 — 급여 송금에 그대로 쓰는 값이다
    if (editBankAccount.trim() && !isValidBankAccount(editBankAccount)) {
      toast.error(BANK_ACCOUNT_RULE_MESSAGE)
      return
    }

    startEditTransition(async () => {
      const supabase = createSupabaseBrowserClient()
      let healthCertUrl: string | undefined
      if (editHealthCert) {
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          const ext = editHealthCert.name.split('.').pop()
          const path = `${user.id}/health_cert.${ext}`
          const { error: uploadError } = await supabase.storage
            .from('health-certs')
            .upload(path, editHealthCert, { upsert: true })
          if (uploadError) {
            toast.error('보건증 업로드 실패: ' + uploadError.message)
            return
          }
          // 비공개 버킷 — 경로만 저장하고 보여줄 땐 서버가 서명 URL을 만든다
          healthCertUrl = path
        }
      }

      const res = await updateMyProfile({
        email: editEmail.trim() || undefined,
        name: editName.trim() || undefined,
        phone: normalizePhone(editPhone) || undefined,
        bankName: editBankName.trim() || undefined,
        bankAccount: normalizeBankAccount(editBankAccount) || undefined,
        healthCertUrl,
      })

      if (res.success) {
        toast.success('프로필이 저장됐습니다.')
        setIsEditing(false)
        if (editEmail.trim() && editEmail.trim() !== authEmail) setAuthEmail(editEmail.trim())
        const profileRes = await getMyProfile()
        if (profileRes.success && profileRes.data) setProfile(profileRes.data)
      } else {
        toast.error(res.error ?? '저장 실패')
      }
    })
  }

  if (loading) {
    return (
      <>
        <NavBar />
        <StaffPage>
          <div role='status' aria-label='내 정보 불러오는 중' className='flex flex-col items-center gap-3 pt-6'>
            <Skeleton className='h-[76px] w-[76px] rounded-full' />
            <Skeleton className='h-6 w-28' />
            <Skeleton className='h-4 w-40' />
          </div>
          <Skeleton className='h-8 rounded-[9px]' />
          <Skeleton className='h-[180px] rounded-[12px]' />
          <GroupSkeleton rows={2} />
          <GroupSkeleton rows={5} />
        </StaffPage>
      </>
    )
  }

  const displayName = profile?.name ?? (isOwnView ? authName : viewingUserName) ?? '—'
  // 본인은 세션 이메일, 관리자가 다른 근무자를 볼 때는 getUserProfileAsAdmin이 채운 이메일
  const displayEmail = isOwnView ? (authEmail ?? '—') : (profile?.email ?? null)
  const popupTabs: PopupOrderStat[] = allPopupStat ? [allPopupStat, ...(stats?.byPopup ?? [])] : (stats?.byPopup ?? [])
  const activePopup: PopupOrderStat | undefined = popupTabs[activePopupIdx]
  const isViewedAdmin = profile?.worker_role === 'admin'
  const tabOptions = ([['home', '홈'], ['info', '내 정보'], ...(isOwnView ? [['account', '계정']] : [])] as [MyTab, string][])
  const activeTab: MyTab = myTab === 'account' && !isOwnView ? 'home' : myTab

  return (
    <>
      <NavBar />
      <StaffPage>

          {/* 직원 선택기 (관리자 전용) — 다른 근무자의 MY 페이지를 조회 */}
          {isAdmin && userPicker && userPicker.length > 0 && (
            <UserPicker users={userPicker} ownUserId={ownUserId} viewingUserId={viewingUserId} disabled={isSwitchingUser} onPick={handlePickUser} />
          )}

          {/* 프로필 머리 — Apple ID 화면처럼 가운데 원·이름. 원 테두리는 근무 등급 색 */}
          <header className='flex flex-col items-center pt-4 text-center'>
            {(() => {
              const avatar = (
                <TierAvatar src={profile?.avatar_url} name={displayName} size={88}
                  tierIdx={!loading && !isViewedAdmin ? headerTier.idx : null} />
              )
              if (!isOwnView) return avatar
              return (<>
                <button type='button' onClick={() => avatarFileRef.current?.click()} disabled={isAvatarPending}
                  aria-label='프로필 사진 바꾸기'
                  className={`relative rounded-full border-0 bg-transparent p-0 cursor-pointer transition-opacity ${isAvatarPending ? 'opacity-50' : ''}`}>
                  {avatar}
                  <span aria-hidden className='absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-tint text-white'>
                    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' strokeLinejoin='round'><path d='M4 8h3l2-3h6l2 3h3v11H4z' /><circle cx='12' cy='13' r='3.5' /></svg>
                  </span>
                </button>
                <input ref={avatarFileRef} type='file' accept='image/*' className='hidden'
                  onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleAvatarPick(f) }} />
              </>)
            })()}
            <h1 className='m-0 mt-3 text-[26px] font-bold leading-tight tracking-[-0.02em] text-label'>{displayName}</h1>
            <p className='m-0 mt-0.5 text-[15px] text-label-2'>
              {displayEmail}
            </p>
            {isViewedAdmin && <p className='m-0 mt-1.5 text-[13px] font-semibold text-label-2'>관리자</p>}
            {!loading && !isViewedAdmin && (
              <p className='m-0 mt-1.5 text-[13px] font-semibold' style={{ color: TIER_TEXT_COLORS[headerTier.idx] }}>{headerTier.current.ko}</p>
            )}
            {isOwnView && profile?.avatar_url && (
              <button type='button' onClick={handleAvatarRemove} disabled={isAvatarPending}
                className='mt-1 border-0 bg-transparent p-0 text-[13px] text-label-2 cursor-pointer'>
                사진 삭제
              </button>
            )}
            {!isOwnView && (
              <button type='button' onClick={() => ownUserId && handlePickUser(ownUserId, authName ?? '나')}
                className='mt-2 border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>
                읽기 전용으로 보는 중 · 내 정보로 돌아가기
              </button>
            )}
          </header>

          {/* 내 할 일 — 서명·계좌·보건증 안내가 탭마다 흩어져 있던 것을 한곳에. 할 일이 있을 때만 */}
          {showTodo && (
            <Group header='내 할 일' footer={missingItems.includes('계좌') ? '계좌가 있어야 급여를 받을 수 있어요.' : undefined}>
              {unsignedContracts.length > 0 && <Row
                onClick={() => setSigningContract(unsignedContracts[0])}
                leading={<span className='h-2.5 w-2.5 shrink-0 rounded-full bg-warn' aria-hidden />}
                label={`서명할 근로계약서 ${unsignedContracts.length}건`}
                value={<span className='text-tint'>서명하기</span>}
                chevron
              />}
              {editableMissing.length > 0 && <Row
                onClick={() => { setMyTab('info'); startEdit() }}
                leading={<span className='h-2.5 w-2.5 shrink-0 rounded-full bg-warn' aria-hidden />}
                label={`${editableMissing.join(', ')} 등록`}
                value={<span className='text-tint'>입력하기</span>}
                chevron
              />}
              {missingItems.includes('주민등록번호') && <Row
                onClick={() => { setMyTab('info'); setIsEditing(false) }}
                leading={<span className='h-2.5 w-2.5 shrink-0 rounded-full bg-warn' aria-hidden />}
                label='주민등록번호 등록'
                value={<span className='text-tint'>입력하기</span>}
                chevron
              />}
            </Group>
          )}

          {/* 가입 때 자동 배치된 뒤 관리자가 아직 시급·스케줄을 넣지 않았다 — 고장 난 줄 알지 않게 */}
          {isOwnView && profile?.awaiting_setup && (
            <Group footer='다 되면 내 근무에서 예상 급여와 일정을 볼 수 있어요. 그동안 보건증과 내 정보를 채워 두면 좋아요.'>
              <Row
                leading={<span className='h-2.5 w-2.5 shrink-0 rounded-full bg-warn' aria-hidden />}
                label='근무 준비 중'
                sub='관리자가 시급·스케줄을 넣는 중이에요.'
              />
            </Group>
          )}

          <Segmented<MyTab> label='MY 화면' options={tabOptions} value={activeTab} onChange={setMyTab} />

          {activeTab === 'home' && (<>
          {/* 근무 요약 — 다음 근무·이번 달·누적·등급을 한 목록에 */}
          {(myShifts !== null || !isViewedAdmin) && (() => {
            const tier = !isViewedAdmin ? getWorkerTier(workedHours) : null
            const nextLabel = nextShift ? (() => {
              const d = new Date(nextShift.work_date + 'T00:00:00')
              return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAY_NAMES[d.getDay()]}) ${hhmm(nextShift.start_time)}–${hhmm(nextShift.end_time)}`
            })() : null
            const toNext = tier?.next ? Math.round((tier.next.threshold - workedHours) * 10) / 10 : null
            const progress = tier?.next
              ? Math.min(100, ((workedHours - tier.current.threshold) / (tier.next.threshold - tier.current.threshold)) * 100)
              : 100
            return (<>
              {tier && <TierCard tier={tier} hours={workedHours} progress={progress} toNext={toNext} />}
              {(myShifts !== null || (monthSummary && monthSummary.days > 0)) && <Group header='근무'>
                {myShifts !== null && (
                  <Row
                    icon='calendar'
                    label='다음 근무'
                    sub={nextLabel ?? '예정된 근무가 없어요'}
                    href={isOwnView ? '/schedule' : undefined}
                  />
                )}
                {monthSummary && monthSummary.days > 0 && (
                  <Row icon='clock' label='이번 달' value={`${monthSummary.days}일 · ${monthSummary.hours}시간`} />
                )}
              </Group>}
              {records && records.totalDays > 0 && <MyRecordsGroup records={records} totalOrders={stats?.totalOrders ?? 0} />}
            </>)
          })()}

          {/* 근무 시간 순위 — 주방/캐셔 부문 분리, 이름 가운데 글자 가림 */}
          {tierRanking.all.length > 0 && (() => {
            const activeRanking = tierRanking[rankingTab]
            const shown = showAllRanking ? activeRanking : activeRanking.slice(0, 5)
            return (
              <Group
                header='근무 시간 순위'
                headerRight={
                  <div className='w-[180px]'>
                    <Segmented<'all' | 'cashier' | 'kitchen'> size='sm' label='순위 부문' value={rankingTab}
                      options={[['all', '전체'], ['cashier', '캐셔'], ['kitchen', '주방']] as const}
                      onChange={v => { setRankingTab(v); setShowAllRanking(false) }} />
                  </div>
                }
              >
                {activeRanking.length === 0 ? (
                  <Row label={<span className='text-label-2'>아직 근무 기록이 없어요</span>} />
                ) : shown.map((row, i) => {
                  const isMe = row.name === displayName
                  const rowTier = getWorkerTier(row.hours)
                  return (
                    <Row
                      key={`${row.name}-${i}`}
                      leading={<span className='flex shrink-0 items-center gap-2.5'>
                        <span className={`w-5 text-center text-[15px] tabular-nums ${i < 3 ? 'font-semibold text-tint' : 'text-label-3'}`}>{i + 1}</span>
                        <TierAvatar src={row.avatarUrl} name={row.name} tierIdx={rowTier.idx} size={36} />
                      </span>}
                      label={<span className='flex min-w-0 flex-col'>
                        <span className='flex items-center gap-1.5 truncate'>{maskMiddleName(row.name)}{isMe && <span className='text-[13px] font-semibold text-tint'>나</span>}</span>
                        <span className='text-[12px] font-semibold leading-tight' style={{ color: TIER_TEXT_COLORS[rowTier.idx] }}>{rowTier.current.ko}</span>
                      </span>}
                      value={`${row.hours}시간`}
                    />
                  )
                })}
                {activeRanking.length > 5 && (
                  <Row onClick={() => setShowAllRanking(v => !v)} label={<span className='text-tint'>{showAllRanking ? '접기' : `전체 ${activeRanking.length}명 보기`}</span>} />
                )}
              </Group>
            )
          })()}

          {/* 판매 통계 */}
          {stats && stats.totalOrders > 0 && (
            <section className='flex flex-col gap-2'>
              <div className='flex items-end justify-between gap-2 px-4'>
                <h2 className='m-0 text-[13px] font-normal text-label-2'>내가 받은 주문</h2>
                <span className='text-[13px] text-label-2 tabular-nums'>{stats.totalOrders.toLocaleString('ko-KR')}건 · {formatPrice(stats.totalRevenue)}원</span>
              </div>
              {popupTabs.length > 1 && (
                <div className='-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'>
                  <div className='flex w-max gap-2'>
                    {popupTabs.map((p, i) => (
                      <button key={p.popupId} type='button' onClick={() => setActivePopupIdx(i)} aria-pressed={activePopupIdx === i}
                        className={`h-8 rounded-full border-0 px-3.5 text-[14px] cursor-pointer whitespace-nowrap ${activePopupIdx === i ? 'bg-label text-white font-semibold' : 'bg-white text-label'}`}>
                        {p.popupName}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {activePopup && <PopupStats popup={activePopup} />}
            </section>
          )}
          </>)}

          {activeTab === 'info' && (<>
          {/* 내 정보 */}
          {isOwnView && isEditing ? (
            <Group header='내 정보 수정' footer='보건증은 사진이나 PDF로 올릴 수 있어요.'>
              <FieldRow label='이름'><input type='text' value={editName} onChange={(e) => setEditName(e.target.value)} placeholder='이름' className={fieldInputCls} autoComplete='name' /></FieldRow>
              <FieldRow label='이메일'><input type='email' value={editEmail} onChange={(e) => setEditEmail(e.target.value)} placeholder='이메일' className={fieldInputCls} autoComplete='email' /></FieldRow>
              <FieldRow label='전화번호'><input type='tel' value={editPhone} onChange={(e) => setEditPhone(formatPhoneInput(e.target.value))} placeholder='010-0000-0000' className={fieldInputCls} maxLength={13} autoComplete='tel' /></FieldRow>
              <FieldRow label='은행'><input type='text' value={editBankName} onChange={(e) => setEditBankName(e.target.value)} autoComplete='off' placeholder='예: 카카오뱅크' className={fieldInputCls} /></FieldRow>
              <FieldRow label='계좌번호'>
                <input type='text' inputMode='numeric' value={editBankAccount}
                  onChange={(e) => setEditBankAccount(formatBankAccountInput(e.target.value))}
                  maxLength={BANK_ACCOUNT_MAX_DIGITS} placeholder='숫자만' className={fieldInputCls} />
              </FieldRow>
              <input ref={editFileRef} type='file' accept='image/*,application/pdf' className='hidden'
                onChange={(e) => setEditHealthCert(e.target.files?.[0] ?? null)} />
              <Row onClick={() => editFileRef.current?.click()} label='보건증' value={editHealthCert ? editHealthCert.name : '교체'} chevron />
              <Row href={HEALTH_CERT_ISSUE_URL} label='보건증 발급하러 가기' sub='정부24 · 새 창' tone='tint' />
            </Group>
          ) : (
            <Group
              header='내 정보'
              headerRight={isOwnView && profile && <button type='button' onClick={startEdit} className='border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer'>편집</button>}
              footer={missingItems.length > 0
                ? <span className='text-warn'>{withIga(missingItems.join(', '))} 아직 없어요.{missingItems.includes('계좌') ? ' 급여를 받으려면 계좌를 등록해 주세요.' : ''}</span>
                : undefined}
            >
              <Row label='이름' value={displayName} />
              {displayEmail && <Row label='이메일' value={<span className='break-all'>{displayEmail}</span>} />}
              {!profile ? (
                <Row label={<span className='text-label-2'>직원 프로필이 아직 연결되지 않았어요{isOwnView && isAdmin ? ' (관리자 계정)' : ''}</span>} />
              ) : (
                <>
                  {profile.kakao_linked && (
                    <Row label='카카오' value={
                      <span className='inline-flex items-center gap-1.5'>
                        <span className='rounded-full bg-[#FEE500] px-2 py-0.5 text-[12px] font-semibold text-black/85'>연결됨</span>
                        {profile.kakao_linked_at && <span className='text-[13px] text-label-3'>{utcToKstDateStr(profile.kakao_linked_at)}</span>}
                      </span>
                    } />
                  )}
                  <Row label='전화번호' value={profile.phone ? formatPhoneInput(profile.phone) : '없음'} />
                  <Row label='계좌' value={profile.bank_name && profile.bank_account ? `${profile.bank_name} ${profile.bank_account}` : profile.bank_account ?? '없음'} />
                  <Row label='보건증' value={profile.health_cert_url
                    ? <a href={profile.health_cert_url} target='_blank' rel='noopener noreferrer' className='text-tint no-underline'>보기</a>
                    : '없음'} />
                  {isOwnView && !profile.health_cert_url && (
                    <Row href={HEALTH_CERT_ISSUE_URL} label='보건증 발급하러 가기' sub='정부24 · 새 창' tone='tint' />
                  )}
                  {(profile.resident_reg_no_masked || !isOwnView) && (
                    <Row label='주민등록번호' value={profile.resident_reg_no_masked ?? '없음'} />
                  )}
                </>
              )}
            </Group>
          )}
          {isOwnView && isEditing && (
            <div className='flex gap-3'>
              <Button variant='gray' onClick={() => setIsEditing(false)} disabled={isEditPending} className='flex-1'>취소</Button>
              <Button onClick={handleSaveProfile} disabled={isEditPending} className='flex-1'>{isEditPending ? '저장 중…' : '저장'}</Button>
            </div>
          )}

          {profile && !profile.resident_reg_no_masked && isOwnView && !isEditing && (
            <div className='flex flex-col gap-3'>
              <Group header='주민등록번호' footer='고용·산재보험 신고에만 쓰고, 암호화해서 보관해요.'>
                <FieldRow label='앞자리'>
                  <input type='text' inputMode='numeric' maxLength={6} value={residentFront}
                    onChange={(e) => setResidentFront(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder='6자리' className={`${fieldInputCls} tabular-nums`} />
                </FieldRow>
                <FieldRow label='뒷자리'>
                  <input type='password' inputMode='numeric' maxLength={7} value={residentBack}
                    onChange={(e) => setResidentBack(e.target.value.replace(/\D/g, '').slice(0, 7))}
                    placeholder='7자리' className={`${fieldInputCls} tabular-nums`} />
                </FieldRow>
              </Group>
              <Button onClick={handleSaveResidentId} disabled={isResidentPending || residentFront.length !== 6 || residentBack.length !== 7}>
                {isResidentPending ? '등록 중…' : '주민등록번호 등록'}
              </Button>
            </div>
          )}

          {/* 내 근로계약서 */}
          <Group header={`근로계약서${contracts.length > 0 ? ` ${contracts.length}건` : ''}`}>
            {contracts.length === 0 ? (
              <Row label={<span className='text-label-2'>아직 받은 계약서가 없어요</span>} />
            ) : contracts.map((c) => {
              const signable = isOwnView && !c.worker_signed_at
              return (
                <Row
                  key={c.id}
                  icon='doc'
                  onClick={signable ? () => setSigningContract(c) : undefined}
                  label={`${c.start_date.replaceAll('-', '.')}${c.end_date ? ` – ${c.end_date.slice(5).replace('-', '.')}` : ' –'}`}
                  sub={`시급 ${c.hourly_rate.toLocaleString('ko-KR')}원${c.workplace ? ` · ${c.workplace}` : ''}`}
                  value={
                    <span className='flex items-center gap-3'>
                      {c.pdf_signed_url && (
                        <a href={c.pdf_signed_url} target='_blank' rel='noopener noreferrer' onClick={e => e.stopPropagation()} className='text-[15px] text-tint no-underline'>PDF</a>
                      )}
                      {c.worker_signed_at
                        ? <span className='text-[15px] text-label-2'>서명 완료</span>
                        : <span className='text-[15px] font-semibold text-warn'>{signable ? '서명하기' : '서명 대기'}</span>}
                    </span>
                  }
                  chevron={signable}
                />
              )
            })}
          </Group>
          </>)}

          {activeTab === 'account' && isOwnView && (<>
          {profile?.kakao_available && (
            <Group header='로그인 방법' footer={profile.kakao_linked
              ? (profile.kakao_only ? '카카오로 가입한 계정이에요. 카카오로만 로그인해요.' : '카카오 또는 이메일·비밀번호로 로그인할 수 있어요.')
              : '연결하면 다음부터 카카오로 바로 로그인해요.'}>
              <Row label='카카오' value={profile.kakao_linked ? '연결됨' : '연결 안 됨'} />
              {!profile.kakao_linked && (
                <Row label='카카오 연결하기' tone='tint' onClick={() => void startKakao('link')} chevron />
              )}
              {profile.kakao_linked && !profile.kakao_only && (
                <Row label='카카오 연결 끊기' tone='danger' onClick={() => {
                  if (!confirm('카카오 연결을 끊을까요? 이메일·비밀번호로는 계속 로그인할 수 있어요.')) return
                  unlinkMyKakao().then(r => {
                    if (!r.success) { toast.error(r.error ?? '연결을 끊지 못했어요.'); return }
                    setProfile(p => p ? { ...p, kakao_linked: false, kakao_linked_at: null } : p)
                    toast.success('카카오 연결을 끊었어요.')
                  })
                }} />
              )}
            </Group>
          )}
          {!profile?.kakao_only && <Group>
            <Row icon='lock' label='비밀번호 변경' onClick={() => setIsPwOpen(v => !v)} chevron={!isPwOpen} value={isPwOpen ? <span className='text-tint'>닫기</span> : undefined} />
            {isPwOpen && (
              <>
                <FieldRow label='현재'><PasswordInput value={currentPw} onChange={e => setCurrentPw(e.target.value)} placeholder='현재 비밀번호' className={fieldInputCls} autoComplete='current-password' /></FieldRow>
                <FieldRow label='새 비밀번호'><PasswordInput value={newPw} onChange={e => setNewPw(e.target.value)} placeholder='8자 이상' className={fieldInputCls} autoComplete='new-password' /></FieldRow>
                <FieldRow label='확인'><PasswordInput value={newPwConfirm} onChange={e => setNewPwConfirm(e.target.value)} placeholder='한 번 더 입력' className={fieldInputCls} autoComplete='new-password' /></FieldRow>
              </>
            )}
          </Group>}
          {isPwOpen && !profile?.kakao_only && (
            <Button disabled={isPwPending || !currentPw || !newPw}
              onClick={() => startPwTransition(async () => {
                const problem = newPasswordProblem(newPw, newPwConfirm, profile?.phone)
                if (problem) { toast.error(problem); return }
                const res = await changeMyPassword(currentPw, newPw)
                if (res.success) { toast.success('비밀번호를 바꿨어요.'); setIsPwOpen(false); setCurrentPw(''); setNewPw(''); setNewPwConfirm('') }
                else toast.error(res.error ?? '비밀번호를 바꾸지 못했어요.')
              })}>
              {isPwPending ? '바꾸는 중…' : '비밀번호 바꾸기'}
            </Button>
          )}

          <Group footer={showDelete ? '탈퇴하면 프로필 정보가 모두 지워지고 되돌릴 수 없어요.' : undefined}>
            <Row icon='leave' label='계정 탈퇴' tone='danger' onClick={() => { setShowDelete(v => !v); setDeleteConfirm('') }} />
            {showDelete && (
              <FieldRow label='확인 문구'>
                <input type='text' value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} placeholder='탈퇴합니다' className={fieldInputCls} />
              </FieldRow>
            )}
          </Group>
          {showDelete && (
            <Button tone='danger' disabled={deleteConfirm !== '탈퇴합니다' || isDeletePending}
              onClick={() => startDeleteTransition(async () => {
                const res = await deleteMyAccount()
                if (res.success) { toast.success('탈퇴했어요.'); hardNavigate('/') }
                else toast.error(res.error ?? '탈퇴하지 못했어요.')
              })}>
              {isDeletePending ? '처리 중…' : '탈퇴하기'}
            </Button>
          )}
          </>)}

          {/* 근로계약서 서명 모달 (본인 조회 시에만 상태 세팅됨) */}
          {signingContract && (
            <WorkerSignModal
              contract={signingContract}
              workerName={profile?.name ?? authName ?? ''}
              workerPhone={profile?.phone ?? undefined}
              onClose={() => setSigningContract(null)}
              onSuccess={(updated) => {
                setContracts(prev => prev.map(c => c.id === updated.id ? updated : c))
                setSigningContract(null)
              }}
            />
          )}

      </StaffPage>
    </>
  )
}

function PopupStats({ popup }: { popup: PopupOrderStat }) {
  const [metric, setMetric] = useState<'revenue' | 'orders'>('revenue')
  const [allDays, setAllDays] = useState(false)
  const avgRevenue = popup.daily.length > 0 ? Math.round(popup.revenue / popup.daily.length) : 0
  const days = [...popup.daily].reverse()
  const shown = allDays ? days : days.slice(0, 5)

  return (
    <div className='flex flex-col gap-2 lg:grid lg:grid-cols-[1fr_320px] lg:gap-6 lg:items-start'>
      <div className='bg-white rounded-[12px] overflow-hidden'>
        {/* 세 숫자를 한 줄에 — 칸 상자 대신 얇은 세로선으로 나눈다 */}
        <div className='grid grid-cols-3 divide-x-[0.5px] divide-separator py-3'>
          {([['주문', `${popup.orders.toLocaleString('ko-KR')}건`], ['매출', formatPrice(popup.revenue)], ['일평균', formatPrice(avgRevenue)]] as const).map(([k, v]) => (
            <div key={k} className='min-w-0 px-3 text-center'>
              <p className='m-0 text-[13px] text-label-2'>{k}</p>
              <p className='m-0 mt-0.5 truncate text-[19px] font-semibold tracking-[-0.01em] text-label tabular-nums'>{v}</p>
            </div>
          ))}
        </div>
        {popup.daily.length > 1 && (
          <div className='border-t-[0.5px] border-separator px-3 pt-3 pb-2'>
            <div className='mb-2 ml-auto w-[120px]'>
              <Segmented<'revenue' | 'orders'> size='sm' label='차트 기준' value={metric} options={[['revenue', '매출'], ['orders', '주문']] as const} onChange={setMetric} />
            </div>
            <DailyRevenueChart daily={popup.daily} formatPrice={formatPrice} metric={metric} height={200} />
          </div>
        )}
      </div>
      <Group header='날짜별'>
        {shown.map(row => (
          <Row key={row.date} label={`${Number(row.date.slice(5, 7))}월 ${Number(row.date.slice(8))}일`} sub={`${row.orders}건`} value={formatPrice(row.revenue)} />
        ))}
        {days.length > 5 && (
          <Row onClick={() => setAllDays(v => !v)} label={<span className='text-tint'>{allDays ? '접기' : `전체 ${days.length}일 보기`}</span>} />
        )}
      </Group>
    </div>
  )
}

// ── 직원 선택기 (관리자 전용) — /my/schedule의 StaffPicker와 동일한 패턴 ──────────

// 정렬은 관리자 개인 취향이라 이 브라우저에 기억해 둔다 (설정 › 유저관리와 키를 나눠 서로 덮어쓰지 않게)
const USER_PICKER_SORT_STORAGE = 'my_user_picker_sort'

function UserPicker({ users, ownUserId, viewingUserId, disabled, onPick }: {
  users: UserProfile[]
  ownUserId: string | null
  viewingUserId: string | null
  disabled: boolean
  onPick: (id: string, name: string) => void
}) {
  const [sortKey, setSortKey] = useState<UserSortKey>('name')
  useEffect(() => {
    try {
      const saved = localStorage.getItem(USER_PICKER_SORT_STORAGE)
      if (isUserSortKey(saved)) setSortKey(saved)
    } catch { /* ignore */ }
  }, [])
  const changeSort = (key: UserSortKey) => {
    setSortKey(key)
    try { localStorage.setItem(USER_PICKER_SORT_STORAGE, key) } catch { /* ignore */ }
  }

  const ownName = ownUserId != null ? users.find(u => u.id === ownUserId)?.name ?? null : null
  const others = useMemo(() => sortUsers(users.filter(u => u.id !== ownUserId), sortKey), [users, ownUserId, sortKey])

  return (
    <Group
      header='직원 선택 (관리자)'
      headerRight={
        <div className='w-[170px]'>
          <Segmented<UserSortKey> size='sm' label='정렬' value={sortKey} options={USER_SORT_OPTIONS.map(o => [o.value, o.label] as const)} onChange={changeSort} />
        </div>
      }
    >
      <label className='ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white'>
        <span className='sr-only'>조회할 직원</span>
        <select
          id='my-user-picker'
          value={viewingUserId ?? ''}
          disabled={disabled}
          onChange={e => {
            const id = e.target.value
            const picked = users.find(u => u.id === id)
            onPick(id, picked?.name ?? (id === ownUserId ? (ownName ?? '나') : ''))
          }}
          className='w-full h-[44px] border-0 bg-transparent text-[16px] text-label outline-none cursor-pointer disabled:opacity-50'
        >
          {ownUserId != null && <option value={ownUserId}>내 정보{ownName ? ` (${ownName})` : ''}</option>}
          {others.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
    </Group>
  )
}

// ── 근무 등급 — 색 체계의 유일한 예외. 브론즈·실버·골드처럼 이름 자체가 색이라 등급마다 제 색을 쓴다(lib/tiers.ts) ──
type WorkerTier = ReturnType<typeof getWorkerTier>

/** 메달 — 등급 색 그라데이션 원. 아직 못 간 등급은 회색 */
function TierMedal({ idx, size, muted }: { idx: number; size: number; muted?: boolean }) {
  return (
    <span aria-hidden className='block shrink-0 rounded-full'
      style={{
        width: size, height: size,
        background: muted ? 'var(--color-fill)' : WORKER_TIERS[idx].bg,
        boxShadow: muted ? undefined : 'inset 0 1px 1px rgba(255,255,255,0.45), inset 0 -1px 2px rgba(0,0,0,0.12)',
      }} />
  )
}

function TierCard({ tier, hours, progress, toNext }: { tier: WorkerTier; hours: number; progress: number; toNext: number | null }) {
  const color = TIER_DOT_COLORS[tier.idx]
  const nextColor = tier.next ? TIER_DOT_COLORS[tier.idx + 1] : color
  return (
    <Group header='근무 등급' footer={tier.next ? `${tier.next.ko}까지 ${toNext}시간 남았어요.` : '가장 높은 등급이에요.'}>
      <div className='flex items-center gap-4 px-4 py-4'>
        <TierMedal idx={tier.idx} size={56} />
        <div className='min-w-0 flex-1'>
          <p className='m-0 text-[24px] font-bold leading-tight tracking-[-0.02em]' style={{ color: TIER_TEXT_COLORS[tier.idx] }}>{tier.current.ko}</p>
          <p className='m-0 mt-0.5 text-[15px] text-label-2 tabular-nums'>누적 {hours}시간</p>
        </div>
      </div>
      <div className='px-4 pb-4'>
        <div className='h-2 overflow-hidden rounded-full bg-fill'>
          <div className='h-full rounded-full' style={{ width: `${progress}%`, background: tier.current.bar ?? `linear-gradient(90deg, ${color}, ${nextColor})` }} />
        </div>
        {/* 전체 등급 단계 — 지나온 등급은 제 색, 남은 등급은 회색 */}
        <ol className='m-0 mt-3 flex list-none justify-between p-0' aria-label='등급 단계'>
          {WORKER_TIERS.map((t, i) => (
            <li key={t.name} className='flex flex-col items-center gap-1' aria-current={i === tier.idx ? 'step' : undefined}>
              <span className='flex h-[22px] items-center'><TierMedal idx={i} size={i === tier.idx ? 22 : 16} muted={i > tier.idx} /></span>
              <span className={`text-[11px] ${i === tier.idx ? 'font-semibold' : 'text-label-3'}`} style={i === tier.idx ? { color: TIER_TEXT_COLORS[i] } : undefined}>{t.ko}</span>
            </li>
          ))}
        </ol>
      </div>
    </Group>
  )
}

/** 내 기록 — 함께한 날·팝업·연속 근무와 작은 마일스톤. 등급(누적 시간)은 TierCard가 맡는다 */
function MyRecordsGroup({ records, totalOrders }: { records: MyRecords; totalOrders: number }) {
  const milestones = buildMilestones(records, totalOrders)
  const done = milestones.filter(m => m.achieved).length
  const diff = Math.round((records.thisMonthHours - records.lastMonthHours) * 10) / 10
  const [, fm, fd] = (records.firstDate ?? '').split('-').map(Number)
  return (
    <Group header='내 기록' footer={records.firstDate ? `${records.firstDate.slice(0, 4)}년 ${fm}월 ${fd}일에 처음 함께했어요.` : undefined}>
      <div className='grid grid-cols-3 gap-2 px-4 py-3.5'>
        {([
          ['함께한 지', records.daysSinceFirst ?? 0, '일째'],
          ['총 근무', records.totalDays, '일'],
          ['최장 연속', records.longestStreak, '일'],
        ] as const).map(([label, value, unit]) => (
          <div key={label} className='flex min-w-0 flex-col items-center gap-0.5'>
            <span className='text-[12px] text-label-2'>{label}</span>
            <span className='text-[20px] font-semibold tabular-nums text-label'>
              <AnimatedNumber value={value} formatter={n => Math.round(n).toLocaleString('ko-KR')} />
              <span className='ml-0.5 text-[13px] font-normal text-label-2'>{unit}</span>
            </span>
          </div>
        ))}
      </div>
      <Row icon='clock' label='이번 달 · 지난달' value={`${records.thisMonthHours}시간 · ${records.lastMonthHours}시간`}
        sub={records.lastMonthHours > 0 && diff !== 0 ? `지난달보다 ${Math.abs(diff)}시간 ${diff > 0 ? '더' : '덜'} 일했어요` : undefined} />
      {records.popups.length > 0 && (
        <div className='flex flex-col gap-2 px-4 py-3'>
          <span className='text-[13px] text-label-2'>함께한 팝업 {records.popups.length}곳</span>
          <div className='flex flex-wrap gap-1.5'>
            {records.popups.map(p => (
              <span key={p.id} className='rounded-full bg-fill px-2.5 py-1 text-[13px] text-label'>
                {p.name} <span className='tabular-nums text-label-2'>{p.days}일</span>
              </span>
            ))}
          </div>
        </div>
      )}
      <div className='flex flex-col gap-2 px-4 py-3'>
        <span className='text-[13px] text-label-2'>기록 {done}/{milestones.length}</span>
        <div className='flex flex-wrap gap-1.5'>
          {milestones.map(m => (
            <span key={m.key} className={`rounded-full px-2.5 py-1 text-[13px] ${m.achieved ? 'bg-tint/12 font-semibold text-tint' : 'bg-fill text-label-3'}`}>
              {m.label}{m.progress && <span className='ml-1 tabular-nums text-[12px]'>{m.progress}</span>}
            </span>
          ))}
        </div>
      </div>
    </Group>
  )
}
