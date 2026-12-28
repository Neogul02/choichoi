'use server';

import { selectAllRows, dedupeById } from '@/lib/selectAllRows';
import { z } from 'zod';
import { wrap, requireAdmin } from './_base';
import { supabaseAdmin } from '@/lib/supabase-admin-client';
import { getKSTDateBounds, kstToday } from '@/lib/date';
import { getMenuSalesByPeriod, getPopupMenuPrices } from '@/lib/menuSales';
import { popupMenuPrice } from '@/lib/popupMenuPrice';
import { pickDayHourly, type DayHourRow } from '@/lib/dayDetail';
import { fetchTodaysSalesByPopup } from './orders';
import type {
  ApiResponse,
  FetchCalendarResponse,
  FetchMenuSalesResponse,
  FetchTodaysSalesResponse,
  FetchTodayPopupSalesResponse,
  TodaysSales,
  TodayPopupSales,
  FetchDailySalesResponse,
  FetchManualSalesResponse,
  CalendarSalesData,
  DayPopupSales,
  LifetimeSalesTotals,
  DailySalesItem,
  MenuSalesItem,
  OrderRecordWithItems,
} from '@/types/api';

const ManualSalesSchema = z.object({
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)'),
  totalRevenue: z.number().int().min(0, '매출은 0 이상이어야 합니다'),
  totalOrders: z.number().int().min(0, '주문 수는 0 이상이어야 합니다'),
  note: z.string().max(200).nullable(),
});

const PopupDailySalesSchema = ManualSalesSchema.omit({ note: true }).extend({
  popupId: z.number().int().positive(),
});

const ManualMenuSalesSchema = z.object({
  popupId: z.number().int().positive(),
  entries: z.array(z.object({
    menuItemId: z.number().int().positive(),
    quantity: z.number().int().min(0, '판매 수량은 0 이상이어야 합니다'),
  })),
});

const ManualDailyMenuSalesSchema = z.object({
  popupId: z.number().int().positive(),
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)'),
  entries: z.array(z.object({
    menuItemId: z.number().int().positive(),
    quantity: z.number().int().min(0, '판매 수량은 0 이상이어야 합니다'),
  })),
});

const ManualHourlySalesSchema = z.object({
  popupId: z.number().int().positive(),
  entries: z.array(z.object({
    hour: z.number().int().min(0).max(23),
    totalRevenue: z.number().int().min(0, '매출은 0 이상이어야 합니다'),
    totalOrders: z.number().int().min(0, '주문 수는 0 이상이어야 합니다'),
  })),
});

/**
 * 날짜별 팝업 내역 — 달력 칸에 팝업을 겹쳐 보여주기 위한 POS 기준 집계.
 * popup_id가 NULL인 주문은 떨어뜨리지 않고 "팝업 미지정"으로 남긴다 —
 * 2026-05처럼 미지정이 매출의 28%였던 달이 있어, 버리면 팝업 합이 그날 매출보다 조용히 작아진다.
 */
async function getMonthlySalesByDatePopup(year: number, month: number): Promise<Record<string, DayPopupSales[]>> {
  const pad = (n: number) => String(n).padStart(2, '0')
  const [{ data, error }, daySales] = await Promise.all([
    supabaseAdmin.rpc('get_monthly_sales_by_date_popup', { p_year: year, p_month: month }),
    getPopupDaySales(`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`),
  ])
  if (error) throw error
  const corrected = new Set(daySales.filter(r => r.corrected).map(r => `${r.sale_date}|${r.popup_key}`))

  const byDate: Record<string, DayPopupSales[]> = {}
  for (const row of (data ?? []) as Array<{
    sale_date: string
    popup_id: number | string | null
    popup_name: string | null
    total_revenue: number | string
    order_count: number | string
  }>) {
    const list = (byDate[row.sale_date] ??= [])
    list.push({
      popupId: row.popup_id == null ? null : Number(row.popup_id),
      popupName: row.popup_name ?? '팝업 미지정',
      revenue: Number(row.total_revenue),
      orders: Number(row.order_count),
      corrected: row.popup_id != null && corrected.has(`${row.sale_date}|${row.popup_id}`),
    })
  }
  for (const list of Object.values(byDate)) list.sort((a, b) => b.revenue - a.revenue)
  return byDate
}

