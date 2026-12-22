import { beforeEach, describe, expect, it, vi } from 'vitest'

// 출근부 디스코드 알림 — 출근·퇴근은 알리고, 전화번호 오입력 같은 입력 실수는 오류 알림을 보내지 않는다.
const h = vi.hoisted(() => ({
  results: {} as Record<string, unknown[]>,
  notify: vi.fn().mockResolvedValue(undefined),
  report: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('next/server', () => ({ after: (fn: () => unknown) => { void fn() } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/discord', () => ({ notifyDiscord: h.notify }))
vi.mock('@/lib/error-report', () => ({ reportError: h.report }))
vi.mock('@/lib/supabase-server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: 'u1', app_metadata: { role: 'kiosk' } } } }) },
  }),
}))
// 테이블별로 준비한 응답을 순서대로 돌려주는 최소 쿼리 빌더
vi.mock('@/lib/supabase-admin-client', () => {
  const query = (table: string) => {
    const q: unknown = new Proxy({}, {
      get: (_t, key) => key === 'then'
        ? (ok: (v: unknown) => unknown) => ok(h.results[table]?.shift() ?? { data: null, error: null })
        : () => q,
    })
    return q
  }
  return { supabaseAdmin: { from: query, rpc: () => query('rpc') } }
})

import { clockIn, clockOut } from '@/app/actions/attendance'

const staff = { data: { name: '홍길동', phone: '010-1234-5678', user_profiles: null }, error: null }
const openRecord = (clockInAt: string) => ({
  data: { id: 7, staff_id: 1, work_date: '2026-12-22', assignment_id: 3, clock_in_at: clockInAt, status: 'open' }, error: null,
})

describe('출근부 디스코드 알림', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-22T10:30:00Z'), toFake: ['Date'] }) // KST 19:30
    h.results = {}
    h.notify.mockClear()
    h.report.mockClear()
  })

  it('출근하면 이름·시각을 알리고 전화번호는 보내지 않는다', async () => {
    h.results = { staff_profiles: [staff], roster_assignments: [{ data: { id: 3, start_time: '10:00' }, error: null }] }
    expect((await clockIn(1, '01012345678')).success).toBe(true)
    expect(h.notify).toHaveBeenCalledTimes(1)
    const sent = JSON.stringify(h.notify.mock.calls[0])
    expect(sent).toContain('홍길동')
    expect(sent).toContain('19:30')
    expect(sent).toContain('10:00 출근 예정')
    expect(sent).not.toContain('5678')
  })

  it('퇴근하면 휴게를 뺀 근무시간을 알린다', async () => {
    h.results = {
      attendance_records: [openRecord('2026-12-22T01:00:00Z')],
      staff_profiles: [staff],
      roster_assignments: [{ data: { roster_shifts: { break_minutes: 60 } }, error: null }],
    }
    expect((await clockOut(7, 30, '01012345678')).success).toBe(true)
    expect(h.notify).toHaveBeenCalledTimes(1)
    const sent = JSON.stringify(h.notify.mock.calls[0])
    expect(sent).toContain('19:30에 퇴근')
    expect(sent).toContain('30분')
    expect(sent).toContain('9h')
  })

  it('전화번호가 틀리면 화면에만 알리고 디스코드에는 아무것도 보내지 않는다', async () => {
    h.results = { staff_profiles: [staff] }
    expect(await clockIn(1, '01000000000')).toEqual({ success: false, error: '전화번호가 일치하지 않습니다.' })
    expect(h.report).not.toHaveBeenCalled()
    expect(h.notify).not.toHaveBeenCalled()
  })

  it('DB 오류는 그대로 오류 알림을 보내고 출근 알림은 보내지 않는다', async () => {
    h.results = { staff_profiles: [{ data: null, error: { message: 'connection lost' } }] }
    expect((await clockIn(1, '01012345678')).success).toBe(false)
    expect(h.report).toHaveBeenCalledTimes(1)
    expect(h.notify).not.toHaveBeenCalled()
  })
})
