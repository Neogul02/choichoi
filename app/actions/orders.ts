'use server';

import { selectAllRows, dedupeById, PAGE_SIZE } from '@/lib/selectAllRows'
import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { z } from 'zod';
import { wrap, extractErrorMessage, requireAdmin, requireAuth, isNextInternalControlFlowError } from './_base';
import { getKSTDateBounds, kstToday } from '@/lib/date';
import { getPopupDaySales } from '@/lib/popupDaySales';
import { getMenuSalesByPeriod } from '@/lib/menuSales';
import { isAcceptablePaidAt } from '@/lib/orderQueue';
import { withinCancelWindow } from '@/lib/orderCancel';
import type { OrderItemInput } from '@/lib/supabase';
import type { Order } from '@/types/database';
import type {
  ApiResponse,
  SaveOrderResponse,
  FetchTodaysSalesResponse,
  FetchTodayPopupSalesResponse,
  FetchMenuSalesResponse,
  FetchOrdersResponse,
  FetchOrdersWithItemsResponse,
  TodaysSales,
  TodayPopupSales,
  OrderRecord,
  OrderRecordWithItems,
} from '@/types/api';

const SaveOrderSchema = z.object({
  items: z.array(z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    price: z.number().int().refine((v) => v !== 0, '가격은 0이 될 수 없습니다'),
    count: z.number().int().positive(),
  })).min(1, '주문 항목이 없습니다'),
  totalPrice: z.number().int().min(0, '총 금액이 올바르지 않습니다'),
  requestId: z.string().uuid().optional(),
});

/**
 * 주문 저장 + 오늘 합계를 함께 돌려준다. 합계는 orders만 보므로 주문 행이 생긴 뒤 order_items 삽입과
 * 동시에 조회한다(결제마다 DB 왕복 1회 절약).
 * 합계 조회만 실패하면 sales는 null — 이미 저장된 주문을 실패로 알리면 '다시 시도'가 중복으로 처리돼 알림이 빠진다.
 * sales는 POS 합계(주문 번호·알림), screenSales는 전산 정정을 덮은 값(POS 배너)이다.
 * requestId가 이미 저장된 주문이면(응답만 잃고 '다시 시도') 새로 넣지 않고 그 주문을 돌려준다.
 */
async function createOrder(
  items: OrderItemInput[],
  totalPrice: number,
  cashierName?: string,
  popupId?: string | number | null,
  requestId?: string,
  paidAt?: string,
): Promise<{ order: Order; sales: TodaysSales | null; screenSales: TodaysSales | null; duplicate?: boolean }> {
  const { data: order, error: orderError } = await supabaseAdmin
    .from('orders')
    .insert([
      {
        total_price: totalPrice,
        payment_method: 'cash',
        payment_status: 'completed',
        cashier_name: cashierName ?? null,
        popup_id: popupId && popupId !== '0' ? Number(popupId) : null,
        client_request_id: requestId ?? null,
        // 인터넷이 끊긴 동안 받은 결제 — 저장한 때가 아니라 결제한 때로 매출이 잡혀야 한다(lib/orderQueue)
        ...(paidAt ? { created_at: paidAt } : {}),
      },
    ])
    .select()
    .single()

  if (orderError) {
    if (orderError.code === '23505' && requestId) {
      const { data: existing, error: findError } = await supabaseAdmin
        .from('orders')
        .select()
        .eq('client_request_id', requestId)
        .maybeSingle()
      if (findError) throw findError
      if (existing) return { order: existing as Order, ...(await getSalesAfterSave(popupId)), duplicate: true }
    }
    throw orderError
  }

  const orderItems = items
    .filter((item) => item.count > 0)
    .map((item) => ({
      order_id: order.id,
      menu_item_id: item.id,
      quantity: item.count,
      unit_price: item.price,
      subtotal: item.price * item.count,
    }))

  const [{ error: itemsError }, salesAfter] = await Promise.all([
    orderItems.length > 0
      ? supabaseAdmin.from('order_items').insert(orderItems)
      : Promise.resolve({ error: null }),
    getSalesAfterSave(popupId),
  ])
  if (itemsError) {
    // orders와 order_items 삽입이 한 트랜잭션이 아니라, 여기서 실패하면 항목 없는 유령 주문이
    // 매출 집계에 남는다 — 실패로 보고하기 전에 방금 만든 주문 행을 정리한다 (best-effort)
    await supabaseAdmin.from('orders').delete().eq('id', order.id)
    throw itemsError
  }

  return { order: order as Order, ...salesAfter }
}