async function getMonthlySalesByDate(year: number, month: number): Promise<CalendarSalesData> {
  // 두 집계는 서로 무관하므로 병렬로 — 달력은 두 결과가 함께 있어야 한 번에 그려진다
  const [{ data, error }, popupByDate] = await Promise.all([
    supabaseAdmin.rpc('get_monthly_sales_by_date', { p_year: year, p_month: month }),
    getMonthlySalesByDatePopup(year, month),
  ])

  if (error) throw error

  const byDate: Record<string, number> = {}
  const ordersByDate: Record<string, number> = {}

  for (const row of (data ?? []) as Array<{
    sale_date: string
    total_revenue: number
    order_count: number
  }>) {
    byDate[row.sale_date] = Number(row.total_revenue)
    ordersByDate[row.sale_date] = Number(row.order_count)
  }

  // 합계는 날짜별 값에서 파생시킨다 — 달력 칸이 읽는 byDate와 상단 월 합계가 구조적으로 어긋날 수 없다.
  // 예전에는 루프 안에서 monthTotal에 행마다 더했는데, RPC가 같은 날짜에 행을 둘(POS + 수동) 돌려주면
  // byDate는 덮어써서 하나만 남고 monthTotal만 두 번 더해져 월 매출이 부풀려졌다
  // (20261006121810 마이그레이션에서 RPC도 날짜당 1행으로 고쳤다).
  const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0)

  return { byDate, monthTotal: sum(byDate), totalOrders: sum(ordersByDate), manualByDate: {}, popupByDate }
}

async function getDailySalesByPeriod(
  startISO: string,
  endISO: string,
  popupId?: string | number | null,
): Promise<DailySalesItem[]> {
  const { data, error } = await supabaseAdmin.rpc('get_orders_daily_totals', {
    p_start: startISO,
    p_end: endISO,
    p_popup_id: popupId && popupId !== '0' ? Number(popupId) : null,
  })

  if (error) throw error

  return ((data ?? []) as Array<{ sale_date: string; total_revenue: number; order_count: number }>)
    .map(row => ({ date: row.sale_date, revenue: Number(row.total_revenue), orderCount: Number(row.order_count) }))
}

async function upsertDailySales(
  saleDate: string,
  totalRevenue: number,
  totalOrders: number,
  note: string | null,
): Promise<void> {
  const { error } = await supabaseAdmin.from('daily_sales').upsert(
    {
      sale_date: saleDate,
      total_revenue: totalRevenue,
      total_orders: totalOrders,
      note,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'sale_date' },
  )
  if (error) throw error
}

async function getDailySalesForMonth(year: number, month: number): Promise<import('@/types/api').ManualSalesEntry[]> {
  const start = `${year}-${String(month).padStart(2, '0')}-01`
  const end =
    month === 12
      ? `${year + 1}-01-01`
      : `${year}-${String(month + 1).padStart(2, '0')}-01`
  const { data, error } = await supabaseAdmin
    .from('daily_sales')
    .select('id, sale_date, total_revenue, total_orders, note')
    .gte('sale_date', start)
    .lt('sale_date', end)
    .order('sale_date', { ascending: false })
  if (error) throw error
  return (data ?? []) as import('@/types/api').ManualSalesEntry[]
}

/**
 * 기간 내 수동 매출. popupId를 주면 그 팝업의 정정(popup_daily_sales)이 날짜 전체 정정(daily_sales)보다
 * 우선한다 — 두 팝업이 같은 날 영업하면 날짜 전체 값은 어느 한 팝업의 매출이 아니기 때문이다.
 * 팝업 정정 행의 id는 popup_daily_sales의 id라 removeManualSales(daily_sales 삭제)에 넘기면 안 된다.
 */
