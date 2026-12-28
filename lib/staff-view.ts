import type { UserAppRole } from '@/types/database'

// 관리자 계정의 '직원 화면 보기' — 상단 내비 버튼(NavBar)이 켜고 끈다.
// 켜져 있으면 proxy.ts와 getAuthUser가 admin을 일반 user로 판정해 화면·데이터·권한이 모두 직원과 같아진다.
// 쿠키는 브라우저에서 바꿀 수 있지만 권한을 낮추기만 하므로 서명하지 않는다.
export const STAFF_VIEW_COOKIE = 'choichoi_staff_view'

/** 쿠키를 반영한 역할. admin만 내려가고, 다른 역할은 쿠키가 있어도 그대로다 */
export function roleInView(role: string | null, cookieValue: string | undefined): string | null {
  return role === 'admin' && cookieValue === '1' ? null : role
}

/** 브라우저에서 지금 직원 화면으로 보고 있는지 */
export function isStaffView(): boolean {
  if (typeof document === 'undefined') return false
  return document.cookie.split('; ').includes(`${STAFF_VIEW_COOKIE}=1`)
}

/** 화면 표시용 역할 — 서버의 roleInView와 같은 규칙 */
export function shownAppRole(accountRole: UserAppRole): UserAppRole {
  return accountRole === 'admin' && isStaffView() ? 'user' : accountRole
}

/** 만료를 두지 않아 브라우저(홈 화면 앱)를 완전히 닫으면 관리자 화면으로 돌아온다 */
export function setStaffView(on: boolean) {
  try { document.cookie = `${STAFF_VIEW_COOKIE}=${on ? '1' : ''}; path=/; samesite=lax${on ? '' : '; max-age=0'}` } catch { /* ignore */ }
}
