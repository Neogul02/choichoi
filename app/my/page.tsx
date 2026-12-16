import { getMyProfile, getMyOrderStats } from '@/app/actions/workers'
import { getMyContracts } from '@/app/actions/contracts'
import { getMyRoster, getMyCumulativeWorkedHours } from '@/app/actions/roster'
import MyPageClient, { type InitialMyData } from './MyPageClient'

// 요청마다 세션 기반 조회 — 정적 프리렌더 방지
export const dynamic = 'force-dynamic'

// 프로필·주문 통계·계약서·근무표·누적 근무시간을 서버에서 병렬 프리페치 (hr 패턴).
// 근무표는 "다음 근무" 요약 카드에만 쓴다 — 일정 화면 자체는 /schedule 라우트가 따로 조회한다.
export default async function MyPage() {
  const [profileRes, statsRes, contractsRes, rosterRes, hoursRes] = await Promise.all([
    getMyProfile(),
    getMyOrderStats(),
    getMyContracts(),
    getMyRoster(),
    getMyCumulativeWorkedHours(),
  ])
  if (!profileRes.success) return <MyPageClient initial={null} />

  const initial: InitialMyData = {
    profile: profileRes.data ?? null,
    stats: statsRes.success ? statsRes.data ?? null : null,
    contracts: contractsRes.success ? contractsRes.data ?? [] : [],
    shifts: rosterRes.success && rosterRes.data ? rosterRes.data.shifts : null,
    cumulativeHours: hoursRes.success ? hoursRes.data?.totalHours ?? 0 : null,
    records: hoursRes.success ? hoursRes.data?.records ?? null : null,
  }
  return <MyPageClient initial={initial} />
}