async function getDailySalesForRange(startDate: string, endDate: string, popupId?: number): Promise<import('@/types/api').ManualSalesEntry[]> {
  const columns = 'id, sale_date, total_revenue, total_orders, note'
  const [dateRes, popupRes] = await Promise.all([
    supabaseAdmin.from('daily_sales').select(columns).gte('sale_date', startDate).lte('sale_date', endDate),
    popupId
      ? supabaseAdmin.from('popup_daily_sales').select(columns).eq('popup_id', popupId).gte('sale_date', startDate).lte('sale_date', endDate)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (dateRes.error) throw dateRes.error
  if (popupRes.error) throw popupRes.error

  // 팝업 쿼리가 실패하면 날짜 전체 정정만으로 돌려주지 않고 실패시킨다 — 팝업 정정이 빠진 숫자를
  // 성공처럼 보여주면 화면이 조용히 틀린다. 호출부가 실패를 토스트로 알린다.
  const byDate = new Map<string, import('@/types/api').ManualSalesEntry>()
  for (const row of (dateRes.data ?? []) as import('@/types/api').ManualSalesEntry[]) byDate.set(row.sale_date, { ...row, source: 'date' })
  for (const row of (popupRes.data ?? []) as import('@/types/api').ManualSalesEntry[]) byDate.set(row.sale_date, { ...row, source: 'popup' })
  return [...byDate.values()]
    .map(row => ({ ...row, total_revenue: Number(row.total_revenue), total_orders: Number(row.total_orders) }))
    .sort((a, b) => b.sale_date.localeCompare(a.sale_date))
}

async function upsertPopupDailySales(
  popupId: number,
  saleDate: string,
  totalRevenue: number,
  totalOrders: number,
): Promise<void> {
  const { error } = await supabaseAdmin.from('popup_daily_sales').upsert(
    {
      popup_id: popupId,
      sale_date: saleDate,
      total_revenue: totalRevenue,
      total_orders: totalOrders,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'popup_id,sale_date' },
  )
  if (error) throw error
}

async function deletePopupDailySales(popupId: number, saleDate: string): Promise<void> {
  const { error } = await supabaseAdmin.from('popup_daily_sales').delete().eq('popup_id', popupId).eq('sale_date', saleDate)
  if (error) throw error
}

async function deleteDailySales(id: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from('daily_sales')
    .delete()
    .eq('id', id)
  if (error) throw error
}

async function getManualMenuSalesForPopup(popupId: number): Promise<MenuSalesItem[]> {
  const [{ data, error }, prices] = await Promise.all([
    supabaseAdmin
      .from('manual_menu_sales')
      .select('quantity, menu_items(id, name, price, color)')
      .eq('popup_id', popupId),
    getPopupMenuPrices([popupId]),
  ])
  if (error) throw error
  type MenuItemRef = { id: number; name: string; price: number; color: string }
  type Row = { quantity: number; menu_items: MenuItemRef | MenuItemRef[] | null }
  return ((data ?? []) as unknown as Row[])
    .map((row) => ({ quantity: row.quantity, item: Array.isArray(row.menu_items) ? row.menu_items[0] : row.menu_items }))
    .filter((row): row is { quantity: number; item: MenuItemRef } => Boolean(row.item))
    .map((row) => {
      const price = popupMenuPrice(prices, popupId, row.item)
      return {
        id: row.item.id,
        name: row.item.name,
        price,
        color: row.item.color,
        totalQuantity: row.quantity,
        totalRevenue: row.quantity * price,
      }
    })
}

async function upsertManualMenuSales(
  popupId: number,
  entries: Array<{ menuItemId: number; quantity: number }>,
): Promise<void> {
  const toUpsert = entries.filter((e) => e.quantity > 0)
  const toDelete = entries.filter((e) => e.quantity <= 0).map((e) => e.menuItemId)

  if (toUpsert.length > 0) {
    const { error } = await supabaseAdmin.from('manual_menu_sales').upsert(
      toUpsert.map((e) => ({
        popup_id: popupId,
        menu_item_id: e.menuItemId,
        quantity: e.quantity,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: 'popup_id,menu_item_id' },
    )
    if (error) throw error
  }

  if (toDelete.length > 0) {
    const { error } = await supabaseAdmin
      .from('manual_menu_sales')
      .delete()
      .eq('popup_id', popupId)
      .in('menu_item_id', toDelete)
    if (error) throw error
  }
}

async function getManualDailyMenuSales(popupId: number, saleDate: string): Promise<import('@/types/api').ManualDailyMenuRow[]> {
  const { data, error } = await supabaseAdmin
    .from('manual_daily_menu_sales')
    .select('sale_date, menu_item_id, quantity')
    .eq('popup_id', popupId)
    .eq('sale_date', saleDate)
  if (error) throw error
  return ((data ?? []) as Array<{ sale_date: string; menu_item_id: number; quantity: number }>)
    .map((row) => ({ saleDate: row.sale_date, menuItemId: row.menu_item_id, quantity: row.quantity }))
}

// 기간 내 날짜별 수기 입력을 메뉴 단위로 합산 — 실주문이 전혀 없던 메뉴도 누락 없이 포함하도록
// menu_items를 조인해 이름/단가/색상까지 함께 반환한다 (applyMenuManualOverrides가 그대로 병합 가능한 형태)
async function getManualDailyMenuSalesAggregate(popupId: number, startDate: string, endDate: string): Promise<MenuSalesItem[]> {
  const [{ data, error }, prices] = await Promise.all([
    supabaseAdmin
      .from('manual_daily_menu_sales')
      .select('quantity, menu_items(id, name, price, color)')
      .eq('popup_id', popupId)
      .gte('sale_date', startDate)
      .lte('sale_date', endDate),
    getPopupMenuPrices([popupId]),
  ])
  if (error) throw error
  type MenuItemRef = { id: number; name: string; price: number; color: string }
  type Row = { quantity: number; menu_items: MenuItemRef | MenuItemRef[] | null }
  const agg = new Map<number, MenuSalesItem>()
  for (const row of (data ?? []) as unknown as Row[]) {
    const item = Array.isArray(row.menu_items) ? row.menu_items[0] : row.menu_items
    if (!item) continue
    const qty = (agg.get(item.id)?.totalQuantity ?? 0) + row.quantity
    const price = popupMenuPrice(prices, popupId, item)
    agg.set(item.id, { id: item.id, name: item.name, price, color: item.color, totalQuantity: qty, totalRevenue: qty * price })
  }
  return [...agg.values()]
}

async function upsertManualDailyMenuSales(
  popupId: number,
  saleDate: string,
  entries: Array<{ menuItemId: number; quantity: number }>,
): Promise<void> {
  const toUpsert = entries.filter((e) => e.quantity > 0)
  const toDelete = entries.filter((e) => e.quantity <= 0).map((e) => e.menuItemId)

  if (toUpsert.length > 0) {
    const { error } = await supabaseAdmin.from('manual_daily_menu_sales').upsert(
      toUpsert.map((e) => ({
        popup_id: popupId,
        sale_date: saleDate,
        menu_item_id: e.menuItemId,
        quantity: e.quantity,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: 'popup_id,sale_date,menu_item_id' },
    )
    if (error) throw error
  }

  if (toDelete.length > 0) {
    const { error } = await supabaseAdmin
      .from('manual_daily_menu_sales')
      .delete()
      .eq('popup_id', popupId)
      .eq('sale_date', saleDate)
      .in('menu_item_id', toDelete)
    if (error) throw error
  }
}

// 기간 내 하루 단위 시간대 수기 입력 — 팝업 통계 시간대 그래프가 그날 POS 대신 쓴다(lib: buildHourlyDataWithDaily)
async function getManualDailyHourlySales(popupId: number, startDate: string, endDate: string): Promise<import('@/types/api').ManualDailyHourlyEntry[]> {
  const { data, error } = await supabaseAdmin
    .from('manual_daily_hourly_sales')
    .select('sale_date, hour, total_revenue, total_orders')
    .eq('popup_id', popupId)
    .gte('sale_date', startDate)
    .lte('sale_date', endDate)
  if (error) throw error
  return ((data ?? []) as Array<{ sale_date: string; hour: number; total_revenue: number | string; total_orders: number | null }>)
    .map((r) => ({ date: r.sale_date, hour: r.hour, totalRevenue: Number(r.total_revenue), totalOrders: r.total_orders }))
}

async function getManualHourlySales(popupId: number): Promise<import('@/types/api').ManualHourlyEntry[]> {
  const { data, error } = await supabaseAdmin
    .from('manual_hourly_sales')
    .select('hour, total_revenue, total_orders')
    .eq('popup_id', popupId)
    .order('hour', { ascending: true })
  if (error) throw error
  return ((data ?? []) as Array<{ hour: number; total_revenue: number; total_orders: number }>)
    .map((row) => ({ hour: row.hour, totalRevenue: Number(row.total_revenue), totalOrders: row.total_orders }))
}

async function upsertManualHourlySales(
  popupId: number,
  entries: Array<{ hour: number; totalRevenue: number; totalOrders: number }>,
): Promise<void> {
  const toUpsert = entries.filter((e) => e.totalRevenue > 0 || e.totalOrders > 0)
  const toDelete = entries.filter((e) => e.totalRevenue <= 0 && e.totalOrders <= 0).map((e) => e.hour)

  if (toUpsert.length > 0) {
    const { error } = await supabaseAdmin.from('manual_hourly_sales').upsert(
      toUpsert.map((e) => ({
        popup_id: popupId,
        hour: e.hour,
        total_revenue: e.totalRevenue,
        total_orders: e.totalOrders,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: 'popup_id,hour' },
    )
    if (error) throw error
  }

  if (toDelete.length > 0) {
    const { error } = await supabaseAdmin
      .from('manual_hourly_sales')
      .delete()
      .eq('popup_id', popupId)
      .in('hour', toDelete)
    if (error) throw error
  }
}

/** 특정 날짜(KST)의 주문 목록 — 단일 호출부(fetchOrdersByDate)라 비공개로 둔다 */
async function getOrdersByDate(kstDateStr: string, popupId?: string | number | null): Promise<OrderRecordWithItems[]> {
  const { start, end } = getKSTDateBounds(kstDateStr)
  let query = supabaseAdmin
    .from('orders')
    .select(
      'id, total_price, created_at, payment_status, cashier_name, is_prepared, order_items(menu_item_id, quantity, subtotal, menu_items(name))',
    )
    .gte('created_at', start)
    .lte('created_at', end)
    .order('id', { ascending: false })

  if (popupId && popupId !== '0') query = query.eq('popup_id', Number(popupId))

  const data = dedupeById(await selectAllRows((from, to) => query.range(from, to)))
  type OrderItemRow = {
    menu_item_id: number
    quantity: number
    subtotal: number | string
    menu_items: { name: string } | null
  }
  type OrderRow = {
    id: number
    total_price: number | string
    created_at: string
    payment_status: string
    cashier_name: string | null
    is_prepared: boolean
    order_items: OrderItemRow[] | null
  }
  // menu_items는 다대일 관계라 런타임엔 객체지만, select 문자열 추론은 배열로 잡아 unknown 경유가 필요
  return ((data ?? []) as unknown as OrderRow[]).map(order => ({
    id: order.id,
    total_price: Number(order.total_price),
    created_at: order.created_at,
    payment_status: order.payment_status,
    cashier_name: order.cashier_name,
    is_prepared: order.is_prepared,
    popup_name: null,
    items: (order.order_items ?? []).map(item => ({
      menu_item_id: item.menu_item_id,
      name: item.menu_items?.name ?? '알 수 없음',
      quantity: item.quantity,
      subtotal: Number(item.subtotal),
    })),
  }))
}

export async function fetchMonthlySalesCalendar(year: number, month: number): Promise<FetchCalendarResponse> {
  return wrap(async () => { await requireAdmin(); return getMonthlySalesByDate(year, month); });
}
/** 첫 팝업 시작일부터 오늘까지의 누적 매출 — 통계탭 "누적 총매출" 칸 전용 */
export async function fetchLifetimeSalesTotals(): Promise<ApiResponse<LifetimeSalesTotals>> {
  return wrap(async () => {
    await requireAdmin()
    const { data, error } = await supabaseAdmin.rpc('get_lifetime_sales_totals')
    if (error) throw error
    const row = (data ?? [])[0] as {
      total_revenue: number | string | null
      total_orders: number | string | null
      day_count: number | null
      first_date: string | null
      last_date: string | null
      popup_count: number | null
      sando_count: number | string | null
    } | undefined
    return {
      totalRevenue: Number(row?.total_revenue ?? 0),
      totalOrders: Number(row?.total_orders ?? 0),
      dayCount: Number(row?.day_count ?? 0),
      firstDate: row?.first_date ?? null,
      lastDate: row?.last_date ?? null,
      popupCount: Number(row?.popup_count ?? 0),
      sandoCount: Number(row?.sando_count ?? 0),
    }
  })
}

// ── 통계탭 "오늘" 영역 — POS 집계에 수기 정정을 덮는다 ──────────────────────────────
// 정정 우선순위는 DB 함수 get_day_sales / get_popup_day_sales 한 곳에 있다(달력·누적 합계와 같은 함수). 여기서는
// 그 결과에 POS 시간대 곡선(또는 하루 시간대 수기 입력)만 붙인다. 예전엔 같은 규칙을 이 파일에서 다시 구현했다.
// POS 화면용 fetchTodaysSales는 그대로 둔다 — saveOrder가 그 건수를 "오늘 N번째 주문" 번호로 쓴다.

function unwrap<T>(res: ApiResponse<T>): T {
  if (!res.success || res.data === undefined) throw new Error(res.error || '오늘 매출 조회 실패')
  return res.data
}

type PopupDayRow = { sale_date: string; popup_key: number; revenue: number | string; orders: number | string; corrected: boolean }

async function getPopupDaySales(startDate: string, endDate: string, popupId?: number): Promise<PopupDayRow[]> {
  let query = supabaseAdmin.rpc('get_popup_day_sales', { p_start: startDate, p_end: endDate })
  if (popupId != null) query = query.eq('popup_key', popupId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as PopupDayRow[]
}

async function getDailyHourlyByPopup(date: string): Promise<Map<number, { hour: number; revenue: number }[]>> {
  const { data, error } = await supabaseAdmin
    .from('manual_daily_hourly_sales')
    .select('popup_id, hour, total_revenue')
    .eq('sale_date', date)
    .order('hour', { ascending: true })
  if (error) throw error
  const out = new Map<number, { hour: number; revenue: number }[]>()
  for (const r of (data ?? []) as Array<{ popup_id: number; hour: number; total_revenue: number | string }>) {
    const list = out.get(r.popup_id) ?? []
    list.push({ hour: r.hour, revenue: Number(r.total_revenue) })
    out.set(r.popup_id, list)
  }
  return out
}

async function getTodaysSalesWithOverrides(): Promise<TodaysSales> {
  const today = kstToday()
  const [{ data, error }, popupRows] = await Promise.all([
    supabaseAdmin.rpc('get_day_sales', { p_start: today, p_end: today }),
    getPopupDaySales(today, today),
  ])
  if (error) throw error
  const row = (data ?? [])[0] as { revenue: number | string; orders: number | string } | undefined
  return { totalRevenue: Number(row?.revenue ?? 0), totalOrders: Number(row?.orders ?? 0), corrected: popupRows.some(r => r.corrected) }
}

// 정정한 팝업의 곡선은 하루 시간대 수기 입력(manual_daily_hourly_sales)이 있으면 그걸로, 없으면 비운다 —
// POS 곡선을 남기면 곡선과 합계가 서로 다른 숫자가 된다
async function getTodaysPopupSalesWithOverrides(): Promise<TodayPopupSales[]> {
  const today = kstToday()
  const [rawPopups, dayRows, hourly, popupsRes] = await Promise.all([
    fetchTodaysSalesByPopup().then(unwrap),
    getPopupDaySales(today, today),
    getDailyHourlyByPopup(today),
    supabaseAdmin.from('popup_events').select('id, name'),
  ])
  if (popupsRes.error) throw popupsRes.error
  const nameOf = new Map((popupsRes.data ?? []).map(p => [p.id as number, p.name as string]))
  // 팝업 없는 주문(popup_key -1)은 팝업 칩이 없다 — POS 오늘 현황과 같다
  return dayRows
    .filter(r => r.popup_key !== -1)
    .map((r): TodayPopupSales => {
      const pos = rawPopups.find(p => p.popupId === r.popup_key)
      const base = { popupId: r.popup_key, popupName: nameOf.get(r.popup_key) ?? pos?.popupName ?? '?', totalRevenue: Number(r.revenue), totalOrders: Number(r.orders) }
      return r.corrected
        ? { ...base, hourly: hourly.get(r.popup_key) ?? [], corrected: true }
        : { ...base, hourly: pos?.hourly ?? [] }
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
}

// 품목 단위 대체 — 수기로 넣은 품목만 그 팝업의 POS 수량을 갈아끼운다(팝업 통계의 applyMenuManualOverrides와 같은 규칙).
// 오늘 현황과 날짜별 상세가 같이 쓴다.
async function getMenuSalesWithOverrides(date: string, popupId: number | null): Promise<MenuSalesItem[]> {
  const { start, end } = getKSTDateBounds(date)
  let manualQuery = supabaseAdmin
    .from('manual_daily_menu_sales')
    .select('popup_id, quantity, menu_items(id, name, price, color)')
    .eq('sale_date', date)
  if (popupId != null) manualQuery = manualQuery.eq('popup_id', popupId)
  const [pos, manualRes] = await Promise.all([getMenuSalesByPeriod(start, end, popupId), manualQuery])
  if (manualRes.error) throw manualRes.error

  type MenuItemRef = { id: number; name: string; price: number | string; color: string }
  type Row = { popup_id: number; quantity: number; menu_items: MenuItemRef | MenuItemRef[] | null }
  const manual = ((manualRes.data ?? []) as unknown as Row[])
    .map(r => ({ popupId: r.popup_id, quantity: r.quantity, item: Array.isArray(r.menu_items) ? r.menu_items[0] : r.menu_items }))
    .filter((r): r is { popupId: number; quantity: number; item: MenuItemRef } => Boolean(r.item))
  if (manual.length === 0) return pos

  // 전체 범위면 정정한 팝업별 POS 품목을 따로 받아 그 팝업 몫만 뺀다
  const popupIds = [...new Set(manual.map(m => m.popupId))]
  const [prices, posEntries] = await Promise.all([
    getPopupMenuPrices(popupIds),
    popupId != null
      ? [[popupId, pos] as const]
      : Promise.all(popupIds.map(async id => [id, await getMenuSalesByPeriod(start, end, id)] as const)),
  ])
  const posByPopup = new Map<number, MenuSalesItem[]>(posEntries)

  const byId = new Map(pos.map(m => [m.id, { ...m }]))
  for (const m of manual) {
    const price = popupMenuPrice(prices, m.popupId, m.item)
    const raw = posByPopup.get(m.popupId)?.find(p => p.id === m.item.id)
    const cur = byId.get(m.item.id) ?? { id: m.item.id, name: m.item.name, price, color: m.item.color, totalQuantity: 0, totalRevenue: 0 }
    cur.totalQuantity += m.quantity - (raw?.totalQuantity ?? 0)
    cur.totalRevenue += m.quantity * price - (raw?.totalRevenue ?? 0)
    byId.set(m.item.id, cur)
  }
  return [...byId.values()].filter(m => m.totalQuantity > 0)
}

export async function fetchTodaysSalesForStats(): Promise<FetchTodaysSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getTodaysSalesWithOverrides(); });
}
export async function fetchTodaysSalesByPopupForStats(): Promise<FetchTodayPopupSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getTodaysPopupSalesWithOverrides(); });
}
export async function fetchTodaysMenuSalesForStats(popupId: number | null): Promise<FetchMenuSalesResponse> {
  const parsed = z.number().int().positive().nullable().safeParse(popupId);
  if (!parsed.success) return { success: false, error: '팝업 ID가 올바르지 않습니다' };
  return wrap(async () => { await requireAdmin(); return getMenuSalesWithOverrides(kstToday(), parsed.data); });
}

// 팝업 하나의 지난 하루 — 합계(정정 반영)·시간대·메뉴를 한 번에. 시간대 출처 규칙은 lib/dayDetail.
async function getPopupDayDetail(popupId: number, date: string): Promise<import('@/types/api').PopupDayDetail> {
  const { start, end } = getKSTDateBounds(date)
  const [dayRows, posHourRes, manualHourly, menu, manualMenuRes] = await Promise.all([
    getPopupDaySales(date, date, popupId),
    supabaseAdmin.rpc('get_todays_hourly_sales_by_popup', { p_start: start, p_end: end }),
    getManualDailyHourlySales(popupId, date, date),
    getMenuSalesWithOverrides(date, popupId),
    supabaseAdmin.from('manual_daily_menu_sales').select('id', { count: 'exact', head: true }).eq('popup_id', popupId).eq('sale_date', date),
  ])
  if (posHourRes.error) throw posHourRes.error
  if (manualMenuRes.error) throw manualMenuRes.error

  const posHourly: DayHourRow[] = ((posHourRes.data ?? []) as Array<{ popup_id: number | string; hour_kst: number | string; total_revenue: number | string; total_orders: number | string }>)
    .filter(r => Number(r.popup_id) === popupId)
    .map(r => ({ hour: Number(r.hour_kst), revenue: Number(r.total_revenue), orders: Number(r.total_orders) }))
  const { source, hourly } = pickDayHourly(
    manualHourly.map(r => ({ hour: r.hour, revenue: r.totalRevenue, orders: r.totalOrders })),
    posHourly,
  )
  const day = dayRows[0]
  const posRevenue = posHourly.reduce((s, h) => s + h.revenue, 0)
  const posOrders = posHourly.reduce((s, h) => s + (h.orders ?? 0), 0)

  return {
    date,
    revenue: day ? Number(day.revenue) : posRevenue,
    orders: day ? Number(day.orders) : posOrders,
    corrected: day?.corrected ?? false,
    posRevenue,
    posOrders,
    hourly,
    hourlySource: source,
    menu: [...menu].sort((a, b) => b.totalQuantity - a.totalQuantity),
    menuCorrected: (manualMenuRes.count ?? 0) > 0,
  }
}

export async function fetchPopupDayDetail(popupId: number, date: string): Promise<ApiResponse<import('@/types/api').PopupDayDetail>> {
  const parsed = z.object({
    popupId: z.number().int().positive(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).safeParse({ popupId, date });
  if (!parsed.success) return { success: false, error: '팝업 또는 날짜가 올바르지 않습니다' };
  return wrap(async () => { await requireAdmin(); return getPopupDayDetail(parsed.data.popupId, parsed.data.date); });
}

// 팝업의 하루 매출 목록 — 팝업 통계(usePopupStats)와 팝업 비교(usePopupComparison)가 같이 쓴다. 우선순위
// (팝업 정정 > 그날 팝업이 하나면 날짜 전체 정정 > POS)는 DB 함수 get_popup_day_sales에 있다 — 달력 팝업 줄과 같은 함수.
async function getPopupDailySales(popupId: number): Promise<DailySalesItem[]> {
  const { data: popup, error } = await supabaseAdmin.from('popup_events').select('start_date, end_date').eq('id', popupId).maybeSingle();
  if (error) throw error;
  if (!popup) throw new Error('팝업을 찾을 수 없습니다.');
  const rows = await getPopupDaySales(popup.start_date, popup.end_date, popupId);
  return rows
    .map(r => ({ date: r.sale_date, revenue: Number(r.revenue), orderCount: Number(r.orders), corrected: r.corrected }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchPopupDailySales(popupId: number): Promise<FetchDailySalesResponse> {
  if (!Number.isInteger(popupId) || popupId <= 0) return { success: false, error: '팝업 ID가 올바르지 않습니다' };
  return wrap(async () => { await requireAdmin(); return getPopupDailySales(popupId); });
}

export async function fetchMenuSalesBreakdown(startISO: string, endISO: string, popupId?: string | null): Promise<FetchMenuSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getMenuSalesByPeriod(startISO, endISO, popupId); });
}
export async function fetchDailySalesByPeriod(startISO: string, endISO: string, popupId?: string | null): Promise<FetchDailySalesResponse> {
  return wrap(async () => { await requireAdmin(); return getDailySalesByPeriod(startISO, endISO, popupId); });
}

export async function saveManualSales(saleDate: string, totalRevenue: number, totalOrders: number, note: string | null): Promise<ApiResponse> {
  const parsed = ManualSalesSchema.safeParse({ saleDate, totalRevenue, totalOrders, note });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  return wrap(async () => { await requireAdmin(); return upsertDailySales(parsed.data.saleDate, parsed.data.totalRevenue, parsed.data.totalOrders, parsed.data.note); });
}

export async function fetchManualSalesForMonth(year: number, month: number): Promise<FetchManualSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getDailySalesForMonth(year, month); });
}
export async function fetchManualSalesForRange(startDate: string, endDate: string, popupId?: number): Promise<FetchManualSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getDailySalesForRange(startDate, endDate, popupId); });
}
export async function savePopupDailySales(popupId: number, saleDate: string, totalRevenue: number, totalOrders: number): Promise<ApiResponse> {
  const parsed = PopupDailySalesSchema.safeParse({ popupId, saleDate, totalRevenue, totalOrders });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  return wrap(async () => { await requireAdmin(); return upsertPopupDailySales(d.popupId, d.saleDate, d.totalRevenue, d.totalOrders); });
}
/** 팝업 하루 정정을 지워 그 팝업의 POS 숫자(또는 날짜 전체 정정)로 되돌린다 */
export async function removePopupDailySales(popupId: number, saleDate: string): Promise<ApiResponse> {
  const parsed = PopupDailySalesSchema.pick({ popupId: true, saleDate: true }).safeParse({ popupId, saleDate });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  return wrap(async () => { await requireAdmin(); return deletePopupDailySales(d.popupId, d.saleDate); });
}
export async function removeManualSales(id: number): Promise<ApiResponse> {
  return wrap(async () => { await requireAdmin(); return deleteDailySales(id); });
}
export async function fetchOrdersByDate(date: string, popupId?: string | null): Promise<ApiResponse<OrderRecordWithItems[]>> {
  return wrap(async () => { await requireAdmin(); return getOrdersByDate(date, popupId); });
}

export async function fetchManualMenuSales(popupId: number): Promise<FetchMenuSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getManualMenuSalesForPopup(popupId); });
}

