'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '@/components/ConfirmDialog';
import { ListSkeleton } from '@/components/Skeleton';
import { Group, Row, FieldRow, Switch } from '@/components/ios';
import {
  getAllMenu, createNewMenuItem, editMenuItem, removeMenuItem, reorderMenuItems, fetchPopupMenuHidden, fetchPopupMenuPrices, setPopupMenuSelling,
} from '@/app/actions/menu';
import { fetchPopupEvents } from '@/app/actions/schedule';
import { kstToday } from '@/lib/date';
import { openMenuNotifier } from '@/lib/menuBroadcast';
import { popupMenuPrice, popupPriceKey } from '@/lib/popupMenuPrice';
import { getShortcutBadgeColors } from '@/lib/utils';
import type { MenuItem, PopupEvent } from '@/types/database';
import SettingsSheet, { SheetAction, sheetInputCls } from './SettingsSheet';

const COLOR_PALETTE: { name: string; value: string }[] = [
  { name: '빨강', value: '#E53935' },
  { name: '다홍', value: '#F4511E' },
  { name: '주황', value: '#FB8C00' },
  { name: '노랑', value: '#FDD835' },
  { name: '연두', value: '#C0CA33' },
  { name: '초록', value: '#7CB342' },
  { name: '진초록', value: '#2E7D32' },
  { name: '민트', value: '#26A69A' },
  { name: '하늘', value: '#00ACC1' },
  { name: '파랑', value: '#1E88E5' },
  { name: '남색', value: '#3949AB' },
  { name: '보라', value: '#8E24AA' },
  { name: '분홍', value: '#EC407A' },
  { name: '갈색', value: '#8D6E63' },
  { name: '베이지', value: '#D7B98E' },
  { name: '회색', value: '#78909C' },
  { name: '검정', value: '#37474F' },
];

/** POS 단축키는 1~9번까지 — 목록 순서가 곧 POS 카드 순서·단축키 번호다 */
const SHORTCUT_MAX = 9;

/** popupPrice는 고른 팝업에서만 받는 가격 — 비우면 기본 가격(price)으로 판다 */
type Draft = { name: string; price: string; popupPrice: string; color: string; isDiscount: boolean };
const EMPTY_DRAFT: Draft = { name: '', price: '', popupPrice: '', color: COLOR_PALETTE[0].value, isDiscount: false };

/** 시트 상태 — 새로 만들기 / 기존 메뉴 고치기 */
type SheetState = { mode: 'create' } | { mode: 'edit'; item: MenuItem };

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const priceLabel = (n: number) => (n < 0 ? `${won(-n)} 할인` : won(n));

/**
 * 목록 맨 앞 둥근 표 — POS 카드 오른쪽 위 단축키 배지와 같은 모양·색이라, 여기서 순서를 바꾸면
 * POS에서 몇 번 키가 되는지 바로 보인다. 10번째부터는 단축키가 없어 색 점만 찍는다.
 */
function ShortcutBadge({ color, index }: { color: string; index: number }) {
  if (index >= SHORTCUT_MAX) {
    return (
      <span aria-hidden className="flex h-[30px] w-[30px] shrink-0 items-center justify-center">
        <span className="h-3 w-3 rounded-full border-2 border-black/10" style={{ backgroundColor: color }} />
      </span>
    );
  }
  return (
    <span
      aria-label={`POS 단축키 ${index + 1}번`}
      className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-black/15 text-[15px] font-black tabular-nums shadow-[0_1px_3px_rgba(0,0,0,0.14)]"
      style={getShortcutBadgeColors(color)}
    >
      {index + 1}
    </span>
  );
}

/** 서버(settings/page.tsx)가 메뉴와 함께 받아 온 팝업별 판매·가격 */
export interface InitialSelling {
  popups: Awaited<ReturnType<typeof fetchPopupEvents>>;
  hidden: Awaited<ReturnType<typeof fetchPopupMenuHidden>>;
  prices: Awaited<ReturnType<typeof fetchPopupMenuPrices>>;
  /** 지금 로그인한 근무지 — 판매 중인 팝업이면 그 팝업부터 보여준다 */
  currentPopupId: number | null;
}

