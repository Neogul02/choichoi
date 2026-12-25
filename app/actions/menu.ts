'use server';

import { after } from 'next/server';
import { z } from 'zod';
import { wrap, requireAdmin } from './_base';
import { notifyDiscord } from '@/lib/discord';
import { supabaseAdmin } from '@/lib/supabase-admin-client';
import { getPopupMenuPrices } from '@/lib/menuSales';
import { popupMenuPrice } from '@/lib/popupMenuPrice';
import type { ApiResponse, FetchMenuItemsResponse } from '@/types/api';
import type { MenuItem } from '@/types/database';

// 메뉴 이모지는 화면 어디에도 쓰지 않아 입력을 없앴다 — menu_items.emoji 열은 옛 값 보존용으로 남겨 두고 더는 쓰지 않는다
const MenuItemSchema = z.object({
  name: z.string().min(1, '메뉴 이름을 입력해주세요').max(20, '메뉴 이름은 20자 이하여야 합니다'),
  price: z.number().int().refine((v) => v !== 0, '가격은 0이 될 수 없습니다'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, '올바른 색상 코드를 입력해주세요'),
});

/** 한 팝업에서만 다르게 받는 가격 — price가 null이면 지우고 기본 가격으로 되돌린다 */
const PopupPriceSchema = z.object({
  popupId: z.number().int().positive(),
  price: z.number().int().refine((v) => v !== 0, '가격은 0이 될 수 없습니다').nullable(),
});
type PopupPriceInput = z.infer<typeof PopupPriceSchema>;

/** 그 팝업에서 팔지 않는 메뉴 id — popup_menu_hidden(행이 없으면 판매) */
async function getHiddenMenuIds(popupId: number): Promise<Set<number>> {
  const { data, error } = await supabaseAdmin.from('popup_menu_hidden').select('menu_item_id').eq('popup_id', popupId)
  if (error) throw error
  return new Set((data ?? []).map(r => r.menu_item_id as number))
}

/**
 * 판매 중인 메뉴 — popupId를 주면 가격은 그 팝업 가격이고, 그 팝업에서 끈 메뉴는 뺀다(POS·고객 디스플레이).
 * includeHidden이면 끈 메뉴도 남긴다(지난 판매를 수기로 넣는 화면).
 */
async function getMenuItems(popupId: number | null, includeHidden: boolean): Promise<MenuItem[]> {
  const [{ data, error }, hidden, prices] = await Promise.all([
    supabaseAdmin
      .from('menu_items')
      .select('*')
      .eq('is_active', true)
      .order('display_order', { ascending: true }),
    popupId && !includeHidden ? getHiddenMenuIds(popupId) : Promise.resolve(new Set<number>()),
    getPopupMenuPrices(popupId ? [popupId] : []),
  ])

  if (error) throw error
  const items = (data ?? []).filter(m => !hidden.has(m.id))
  return popupId ? items.map(m => ({ ...m, price: popupMenuPrice(prices, popupId, m) })) : items
}

async function getAllMenuItems(): Promise<MenuItem[]> {
  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .select('*')
    .order('display_order', { ascending: true })

  if (error) throw error
  return data ?? []
}

async function addMenuItem(name: string, price: number, color: string): Promise<MenuItem> {
  const { data: lastItem, error: lastItemError } = await supabaseAdmin
    .from('menu_items')
    .select('display_order')
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lastItemError) throw lastItemError

  const nextDisplayOrder = ((lastItem?.display_order as number) || 0) + 1

  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .insert([
      {
        name,
        price,
        color,
        stock: 999,
        is_active: true,
        display_order: nextDisplayOrder,
      },
    ])
    .select()
    .single()

  if (error) throw error
  return data as MenuItem
}

async function savePopupMenuPrice(menuItemId: number, { popupId, price }: PopupPriceInput): Promise<void> {
  const { error } = price == null
    ? await supabaseAdmin.from('popup_menu_prices').delete().eq('popup_id', popupId).eq('menu_item_id', menuItemId)
    : await supabaseAdmin.from('popup_menu_prices').upsert(
        { popup_id: popupId, menu_item_id: menuItemId, price, updated_at: new Date().toISOString() },
        { onConflict: 'popup_id,menu_item_id' },
      )
  if (error) throw error
}