async function getSalesAfterSave(popupId?: string | number | null): Promise<{ sales: TodaysSales | null; screenSales: TodaysSales | null }> {
  // 정정 조회만 실패하면 screenSales만 비운다 — 화면이 다시 조회한다(POS 값을 정산 매출인 척 보여주지 않는다)
  const [sales, correction] = await Promise.all([
    getTodaysSales(popupId).catch(logSalesError),
    getTodaysCorrection(popupId).catch((err) => { logSalesError(err); return undefined }),
  ])
  return { sales, screenSales: correction === undefined ? null : correction ?? sales }
}

function logSalesError(err: unknown): null {
  console.error('[saveOrder] 오늘 합계 조회 실패(주문은 저장됨):', extractErrorMessage(err))
  return null
}

async function deleteOrder(id: number): Promise<void> {
  const { error: itemsError } = await supabaseAdmin
    .from('order_items')
    .delete()
    .eq('order_id', id)
  if (itemsError) throw itemsError
  const { error: orderError } = await supabaseAdmin
    .from('orders')
    .delete()
    .eq('id', id)
  if (orderError) throw orderError
}

async function getTodaysSales(popupId?: string | number | null): Promise<TodaysSales> {
  const { start, end } = getKSTDateBounds()
  // 결제 완료마다 호출되는 핫패스라 당일 주문 전체 행을 끌어와 JS에서 합산하는 대신
  // DB 집계 RPC(get_todays_sales_totals)로 단일 행만 받는다 — 주문이 쌓일수록 커지던 payload가 고정된다.
  const { data, error } = await supabaseAdmin.rpc('get_todays_sales_totals', {
    p_start: start,
    p_end: end,
    p_popup_id: popupId && popupId !== '0' ? Number(popupId) : null,
  })
  if (error) throw error

  const row = data?.[0] as { total_revenue: number | string; total_orders: number | string } | undefined
  return {
    totalOrders: Number(row?.total_orders ?? 0),
    totalRevenue: Number(row?.total_revenue ?? 0),
  }
}

/** 오늘 이 팝업에 입력한 전산(정산) 매출 — 없으면 null. 팝업을 고르지 않은 POS(전체)는 정정하지 않는다 */
async function getTodaysCorrection(popupId?: string | number | null): Promise<TodaysSales | null> {
  if (!popupId || popupId === '0') return null
  const today = kstToday()
  const row = (await getPopupDaySales(today, today, Number(popupId))).find((r) => r.corrected)
  return row ? { totalRevenue: Number(row.revenue), totalOrders: Number(row.orders), corrected: true } : null
}

/** POS 화면의 오늘 매출 — 전산 매출을 입력한 날은 그 값, 아니면 POS 합계 */
async function getTodaysSalesForScreen(popupId?: string | number | null): Promise<TodaysSales> {
  const [sales, correction] = await Promise.all([getTodaysSales(popupId), getTodaysCorrection(popupId)])
  return correction ?? sales
}

/**
 * 주어진 구간의 팝업 × KST 시각별 매출. 오늘·어제 모두 이 함수를 쓴다 —
 * 어제 곡선을 따로 집계하면 시간대 분해 규칙이 둘로 갈려 같은 화면의 두 선이 다른 기준을 쓴다.
 * (RPC 이름은 get_todays_… 지만 구간을 인자로 받는다.)
 */
async function getHourlySalesByPopup(start: string, end: string): Promise<TodayPopupSales[]> {
  // 팝업 × 시각 단위 행을 받아 팝업별로 접는다 — 합계도 이 행들에서 파생시켜
  // 곡선과 범례 숫자가 서로 다른 출처에서 나오는 일이 없게 한다.
  const { data, error } = await supabaseAdmin.rpc('get_todays_hourly_sales_by_popup', {
    p_start: start,
    p_end: end,
  })
  if (error) throw error

  const byPopup = new Map<number, TodayPopupSales>()
  for (const r of (data ?? []) as Array<{
    popup_id: number | string
    popup_name: string
    hour_kst: number | string
    total_revenue: number | string
    total_orders: number | string
  }>) {
    const id = Number(r.popup_id)
    let entry = byPopup.get(id)
    if (!entry) {
      entry = { popupId: id, popupName: r.popup_name, totalRevenue: 0, totalOrders: 0, hourly: [] }
      byPopup.set(id, entry)
    }
    const revenue = Number(r.total_revenue)
    entry.totalRevenue += revenue
    entry.totalOrders += Number(r.total_orders)
    entry.hourly.push({ hour: Number(r.hour_kst), revenue })
  }

  for (const entry of byPopup.values()) entry.hourly.sort((a, b) => a.hour - b.hour)
  return [...byPopup.values()].sort((a, b) => b.totalRevenue - a.totalRevenue)
}

