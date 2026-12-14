// 계정 목록 정렬 — 설정 › 유저관리, MY › 직원 선택(관리자 전용), 인사 › 계정 연결이 같은 규칙을 쓴다

export type UserSortKey = 'name' | 'newest' | 'oldest' | 'recent_login'

/** MY › 직원 선택용 — 자리가 좁아 세 가지만 */
export const USER_SORT_OPTIONS: { value: UserSortKey; label: string }[] = [
  { value: 'name', label: '이름순' },
  { value: 'newest', label: '최근 가입' },
  { value: 'oldest', label: '오래된 가입' },
]

/** 설정 › 유저관리용 — 최근 접속순까지 */
export const USER_MGMT_SORT_OPTIONS: { value: UserSortKey; label: string }[] = [
  ...USER_SORT_OPTIONS,
  { value: 'recent_login', label: '최근 접속' },
]

export function isUserSortKey(value: unknown): value is UserSortKey {
  return value === 'name' || value === 'newest' || value === 'oldest' || value === 'recent_login'
}

type Sortable = { name: string; created_at: string | null; last_sign_in_at?: string | null }

/**
 * 이름순은 ko 로케일 비교라 ㄱㄴㄷ 순으로 정렬된다.
 * 시각이 없는 계정(옛 계정의 가입일, 한 번도 로그인 안 한 계정의 접속일)은 뒤로 보내고,
 * 같은 시각이면 이름으로 안정 정렬한다.
 */
export function sortUsers<T extends Sortable>(users: T[], key: UserSortKey): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, 'ko')
  return [...users].sort((a, b) => {
    if (key === 'name') return byName(a, b)
    const av = key === 'recent_login' ? a.last_sign_in_at ?? null : a.created_at
    const bv = key === 'recent_login' ? b.last_sign_in_at ?? null : b.created_at
    if (!av || !bv) return av ? -1 : bv ? 1 : byName(a, b)
    const cmp = av.localeCompare(bv)
    if (cmp === 0) return byName(a, b)
    return key === 'oldest' ? cmp : -cmp
  })
}
