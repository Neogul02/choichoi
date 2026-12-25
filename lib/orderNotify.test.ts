import { beforeEach, describe, expect, it, vi } from 'vitest'

// 주문 알림 — 저장된 주문은 부가 조회가 실패해도 알림이 가고, 중복 '다시 시도'에는 다시 가지 않는다.
const h = vi.hoisted(() => ({
  results: {} as Record<string, unknown[]>,
  after: [] as Promise<unknown>[],
  notify: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('next/server', () => ({ after: (fn: () => Promise<unknown>) => { h.after.push(fn()) } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/discord', () => ({ notifyDiscord: h.notify }))
vi.mock('@/lib/supabase-server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: 'u1', app_metadata: { role: 'staff' } } } }) },
  }),
}))
vi.mock('@/lib/supabase-admin-client', () => {
  const query = (table: string) => {
    const q: unknown = new Proxy({}, {
      get: (_t, key) => key === 'then'
        ? (ok: (v: unknown) => unknown) => ok(h.results[table]?.shift() ?? { data: null, error: null })
        : () => q,
    })
    return q
  }
  return { supabaseAdmin: { from: query, rpc: query } }
})

import { saveOrder } from '@/app/actions/orders'

const fail = { data: null, error: { message: 'timeout' } }
const totals = { data: [{ total_revenue: 9000, total_orders: 3 }], error: null }
const save = async () => {
  const res = await saveOrder([{ id: 1, name: '후르츠산도', price: 9000, count: 1 }], 9000, '캐셔', '37', '3f0e8c1a-6a3e-4c57-9d3b-0a1b2c3d4e5f')
  await Promise.all(h.after)
  return res
}

describe('주문 디스코드 알림', () => {
  beforeEach(() => { h.results = {}; h.after = []; h.notify.mockClear(); vi.spyOn(console, 'error').mockImplementation(() => {}) })

  it('합계·팝업·메뉴 조회가 실패해도 주문은 성공이고 알림이 간다', async () => {
    h.results = {
      orders: [{ data: { id: 5 }, error: null }],
      get_todays_sales_totals: [fail, totals],
      popup_events: [fail],
      get_menu_sales_by_period: [fail],
    }
    expect(await save()).toMatchObject({ success: true, orderId: 5, sales: undefined })
    expect(h.notify).toHaveBeenCalledTimes(1)
    expect(h.notify.mock.calls[0][1]).toBe('🧾 오늘 3번째 주문')
  })

  it("이미 저장된 주문의 '다시 시도'는 알림을 또 보내지 않는다", async () => {
    h.results = {
      orders: [{ data: null, error: { code: '23505', message: 'dup' } }, { data: { id: 5 }, error: null }],
      get_todays_sales_totals: [totals],
    }
    expect(await save()).toMatchObject({ success: true, orderId: 5, dailyOrderNumber: 3 })
    expect(h.notify).not.toHaveBeenCalled()
  })
})