async function getTodaysSalesByPopup(): Promise<TodayPopupSales[]> {
  const { start, end } = getKSTDateBounds()
  return getHourlySalesByPopup(start, end)
}

async function getTodaysOrderList(popupId?: string | number | null): Promise<OrderRecord[]> {
  const { start, end } = getKSTDateBounds()
  let query = supabaseAdmin
    .from('orders')
    .select('id,total_price,created_at,payment_status,cashier_name,is_prepared,popup_events(name)')
    .gte('created_at', start)
    .lte('created_at', end)
    .order('id', { ascending: false })

  if (popupId && popupId !== '0') query = query.eq('popup_id', Number(popupId))

  const data = dedupeById(await selectAllRows((from, to) => query.range(from, to)))
  return data.map((order) => ({
    ...order,
    popup_name: (order.popup_events as unknown as { name: string } | null)?.name ?? null,
  })) as unknown as OrderRecord[]
}

async function getTodaysOrderListWithItems(
  limit?: number,
  popupId?: string | number | null,
): Promise<OrderRecordWithItems[]> {
  const { start, end } = getKSTDateBounds()
  let query = supabaseAdmin
    .from('orders')
    .select(
      'id, total_price, created_at, payment_status, cashier_name, is_prepared, popup_events(name), order_items(menu_item_id, quantity, subtotal, menu_items(name))',
    )
    .gte('created_at', start)
    .lte('created_at', end)
    .order('id', { ascending: false })

  if (popupId && popupId !== '0') query = query.eq('popup_id', Number(popupId))

  // limit이 있으면(최근 N건) 한 번에, 없으면 하루치 전부를 1000행씩 나눠 읽는다
  const data = limit != null && limit <= PAGE_SIZE
    ? await (async () => { const { data, error } = await query.limit(limit); if (error) throw error; return data ?? [] })()
    : dedupeById(await selectAllRows((from, to) => query.range(from, to)))

  return data.map((order) => {
    const rawItems = (order.order_items ?? []) as unknown as Array<{
      menu_item_id: number
      quantity: number
      subtotal: number
      menu_items: { name: string } | null
    }>
    return {
      id: order.id as number,
      total_price: Number(order.total_price),
      created_at: order.created_at as string,
      payment_status: order.payment_status as string,
      cashier_name: (order.cashier_name as string | null) ?? null,
      is_prepared: (order.is_prepared as boolean) ?? false,
      popup_name: (order.popup_events as unknown as { name: string } | null)?.name ?? null,
      items: rawItems.map((item) => ({
        menu_item_id: item.menu_item_id,
        name: item.menu_items?.name ?? '알 수 없음',
        quantity: item.quantity,
        subtotal: Number(item.subtotal),
      })),
    }
  })
}

async function getOrdersByPeriod(
  startISO: string,
  endISO: string,
  popupId?: string | number | null,
): Promise<Array<{ created_at: string; total_price: number }>> {
  const PAGE_SIZE = 1000
  const MAX_ROWS = 10000
  const result: Array<{ created_at: string; total_price: number }> = []

  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    let query = supabaseAdmin
      .from('orders')
      .select('created_at, total_price')
      .gte('created_at', startISO)
      .lte('created_at', endISO)
      .order('created_at', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)

    if (popupId && popupId !== '0') query = query.eq('popup_id', Number(popupId))

    const { data, error } = await query

    if (error) throw error
    if (!data || data.length === 0) break
    result.push(
      ...data.map((o) => ({
        created_at: o.created_at as string,
        total_price: Number(o.total_price),
      })),
    )
    if (data.length < PAGE_SIZE) break
  }

  return result
}

/** 주문 완료 알림에만 쓰이는 팝업 이름 조회 — 단일 호출부라 비공개로 둔다 */
async function getPopupEventName(popupId: number): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('popup_events')
    .select('name')
    .eq('id', popupId)
    .maybeSingle()
  if (error) throw error
  return data?.name ?? null
}