export async function saveManualMenuSales(popupId: number, entries: Array<{ menuItemId: number; quantity: number }>): Promise<ApiResponse> {
  const parsed = ManualMenuSalesSchema.safeParse({ popupId, entries });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  return wrap(async () => { await requireAdmin(); return upsertManualMenuSales(parsed.data.popupId, parsed.data.entries); });
}

export async function fetchManualDailyMenuSales(popupId: number, saleDate: string): Promise<import('@/types/api').FetchManualDailyMenuSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getManualDailyMenuSales(popupId, saleDate); });
}
export async function fetchManualDailyMenuSalesForRange(popupId: number, startDate: string, endDate: string): Promise<FetchMenuSalesResponse> {
  return wrap(async () => { await requireAdmin(); return getManualDailyMenuSalesAggregate(popupId, startDate, endDate); });
}
export async function saveManualDailyMenuSales(
  popupId: number,
  saleDate: string,
  entries: Array<{ menuItemId: number; quantity: number }>,
): Promise<ApiResponse> {
  const parsed = ManualDailyMenuSalesSchema.safeParse({ popupId, saleDate, entries });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  return wrap(async () => { await requireAdmin(); return upsertManualDailyMenuSales(parsed.data.popupId, parsed.data.saleDate, parsed.data.entries); });
}

