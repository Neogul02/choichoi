import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STAFF_VIEW_COOKIE, roleInView } from './staff-view'

let jar: Record<string, string> = {}
let role = 'admin'
vi.mock('@/lib/supabase-server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: 'u1', session_id: 's1', app_metadata: { role } } } }) },
  }),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name in jar ? { value: jar[name] } : undefined) }),
}))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/error-report', () => ({ reportError: async () => {} }))

beforeEach(() => { vi.stubEnv('ADMIN_LOGIN_CODE', ''); jar = {}; role = 'admin' })
afterEach(() => { vi.unstubAllEnvs() })

describe('직원 화면 보기', () => {
  it('admin만 일반 user로 내려가고, 다른 역할은 쿠키가 있어도 그대로다', () => {
    expect(roleInView('admin', '1')).toBeNull()
    expect(roleInView('admin', undefined)).toBe('admin')
    expect(roleInView('admin', '')).toBe('admin')
    for (const r of ['manager', 'kiosk', 'user', null]) expect(roleInView(r, '1')).toBe(r)
  })

  it('켜 두면 서버 액션도 관리자 권한을 거절하고, 끄면 돌아온다', async () => {
    const { getAuthUser, requireAdmin } = await import('@/app/actions/_base')
    jar = { [STAFF_VIEW_COOKIE]: '1' }
    expect(await getAuthUser()).toMatchObject({ role: null, accountRole: 'admin', adminCodePending: false })
    await expect(requireAdmin()).rejects.toThrow('권한이 없습니다.')
    jar = {}
    await expect(requireAdmin()).resolves.toMatchObject({ role: 'admin' })
  })
})