export async function saveOrder(items: OrderItemInput[], totalPrice: number, cashierName?: string, popupId?: string | null, requestId?: string, paidAt?: string): Promise<SaveOrderResponse> {
  const parsed = SaveOrderSchema.safeParse({ items, totalPrice, requestId });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  if (paidAt != null && !isAcceptablePaidAt(paidAt, Date.now())) return { success: false, error: '결제 시각이 7일보다 오래됐거나 기기 시계가 맞지 않아요' };
  // 로그인 없이 부를 수 있으면 누구나 가짜 주문으로 매출·재고·Discord 알림을 오염시킬 수 있다
  try {
    await requireAuth();
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err;
    return { success: false, error: extractErrorMessage(err) };
  }

  try {
    // 메뉴 재고 차감은 2026-11 재고 기능을 없애며 뺐다(팝업별 판매 on/off로 대체) — 결제마다 쓰기 1회 절약
    const { order, sales, screenSales, duplicate } = await createOrder(items, totalPrice, cashierName, popupId, requestId, paidAt);

    // 주문 완료 알림 — 응답 반환 후 실행 (서버리스에서도 완료가 보장됨)
    // '다시 시도'로 이미 저장된 주문을 돌려받은 경우는 알림도 이미 갔다 — 두 번 보내지 않는다
    if (!duplicate) after(async () => {
      try {
        const { start, end } = getKSTDateBounds();
        // 부가 정보 조회가 실패해도 알림은 보낸다 — 못 읽은 칸만 비운다
        const [popupName, menuToday, today] = await Promise.all([
          popupId && popupId !== '0' ? getPopupEventName(Number(popupId)).catch(() => '팝업 이름 확인 실패') : null,
          getMenuSalesByPeriod(start, end, popupId).catch(() => []),
          sales ?? getTodaysSales(popupId).catch(() => null),
        ]);
        const { notifyDiscord } = await import('@/lib/discord');
        const won = (n: number) => `₩${n.toLocaleString('ko-KR')}`;
        const count = items.reduce((s, i) => s + i.count, 0);
        await notifyDiscord('order', paidAt ? `🧾 늦게 저장된 주문 · ${new Date(paidAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 결제` : today ? `🧾 오늘 ${today.totalOrders}번째 주문` : '🧾 새 주문', `**${popupName ?? '팝업 미지정'}** · ${won(totalPrice)} (${count}개)`, [
          { name: '주문 내역', value: items.map((i) => `${i.name} ×${i.count}  ${won(i.price * i.count)}`).join('\n') },
          { name: '캐셔', value: cashierName || '-', inline: true },
          { name: '오늘 누적', value: today ? `${won(today.totalRevenue)} · ${today.totalOrders}건` : '-', inline: true },
          { name: '오늘 메뉴별 판매', value: [...menuToday].sort((a, b) => b.totalQuantity - a.totalQuantity).map((m) => `${m.name} ${m.totalQuantity}개`).join(', ') || '-' },
        ], '/stats');
      } catch (err) {
        console.error('[saveOrder] 주문 알림 실패:', extractErrorMessage(err));
      }
    });

    return { success: true, orderId: order.id, dailyOrderNumber: sales?.totalOrders, sales: screenSales ?? undefined };
  } catch (error) {
    const msg = extractErrorMessage(error);
    console.error('[saveOrder] Critical failure:', msg);
    // 원본 DB/Postgres 오류 문구는 캐셔에게 그대로 노출하지 않고 Discord로만 보고 — 응답은 막지 않는다
    after(() => import('@/lib/error-report').then((m) => m.reportError('주문 저장 실패', msg)).catch(() => {}));
    return { success: false, error: '결제 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.' };
  }
}

// 매출·주문·캐셔 이름이 담긴 조회는 전부 로그인을 요구한다 — 'use server' export는 공개 엔드포인트다
export async function fetchTodaysSales(popupId?: string | null): Promise<FetchTodaysSalesResponse> { return wrap(async () => { await requireAuth(); return getTodaysSalesForScreen(popupId); }); }
export async function fetchTodaysOrders(popupId?: string | null): Promise<FetchOrdersResponse> { return wrap(async () => { await requireAuth(); return getTodaysOrderList(popupId); }); }
/** 오늘 매출이 난 팝업별 집계 — POS 매출 배틀. 자기 팝업 밖 숫자를 돌려주므로 로그인은 요구한다 */
export async function fetchTodaysSalesByPopup(): Promise<FetchTodayPopupSalesResponse> {
  return wrap(async () => { await requireAuth(); return getTodaysSalesByPopup(); });
}
/** 임의 구간(통계탭 '오늘 현황'의 어제 비교 곡선)의 팝업별 시간대 매출 — 오늘과 같은 게이트 */
export async function fetchHourlySalesByPopup(startISO: string, endISO: string): Promise<FetchTodayPopupSalesResponse> {
  return wrap(async () => { await requireAuth(); return getHourlySalesByPopup(startISO, endISO); });
}
/**
 * 오늘 품목별 판매 — POS '오늘 현황' 칸. 통계탭의 fetchMenuSalesBreakdown은 임의 구간을 받는
 * admin 전용이라 캐셔가 못 쓴다. 여기선 구간을 서버가 오늘로 고정해 범위를 좁히고 로그인만 요구한다.
 */