const sellablePopups = (all: PopupEvent[]) => {
  const today = kstToday();
  return all.filter(p => p.is_active && p.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
};

export default function MenuManagementSection({ initialMenuItems, initialSelling }: { initialMenuItems: MenuItem[] | null; initialSelling: InitialSelling }) {
  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenuItems ?? []);
  const [isLoading, setIsLoading] = useState(initialMenuItems == null);

  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);

  // 드래그(마우스: HTML5 드래그 / 폰: 손잡이 터치)
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  // 팝업별 판매 — 진행 중·예정 팝업 하나를 골라 그 팝업 기준 스위치 한 열만 보여준다(끈 것만 popup_menu_hidden에 기록)
  const [sellPopups] = useState<PopupEvent[]>(() => sellablePopups(initialSelling.popups.data ?? []));
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set((initialSelling.hidden.data ?? []).map(h => `${h.popupId}|${h.menuItemId}`)));
  // 팝업별로 따로 정한 가격(popup_menu_prices) — 못 읽었으면 null이고, 있는 값을 모르고 지우지 않게 입력칸을 숨긴다
  const [popupPrices, setPopupPrices] = useState<Map<string, number> | null>(() => (
    initialSelling.prices.success ? new Map((initialSelling.prices.data ?? []).map(p => [popupPriceKey(p.popupId, p.menuItemId), p.price])) : null
  ));
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [sellPopupId, setSellPopupId] = useState<number | null>(initialSelling.currentPopupId);
  const sellPopup = sellPopups.find(p => p.id === sellPopupId) ?? sellPopups[0] ?? null;

  useEffect(() => {
    const failed = [initialSelling.popups, initialSelling.hidden, initialSelling.prices].find(r => !r.success);
    if (failed) toast.error(`팝업별 판매·가격을 불러오지 못했습니다. 새로고침해 주세요: ${failed.error}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialMenuItems != null) return; // 서버 프리페치 성공 시 재조회 생략
    getAllMenu().then(r => {
      if (r.success && r.data) setMenuItems(r.data);
      setIsLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 켜 둔 POS가 바뀐 가격·판매 여부를 바로 읽게 알린다(lib/menuBroadcast)
  const notifierRef = useRef<ReturnType<typeof openMenuNotifier> | null>(null);
  useEffect(() => {
    const notifier = openMenuNotifier();
    notifierRef.current = notifier;
    return () => { notifierRef.current = null; notifier.close(); };
  }, []);

  const activeMenuItems = useMemo(() => menuItems.filter(m => m.is_active), [menuItems]);
  const sellingCount = sellPopup ? activeMenuItems.filter(m => !hiddenKeys.has(`${sellPopup.id}|${m.id}`)).length : 0;

  const togglePopupSelling = async (popupId: number, menuItemId: number) => {
    const key = `${popupId}|${menuItemId}`;
    const selling = hiddenKeys.has(key); // 지금 꺼져 있으면 켠다
    setTogglingKey(key);
    const res = await setPopupMenuSelling(popupId, menuItemId, selling);
    setTogglingKey(null);
    if (!res.success) { toast.error(`오류: ${res.error}`); return; }
    notifierRef.current?.notify();
    setHiddenKeys(prev => {
      const next = new Set(prev);
      if (selling) next.delete(key); else next.add(key);
      return next;
    });
  };

  // ── 시트 열기 ──────────────────────────────────────────
  const openCreate = () => { setDraft(EMPTY_DRAFT); setSheet({ mode: 'create' }); };
  const openEdit = (item: MenuItem) => {
    const own = sellPopup ? popupPrices?.get(popupPriceKey(sellPopup.id, item.id)) : undefined;
    setDraft({
      name: item.name,
      price: String(Math.abs(item.price)),
      popupPrice: own == null ? '' : String(Math.abs(own)),
      color: /^#[0-9A-Fa-f]{6}$/.test(item.color) ? item.color : COLOR_PALETTE[0].value,
      isDiscount: item.price < 0,
    });
    setSheet({ mode: 'edit', item });
  };
  const closeSheet = () => { if (!isSaving) setSheet(null); };

  // ── 저장(추가·수정) ────────────────────────────────────
  const handleSave = async () => {
    if (!sheet) return;
    if (!draft.name.trim() || !draft.price) { toast.error('이름과 가격을 입력하세요'); return; }
    const magnitude = parseFloat(draft.price);
    if (isNaN(magnitude) || magnitude <= 0) { toast.error('가격은 0보다 큰 숫자여야 합니다'); return; }
    const price = draft.isDiscount ? -magnitude : magnitude;
    const popupMagnitude = draft.popupPrice ? parseFloat(draft.popupPrice) : null;
    if (popupMagnitude != null && !(popupMagnitude > 0)) { toast.error('팝업 가격은 0보다 큰 숫자여야 합니다'); return; }
    const popupPrice = sheet.mode === 'edit' && sellPopup && popupPrices
      ? { popupId: sellPopup.id, price: popupMagnitude == null ? null : draft.isDiscount ? -popupMagnitude : popupMagnitude }
      : undefined;
    setIsSaving(true);
    const res = sheet.mode === 'create'
      ? await createNewMenuItem(draft.name.trim(), price, draft.color)
      : await editMenuItem(sheet.item.id, draft.name.trim(), price, draft.color, popupPrice);
    setIsSaving(false);
    if (!res.success || !res.data) { toast.error(`오류: ${res.error}`); return; }
    const saved = res.data;
    notifierRef.current?.notify();
    if (sheet.mode === 'create') {
      setMenuItems(p => [...p, saved]);
      toast.success('메뉴를 추가했습니다');
    } else {
      setMenuItems(p => p.map(m => m.id === saved.id ? saved : m));
      if (popupPrice) {
        const key = popupPriceKey(popupPrice.popupId, saved.id);
        setPopupPrices(prev => {
          const next = new Map(prev);
          if (popupPrice.price == null) next.delete(key); else next.set(key, popupPrice.price);
          return next;
        });
      }
      toast.success('메뉴를 저장했습니다');
    }
    setSheet(null);
  };

  // ── 삭제 ──────────────────────────────────────────────
  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    const res = await removeMenuItem(target.id);
    if (res.success) {
      notifierRef.current?.notify();
      setMenuItems(p => p.filter(m => m.id !== target.id));
      setSheet(null);
      toast.success('메뉴를 삭제했습니다');
    } else {
      toast.error(`오류: ${res.error}`);
    }
  };

  // ── 순서 변경 ─────────────────────────────────────────
  const handleReorder = async (fromId: number, toId: number) => {
    const ids = activeMenuItems.map(m => m.id);
    const fi = ids.indexOf(fromId);
    const ti = ids.indexOf(toId);
    if (fi < 0 || ti < 0 || fi === ti) return;
    const [moved] = ids.splice(fi, 1);
    ids.splice(ti, 0, moved);
    const prev = [...menuItems];
    setMenuItems([...ids.map(id => menuItems.find(m => m.id === id)!), ...menuItems.filter(m => !m.is_active)]);
    const res = await reorderMenuItems(ids);
    if (!res.success) { setMenuItems(prev); toast.error(`오류: ${res.error}`); return; }
    notifierRef.current?.notify();
  };

  const handleTouchDragMove = (e: React.TouchEvent) => {
    if (!draggedId) return;
    const touch = e.touches?.[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY)?.closest('[data-menu-id]');
    const id = Number(el?.getAttribute('data-menu-id'));
    if (id && id !== draggedId) setDragOverId(id);
  };
  const handleTouchDragEnd = async () => {
    if (draggedId && dragOverId && draggedId !== dragOverId) await handleReorder(draggedId, dragOverId);
    setDraggedId(null); setDragOverId(null);
  };

  const editingItem = sheet?.mode === 'edit' ? sheet.item : null;
  const previewIndex = editingItem ? activeMenuItems.findIndex(m => m.id === editingItem.id) : activeMenuItems.length;
  const previewMagnitude = Number(draft.popupPrice) || Number(draft.price);
  const previewPrice = previewMagnitude > 0 ? (draft.isDiscount ? -1 : 1) * previewMagnitude : null;

  return (
    <>
      {sellPopups.length > 0 && (
        <Group
          header="판매 기준 팝업"
          footer={sellPopup
            ? `${sellPopup.name}에서 ${sellingCount}개를 팔아요. 스위치를 끈 메뉴는 이 팝업 POS에 보이지 않아요. 메뉴를 누르면 이 팝업에서만 받는 가격을 정할 수 있어요.`
            : undefined}
        >
          <label className="ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white">
            <span className="shrink-0 text-[16px] text-label">팝업</span>
            <select
              value={sellPopup?.id ?? ''}
              onChange={e => setSellPopupId(Number(e.target.value))}
              className="min-w-0 flex-1 h-[44px] appearance-none border-0 bg-transparent text-right [text-align-last:right] text-[16px] text-label-2 cursor-pointer outline-none focus-visible:text-tint"
            >
              {sellPopups.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <svg width="11" height="16" viewBox="0 0 11 16" fill="none" aria-hidden className="shrink-0 text-label-3">
              <path d="m2 6 3.5-3.5L9 6M2 10l3.5 3.5L9 10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </label>
        </Group>
      )}

      <Group
        header={<>메뉴 <span className="tabular-nums">{activeMenuItems.length}</span></>}
        headerRight={
          <button type="button" onClick={openCreate}
            className="h-8 -my-1 px-1 border-0 bg-transparent text-[15px] font-semibold text-tint cursor-pointer active:opacity-60 focus-visible:outline-2 focus-visible:outline-tint rounded-md">
            새 메뉴
          </button>
        }
        footer="왼쪽 ⠿를 끌어 순서를 바꿔요. 순서가 POS 카드 순서이고, 앞의 9개는 숫자 키 1~9로 바로 담을 수 있어요."
      >
        {isLoading ? <div className="p-3"><ListSkeleton rows={5} /></div> : activeMenuItems.length === 0 ? (
          <Row label="아직 메뉴가 없어요" sub="오른쪽 위 '새 메뉴'로 첫 메뉴를 만들어 주세요." />
        ) : (
          <ul className="m-0 p-0 list-none">
            {activeMenuItems.map((item, index) => {
              const key = sellPopup ? `${sellPopup.id}|${item.id}` : '';
              const selling = sellPopup ? !hiddenKeys.has(key) : true;
              const price = sellPopup && popupPrices ? popupMenuPrice(popupPrices, sellPopup.id, item) : item.price;
              const isDragged = draggedId === item.id;
              const isOver = dragOverId === item.id && draggedId !== item.id;
              return (
                <li
                  key={item.id}
                  data-menu-id={item.id}
                  draggable
                  onDragStart={() => setDraggedId(item.id)}
                  onDragOver={e => { e.preventDefault(); if (draggedId !== item.id) setDragOverId(item.id); }}
                  onDrop={() => { if (draggedId && draggedId !== item.id) handleReorder(draggedId, item.id); setDraggedId(null); setDragOverId(null); }}
                  onDragEnd={() => { setDraggedId(null); setDragOverId(null); }}
                  className={`ios-row has-icon relative flex items-center bg-white transition-colors ${isOver ? 'bg-tint-soft!' : ''} ${isDragged ? 'opacity-50' : ''}`}
                >
                  {/* 손잡이 — 폰은 여기를 눌러 끈다(줄 전체를 잡으면 스크롤이 막힌다) */}
                  <span
                    aria-hidden
                    className="flex h-[56px] w-9 shrink-0 items-center justify-center pl-1 text-[18px] text-label-3 cursor-grab active:cursor-grabbing touch-none select-none"
                    onTouchStart={e => { e.preventDefault(); setDraggedId(item.id); }}
                    onTouchMove={handleTouchDragMove}
                    onTouchEnd={handleTouchDragEnd}
                    onTouchCancel={handleTouchDragEnd}
                  >⠿</span>
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 pr-2 border-0 bg-transparent text-left cursor-pointer active:bg-fill focus-visible:outline-2 focus-visible:outline-tint focus-visible:-outline-offset-2"
                  >
                    <ShortcutBadge color={item.color} index={index} />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[16px] leading-snug ${selling ? 'text-label' : 'text-label-3'}`}>{item.name}</span>
                      <span className={`block text-[13px] tabular-nums ${price < 0 ? 'text-danger' : 'text-label-2'}`}>
                        {priceLabel(price)}
                        {price !== item.price && <span className="text-label-3"> · 기본 {priceLabel(item.price)}</span>}
                      </span>
                    </span>
                  </button>
                  {sellPopup && (
                    <span className="shrink-0 pr-4 pl-1">
                      <Switch
                        checked={selling}
                        disabled={togglingKey === key}
                        onChange={() => togglePopupSelling(sellPopup.id, item.id)}
                        label={`${sellPopup.name}에서 ${item.name} 판매`}
                      />
                    </span>
                  )}
                  {!sellPopup && (
                    <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden className="mr-4 shrink-0 text-label-3">
                      <path d="M1.5 1.5 6.5 6.5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Group>

      {sheet && (
        <SettingsSheet
          title={sheet.mode === 'create' ? '새 메뉴' : '메뉴 수정'}
          onClose={closeSheet}
          action={<SheetAction form="menu-sheet-form" disabled={isSaving}>{isSaving ? '저장 중' : sheet.mode === 'create' ? '추가' : '저장'}</SheetAction>}
        >
          {/* POS에서 이렇게 보인다 — 고치는 대로 바로 바뀐다 */}
          <section aria-label="POS 미리보기" className="pt-2">
            <div className="relative mx-auto w-full max-w-[240px] rounded-2xl bg-white p-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.08)]">
              {previewIndex < SHORTCUT_MAX && (
                <strong
                  className="absolute top-2 right-2.5 min-w-[28px] h-[28px] px-2 rounded-full border border-black/15 text-base font-black leading-[28px] text-center shadow-[0_1px_4px_rgba(0,0,0,0.16)]"
                  style={getShortcutBadgeColors(draft.color)}
                >
                  {previewIndex + 1}
                </strong>
              )}
              <div className="flex items-center gap-2.5 mb-2 pr-9">
                <span className="w-3 h-3 rounded-full shrink-0 border-2 border-black/10" style={{ backgroundColor: draft.color }} />
                <span className={`truncate text-[16px] font-bold leading-snug ${draft.name ? 'text-ink' : 'text-label-3'}`}>{draft.name || '메뉴 이름'}</span>
              </div>
              <p className={`m-0 text-2xl font-extrabold tabular-nums ${previewPrice == null ? 'text-label-3' : 'text-ink-secondary'}`}>
                {previewPrice == null ? '0원' : won(previewPrice)}
              </p>
            </div>
            <p className="m-0 mt-2 text-center text-[13px] text-label-2">POS 화면 미리보기</p>
          </section>

          <form id="menu-sheet-form" onSubmit={e => { e.preventDefault(); handleSave(); }} className="flex flex-col gap-6">
            <Group footer={editingItem && sellPopup && popupPrices ? `팝업 가격은 ${sellPopup.name}에서만 적용돼요. 비워 두면 기본 가격으로 팔아요.` : undefined}>
              <FieldRow label="이름">
                <input
                  type="text" value={draft.name} maxLength={20} placeholder="예: 딸기 생크림"
                  onChange={e => setDraft(p => ({ ...p, name: e.target.value }))}
                  autoFocus={sheet.mode === 'create'}
                  className={sheetInputCls}
                />
              </FieldRow>
              <FieldRow label={editingItem && sellPopup ? (draft.isDiscount ? '기본 할인' : '기본 가격') : draft.isDiscount ? '할인 금액' : '가격'}>
                <input
                  type="number" inputMode="numeric" min="0" step="100" value={draft.price} placeholder="0"
                  onChange={e => setDraft(p => ({ ...p, price: e.target.value }))}
                  className={sheetInputCls}
                />
                <span className="shrink-0 text-[16px] text-label-2">원</span>
              </FieldRow>
              {editingItem && sellPopup && popupPrices && (
                <FieldRow label={draft.isDiscount ? '팝업 할인' : '팝업 가격'}>
                  <input
                    type="number" inputMode="numeric" min="0" step="100" value={draft.popupPrice} placeholder={draft.price || '0'}
                    onChange={e => setDraft(p => ({ ...p, popupPrice: e.target.value }))}
                    className={sheetInputCls}
                  />
                  <span className="shrink-0 text-[16px] text-label-2">원</span>
                </FieldRow>
              )}
              <Row>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] leading-snug text-label">할인 메뉴</span>
                  <span className="block mt-0.5 text-[13px] leading-snug text-label-2">담으면 합계에서 이 금액만큼 빠져요</span>
                </span>
                <Switch checked={draft.isDiscount} onChange={v => setDraft(p => ({ ...p, isDiscount: v }))} label="할인 메뉴" />
              </Row>
            </Group>

            <Group header="색">
              <div className="grid grid-cols-6 sm:grid-cols-9 gap-y-1 px-2 py-3">
                {COLOR_PALETTE.map(c => {
                  const on = draft.color.toLowerCase() === c.value.toLowerCase();
                  return (
                    <button key={c.value} type="button" onClick={() => setDraft(p => ({ ...p, color: c.value }))}
                      aria-label={c.name} aria-pressed={on} title={c.name}
                      className="flex h-11 items-center justify-center border-0 bg-transparent cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-tint">
                      <span className={`h-8 w-8 rounded-full transition-shadow ${on ? 'shadow-[0_0_0_2px_#fff,0_0_0_4px_var(--color-label)]' : ''}`} style={{ backgroundColor: c.value }} />
                    </button>
                  );
                })}
                {(() => {
                  const isCustom = !COLOR_PALETTE.some(c => c.value.toLowerCase() === draft.color.toLowerCase());
                  return (
                    <label title="직접 고르기" className="relative flex h-11 items-center justify-center cursor-pointer rounded-lg focus-within:outline-2 focus-within:outline-tint">
                      <span className={`h-8 w-8 rounded-full ${isCustom ? 'shadow-[0_0_0_2px_#fff,0_0_0_4px_var(--color-label)]' : ''}`}
                        style={isCustom ? { backgroundColor: draft.color } : { background: 'conic-gradient(#E53935, #FDD835, #7CB342, #00ACC1, #3949AB, #8E24AA, #E53935)' }} />
                      <input type="color" value={draft.color} onChange={e => setDraft(p => ({ ...p, color: e.target.value.toUpperCase() }))}
                        className="absolute inset-0 opacity-0 cursor-pointer" aria-label="직접 색 고르기" />
                    </label>
                  );
                })()}
              </div>
            </Group>
          </form>

          {editingItem && (
            <Group footer="지난 주문 기록은 그대로 남아요.">
              <Row label="메뉴 삭제" tone="danger" onClick={() => setDeleteTarget(editingItem)} chevron={false} />
            </Group>
          )}
        </SettingsSheet>
      )}

      <ConfirmDialog
        open={deleteTarget != null}
        title={`"${deleteTarget?.name ?? ''}" 메뉴를 삭제할까요?`}
        confirmLabel="삭제"
        danger
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  );
}