async function updateMenuItem(id: number, name: string, price: number, color: string): Promise<MenuItem> {
  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .update({ name, price, color, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data as MenuItem
}

async function deleteMenuItem(id: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from('menu_items')
    .update({ is_active: false })
    .eq('id', id)
  if (error) throw error
}

async function updateMenuOrder(orderedIds: number[]): Promise<void> {
  const updates = orderedIds.map((id, index) =>
    supabaseAdmin
      .from('menu_items')
      .update({
        display_order: index + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id),
  )

  const results = await Promise.all(updates)
  const failed = results.find((result) => result.error)
  if (failed?.error) throw failed.error
}


// fetchMenuItems는 /pos·고객 디스플레이와 공유돼 인증 게이트를 두지 않는다 — 나머지는 /settings(admin 전용) 전용
export async function fetchMenuItems(popupId?: string | number | null, includeHidden = false): Promise<FetchMenuItemsResponse> {
  const id = Number(popupId)
  return wrap(() => getMenuItems(Number.isInteger(id) && id > 0 ? id : null, includeHidden === true));
}

/** 팝업별로 끈 메뉴 전체 — 설정 > 메뉴의 팝업별 판매 칩 */
export async function fetchPopupMenuHidden(): Promise<ApiResponse<{ popupId: number; menuItemId: number }[]>> {
  return wrap(async () => {
    await requireAdmin();
    const { data, error } = await supabaseAdmin.from('popup_menu_hidden').select('popup_id, menu_item_id');
    if (error) throw error;
    return (data ?? []).map(r => ({ popupId: r.popup_id as number, menuItemId: r.menu_item_id as number }));
  });
}

/** 팝업별로 따로 정한 가격 전체 — 설정 > 메뉴 */
export async function fetchPopupMenuPrices(): Promise<ApiResponse<{ popupId: number; menuItemId: number; price: number }[]>> {
  return wrap(async () => {
    await requireAdmin();
    const { data, error } = await supabaseAdmin.from('popup_menu_prices').select('popup_id, menu_item_id, price');
    if (error) throw error;
    return (data ?? []).map(r => ({ popupId: r.popup_id as number, menuItemId: r.menu_item_id as number, price: Number(r.price) }));
  });
}

/** 한 팝업에서 그 메뉴를 팔지/말지 — 끄면 그 팝업 POS·고객 디스플레이에서 사라진다 */
export async function setPopupMenuSelling(popupId: number, menuItemId: number, selling: boolean): Promise<ApiResponse> {
  const parsed = z.object({ popupId: z.number().int().positive(), menuItemId: z.number().int().positive(), selling: z.boolean() })
    .safeParse({ popupId, menuItemId, selling });
  if (!parsed.success) return { success: false, error: '잘못된 요청입니다' };
  return wrap(async () => {
    await requireAdmin();
    const { error } = selling
      ? await supabaseAdmin.from('popup_menu_hidden').delete().eq('popup_id', popupId).eq('menu_item_id', menuItemId)
      : await supabaseAdmin.from('popup_menu_hidden').upsert({ popup_id: popupId, menu_item_id: menuItemId }, { onConflict: 'popup_id,menu_item_id', ignoreDuplicates: true });
    if (error) throw error;
  });
}
export async function getAllMenu(): Promise<FetchMenuItemsResponse> { return wrap(async () => { await requireAdmin(); return getAllMenuItems(); }); }

export async function createNewMenuItem(name: string, price: number, color: string): Promise<ApiResponse<MenuItem>> {
  const parsed = MenuItemSchema.safeParse({ name, price, color });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const result = await wrap(async () => { await requireAdmin(); return addMenuItem(parsed.data.name, parsed.data.price, parsed.data.color); });
  return result;
}

/** popupPrice를 주면 그 팝업 가격도 같이 저장한다. 돌려주는 메뉴의 price는 기본 가격이다 */
export async function editMenuItem(id: number, name: string, price: number, color: string, popupPrice?: PopupPriceInput): Promise<ApiResponse<MenuItem>> {
  const parsed = MenuItemSchema.safeParse({ name, price, color });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message };
  const parsedPopup = PopupPriceSchema.optional().safeParse(popupPrice);
  if (!parsedPopup.success) return { success: false, error: parsedPopup.error.issues[0].message };
  return wrap(async () => {
    await requireAdmin();
    // 팝업 가격을 먼저 쓴다 — 열려 있는 POS는 menu_items UPDATE를 받고 메뉴를 다시 읽으므로, 그때 새 가격이 이미 있어야 한다
    if (parsedPopup.data) await savePopupMenuPrice(id, parsedPopup.data);
    return updateMenuItem(id, parsed.data.name, parsed.data.price, parsed.data.color);
  });
}

export async function removeMenuItem(id: number): Promise<ApiResponse> {
  const result = await wrap(async () => { await requireAdmin(); return deleteMenuItem(id); });
  return result;
}



export async function reorderMenuItems(orderedIds: number[]): Promise<ApiResponse> {
  const parsed = z.array(z.number().int().positive()).min(1).safeParse(orderedIds);
  if (!parsed.success) return { success: false, error: '올바르지 않은 메뉴 순서입니다' };
  const result = await wrap(async () => { await requireAdmin(); return updateMenuOrder(parsed.data); });
  if (result.success) after(() => notifyDiscord('reorder', '↕️ 메뉴 순서 변경', `${orderedIds.length}개 메뉴 순서 조정`));
  return result;
}