export async function fetchTodaysMenuSales(popupId?: string | null): Promise<FetchMenuSalesResponse> {
  return wrap(async () => {
    await requireAuth();
    const { start, end } = getKSTDateBounds();
    return getMenuSalesByPeriod(start, end, popupId);
  });
}
export async function fetchTodaysOrdersWithItems(limit?: number, popupId?: string | null): Promise<FetchOrdersWithItemsResponse> { return wrap(async () => { await requireAuth(); return getTodaysOrderListWithItems(limit, popupId); }); }
// /stats(admin 전용) 시간대별 매출 화면에서만 쓰는 조회 — 다른 orders.ts 함수와 달리 여기만 admin 게이트가 필요
export async function fetchOrdersByPeriod(startISO: string, endISO: string, popupId?: string | null): Promise<ApiResponse<Array<{ created_at: string; total_price: number }>>> {
  return wrap(async () => { await requireAdmin(); return getOrdersByPeriod(startISO, endISO, popupId); });
}
export async function removeOrder(id: number): Promise<ApiResponse> {
  try {
    await requireAdmin()
  } catch (err) {
    if (isNextInternalControlFlowError(err)) throw err
    return { success: false, error: extractErrorMessage(err) }
  }
  return wrap(() => deleteOrder(id))
}

/**
 * POS 직전 결제 취소 — 캐셔가 잘못 친 결제를 결제 후 5분 안에 되돌린다(관리자는 시간 제한 없이 통계에서 지운다).
 * 같은 팝업 주문만 지울 수 있고, 지우면 Discord로 알린다. 응답으로 새 오늘 합계를 돌려준다.
 */
export async function cancelRecentOrder(orderId: number, popupId?: string | null): Promise<ApiResponse<TodaysSales>> {
  return wrap(async () => {
    const user = await requireAuth();
    const expected = (message: string) => Object.assign(new Error(message), { expected: true });
    if (!Number.isInteger(orderId) || orderId <= 0) throw expected('주문을 찾을 수 없어요.');
    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select('id, created_at, total_price, cashier_name, popup_id')
      .eq('id', orderId)
      .maybeSingle();
    if (error) throw error;
    if (!order) throw expected('이미 취소된 주문이에요.');
    const samePopup = String(order.popup_id ?? '0') === String(popupId && popupId !== '0' ? popupId : '0');
    if (!samePopup) throw expected('다른 팝업 주문은 취소할 수 없어요.');
    if (user.role !== 'admin' && !withinCancelWindow(order.created_at, Date.now())) {
      throw expected('결제 후 5분이 지나 취소할 수 없어요. 관리자에게 요청해 주세요.');
    }
    await deleteOrder(orderId);
    // 이미 지운 뒤라 정정 조회가 실패해도 취소는 성공으로 알린다
    const [sales, correction] = await Promise.all([getTodaysSales(popupId), getTodaysCorrection(popupId).catch(() => null)]);
    after(async () => {
      try {
        const popupName = order.popup_id ? await getPopupEventName(Number(order.popup_id)) : null;
        const { notifyDiscord } = await import('@/lib/discord');
        await notifyDiscord('delete', '↩️ 결제 취소', `**${popupName ?? '팝업 미지정'}** · ₩${Number(order.total_price).toLocaleString('ko-KR')} 결제를 POS에서 취소했어요.`, [
          { name: '결제한 캐셔', value: order.cashier_name || '-', inline: true },
          { name: '오늘 누적', value: `₩${sales.totalRevenue.toLocaleString('ko-KR')} · ${sales.totalOrders}건`, inline: true },
        ], '/stats');
      } catch { /* 알림 실패는 무시 */ }
    });
    return correction ?? sales;
  });
}