export async function fetchManualDailyHourlySales(popupId: number, startDate: string, endDate: string): Promise<ApiResponse<import('@/types/api').ManualDailyHourlyEntry[]>> {
  return wrap(async () => { await requireAdmin(); return getManualDailyHourlySales(popupId, startDate, endDate); });
}
export async function fetchManualHourlySales(popupId: number): Promise<import('@/types/api').FetchManualHourlySalesResponse> {
  return wrap(async () => { await requireAdmin(); return getManualHourlySales(popupId); });
}
export async function saveManualHourlySales(
  popupId: number,
  entries: Array<{ hour: number; totalRevenue: number; totalOrders: number }>,
): Promise<ApiResponse> {
  const parsed = ManualHourlySalesSchema.safeParse({ popupId, entries });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  return wrap(async () => { await requireAdmin(); return upsertManualHourlySales(parsed.data.popupId, parsed.data.entries); });
}

// ── 통계탭 '월별·연도별 매출' — 첫 판매일부터 오늘까지 날짜별 매출 + 팝업별 매출 + 수수료 ──────────
// 묶기(달·해)는 화면이 lib/salesRollup으로 한다 — 탭을 바꿀 때 다시 조회하지 않게 날짜 단위로 한 번에 준다.
export interface SalesHistory {
  days: { date: string; revenue: number; orders: number }[]
  popupDays: { date: string; popupId: number | null; revenue: number }[]
  fees: { id: number; fee: number | null }[]
}

