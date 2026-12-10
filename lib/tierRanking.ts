import { minutesToHours } from '@/lib/workhours'

export interface TierRankingStaff {
  id: number
  name: string
  user_profile_id: string | null
  staff_role: string | null
}

export interface TierRankingEntry {
  name: string
  /** 계정 연결된 사람만 — 프로필 사진 조회용 */
  userId: string | null
  hours: number
}

/**
 * 근무 시간 순위 — 한 사람이 여러 팝업(staff_profiles row)에서 뛰면 user_profile_id로, 계정 없는 후보는 staff_id로 묶는다.
 * role이 'all'이면 부문 구분 없이 합산(주방·캐셔 둘 다 뛴 사람은 한 줄), 아니면 그 부문 row만.
 */
export function buildTierRanking(
  staffRows: TierRankingStaff[],
  minutesByStaffId: Map<number, number>,
  role: 'kitchen' | 'cashier' | 'all',
): TierRankingEntry[] {
  const groups = new Map<string, { name: string; userId: string | null; minutes: number }>()
  for (const s of staffRows) {
    if (role !== 'all' && s.staff_role !== role) continue
    const key = s.user_profile_id ?? `staff:${s.id}`
    const minutes = minutesByStaffId.get(s.id) ?? 0
    const existing = groups.get(key)
    if (existing) existing.minutes += minutes
    else groups.set(key, { name: s.name, userId: s.user_profile_id, minutes })
  }
  return Array.from(groups.values())
    .map(g => ({ name: g.name, userId: g.userId, hours: minutesToHours(g.minutes) }))
    .filter(g => g.hours > 0)
    .sort((a, b) => b.hours - a.hours)
}