export async function fetchSalesHistory(): Promise<ApiResponse<SalesHistory>> {
  return wrap(async () => {
    await requireAdmin()
    // 누적 총매출(get_lifetime_sales_totals)과 같은 시작점 — 첫 팝업 시작일. 그 전 판매(오픈 전 테스트)는 세지 않는다
    const { data: firstPopup, error: firstErr } = await supabaseAdmin
      .from('popup_events').select('start_date').order('start_date').limit(1).maybeSingle()
    if (firstErr) throw firstErr
    const start = (firstPopup?.start_date as string | undefined) ?? '2000-01-01'
    const end = kstToday()
    // rpc도 PostgREST 최대 1,000행에 걸린다 — 날짜·팝업이 쌓이면 넘으므로 끝까지 나눠 읽는다
    const [dayRows, popupRows, popupsRes] = await Promise.all([
      selectAllRows<{ sale_date: string; revenue: number | string; orders: number | string }>((a, b) =>
        supabaseAdmin.rpc('get_day_sales', { p_start: start, p_end: end }).order('sale_date').range(a, b) as never),
      selectAllRows<PopupDayRow>((a, b) =>
        supabaseAdmin.rpc('get_popup_day_sales', { p_start: start, p_end: end }).order('sale_date').order('popup_key').range(a, b) as never),
      supabaseAdmin.from('popup_events').select('id, fee_percent'),
    ])
    if (popupsRes.error) throw popupsRes.error
    return {
      days: dayRows.map(r => ({ date: r.sale_date, revenue: Number(r.revenue), orders: Number(r.orders) })),
      // popup_key -1 = 팝업 없는 주문 — 실제 팝업 id만 팝업으로 본다
      popupDays: popupRows.map(r => ({ date: r.sale_date, popupId: r.popup_key > 0 ? r.popup_key : null, revenue: Number(r.revenue) })),
      fees: (popupsRes.data ?? []).map(p => ({ id: p.id as number, fee: p.fee_percent == null ? null : Number(p.fee_percent) })),
    }
  })
}
