'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from 'framer-motion';
import { fetchOrdersByDate } from '@/app/actions/stats';
import { showMsg } from '@/lib/toast';
import { UNSAVED_DAY_MESSAGE } from '@/lib/dayDetail';
import { formatPrice } from '@/lib/utils';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import { useModalKeyboard } from '@/lib/useModalKeyboard';
import type { DayPopupSales, ManualSalesEntry, OrderRecordWithItems } from '@/types/api';
import type { PopupEvent } from '@/types/database';
import { DAY_NAMES } from '@/lib/staffing';

// 팝업 탭(차트 포함)은 recharts가 무거워 탭을 열 때 불러온다
const PopupDayPanel = dynamic(() => import('./PopupDayPanel'), {
  ssr: false,
  loading: () => <div className="h-60 rounded-lg skeleton" />,
});

interface Props {
  date: string;
  manualEntry: ManualSalesEntry | undefined;
  onSaved: () => void;
  onClose: () => void;
  saveDay: (date: string, revenue: number, orders: number, note: string | null) => Promise<boolean>;
  removeDay: (id: number) => Promise<void>;
  /** 그날 기간에 걸친 팝업 — 팝업별 정정(매출·주문·메뉴)은 팝업 입력창에서 한다 */
  popups: PopupEvent[];
  /** 그날 팝업별 매출(팝업 정정 반영) — 달력 popupByDate */
  popupSales: DayPopupSales[];
  /** 팝업 탭에서 저장하면 달력·팝업 통계를 다시 읽는다(창은 그대로) */
  onPopupChanged: () => void;
  /** 앞뒤 날로 넘기기 — 전산 매출을 하루씩 이어서 넣을 때 창을 닫지 않아도 된다. 넘길 날이 없으면 null */
  onMove: (offset: -1 | 1, popupId: number | null) => void;
  canMoveNext: boolean;
  canMovePrev: boolean;
  /** 앞뒤로 넘기기 전에 보던 팝업 — 그날도 운영하면 같은 탭으로 연다 */
  initialPopupId?: number | null;
  /** 앞뒤 날로 넘겨 다시 그릴 때는 여는 움직임을 생략한다 */
  skipIntro?: boolean;
}

/** 'all' = 날짜 전체(모든 팝업 합산 정정·POS 주문) 탭 */
type DayTab = number | 'all';

function formatDateLabel(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return `${m}월 ${d}일 (${DAY_NAMES[day]})`;
}

/**
 * 하루 상세 창 — 달력 날짜를 누르면 뜬다. 그날 팝업별 탭에서 매출·주문·시간대·메뉴를 보고 바로 고치고,
 * '날짜 전체' 탭에서 모든 팝업을 합친 하루 정정과 POS 주문 내역을 본다.
 * (예전엔 날짜 창 → 팝업 입력창 → 통계탭 '날짜별 상세'를 오가야 했다)
 */
export default function DayDetailModal({ date, manualEntry, onSaved, onClose, saveDay, removeDay, popups, popupSales, onPopupChanged, onMove, canMovePrev, canMoveNext, initialPopupId, skipIntro = false }: Props) {
  useBodyScrollLock();
  // 기본 탭: 그날 매출이 가장 큰 팝업 → 기간에 걸친 첫 팝업 → 날짜 전체
  const [tab, setTab] = useState<DayTab>(() => {
    if (initialPopupId != null && popups.some(p => p.id === initialPopupId)) return initialPopupId;
    const top = [...popupSales].filter(x => x.popupId != null && popups.some(p => p.id === x.popupId)).sort((a, b) => b.revenue - a.revenue)[0];
    return (top?.popupId as number | undefined) ?? popups[0]?.id ?? 'all';
  });
  // 팝업이 하나뿐인 날은 팝업 탭과 '날짜 전체'가 같은 하루라 입력칸이 둘로 보였다 — 전체로 정정했거나 팝업 밖 매출이 있을 때만 보인다
  const showAllTab = popups.length !== 1 || !!manualEntry || popupSales.some(x => x.popupId !== popups[0].id);
  const [popupDirty, setPopupDirty] = useState(false);
  const dayTotal = manualEntry?.total_revenue ?? popupSales.reduce((s, x) => s + x.revenue, 0);
  const dayOrders = manualEntry?.total_orders ?? popupSales.reduce((s, x) => s + x.orders, 0);
  const [orders, setOrders] = useState<OrderRecordWithItems[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [revenue, setRevenue] = useState(manualEntry?.total_revenue ?? 0);
  const [orderCount, setOrderCount] = useState(manualEntry?.total_orders ?? 0);
  const [note, setNote] = useState(manualEntry?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const revenueRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const posRevenue = orders.reduce((s, o) => s + Number(o.total_price), 0);

  // 그날 주문 전체는 '날짜 전체' 탭을 열 때만 받는다
  const [ordersRequested, setOrdersRequested] = useState(false);
  useEffect(() => { if (tab === 'all') setOrdersRequested(true); }, [tab]);
  useEffect(() => {
    if (!ordersRequested) return;
    fetchOrdersByDate(date).then((res) => {
      if (res.success && res.data) setOrders(res.data);
      setLoadingOrders(false);
    });
  }, [date, ordersRequested]);

  useModalKeyboard({
    active: true,
    onClose,
    containerRef: panelRef,
    initialFocusRef: revenueRef,
  });

  const menuAgg = orders.reduce<Record<string, { name: string; qty: number; subtotal: number }>>((acc, order) => {
    for (const item of order.items) {
      if (!acc[item.menu_item_id]) acc[item.menu_item_id] = { name: item.name, qty: 0, subtotal: 0 };
      acc[item.menu_item_id].qty += item.quantity;
      acc[item.menu_item_id].subtotal += item.subtotal;
    }
    return acc;
  }, {});

  const handleSave = async () => {
    // 한 칸만 입력했으면 빈 칸은 그날 POS 값을 쓴다 — 0으로 저장하면 POS 숫자를 0으로 덮는다(10/19 주문 수 0건이 이렇게 생겼다)
    let saveRevenue = revenue;
    let saveOrders = orderCount;
    if ((saveRevenue > 0) !== (saveOrders > 0)) {
      if (loadingOrders) return;
      if (saveRevenue === 0) saveRevenue = posRevenue;
      if (saveOrders === 0) saveOrders = orders.length;
    }
    setSaving(true);
    const ok = await saveDay(date, saveRevenue, saveOrders, note.trim() || null);
    setSaving(false);
    if (ok) onSaved();
  };

  const handleDelete = async () => {
    if (!manualEntry) return;
    setDeleting(true);
    await removeDay(manualEntry.id);
    setDeleting(false);
    onSaved();
  };

  const allDirty = tab === 'all'
    && (revenue !== (manualEntry?.total_revenue ?? 0) || orderCount !== (manualEntry?.total_orders ?? 0) || note !== (manualEntry?.note ?? ''));
  /** 저장하지 않은 입력이 있으면 넘기지 않고 알린다 */
  const leave = (then: () => void) => { if (popupDirty || allDirty) showMsg(UNSAVED_DAY_MESSAGE); else then(); };
  const move = (offset: -1 | 1) => leave(() => onMove(offset, tab === 'all' ? null : tab));
  const navBtn = 'w-10 h-10 shrink-0 flex items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted text-lg font-bold cursor-pointer hover:bg-canvas-soft disabled:opacity-30 disabled:cursor-default';

  const formatCostInput = (v: number) => (v === 0 ? '' : v.toLocaleString('ko-KR'));
  const parseCostInput = (s: string) => { const n = parseInt(s.replace(/[^0-9]/g, ''), 10); return isNaN(n) ? 0 : n; };

  return (
    <AnimatePresence>
      <motion.div
        key="day-modal-backdrop"
        initial={skipIntro ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      >
        {/* 바깥 클릭으로 닫지 않는다 — 입력 중인 정정값이 날아가지 않게(닫기 버튼·Esc) */}
        <motion.div
          key="day-modal-panel"
          initial={skipIntro ? false : { y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 40, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="bg-canvas w-full sm:max-w-[520px] rounded-t-2xl sm:rounded-xl shadow-level-2 border border-hairline overflow-hidden max-h-[90dvh] flex flex-col pb-[env(safe-area-inset-bottom)] sm:pb-0"
          ref={panelRef}
        >
          {/* Header */}
          <div className="flex items-center gap-2 px-4 py-3 border-b border-hairline shrink-0">
            <button type="button" onClick={() => move(-1)} disabled={!canMovePrev} aria-label="이전 날" className={navBtn}>‹</button>
            <div className="min-w-0 flex-1 text-center">
              <p className="text-[11px] text-ink-faint font-medium mb-0.5">하루 상세</p>
              <h3 className="m-0 text-[17px] font-bold text-ink">
                {formatDateLabel(date)}
                {dayTotal > 0 && <span className="ml-2 inline-block text-[13px] font-semibold text-ink-muted tabular-nums">₩{formatPrice(dayTotal)} · {dayOrders.toLocaleString('ko-KR')}건</span>}
              </h3>
            </div>
            <button type="button" onClick={() => move(1)} disabled={!canMoveNext} aria-label="다음 날" className={navBtn}>›</button>
            <button type="button" onClick={onClose} aria-label="닫기" className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg hover:bg-canvas-soft text-ink-faint transition-colors">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
          </div>

          {/* 탭 — 그날 운영한 팝업마다 하나 + 날짜 전체 */}
          <div className="flex gap-1.5 overflow-x-auto px-4 pt-3 shrink-0 [scrollbar-width:none]">
            {popups.map(p => {
              const sale = popupSales.find(x => x.popupId === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { if (tab !== p.id) leave(() => setTab(p.id)); }}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold cursor-pointer transition ${
                    tab === p.id ? 'border-primary-700 bg-primary-700 text-white' : 'border-hairline bg-canvas-soft text-ink-muted hover:bg-canvas-strong'
                  }`}
                >
                  {p.name}
                  {sale && sale.revenue > 0 && <span className="ml-1 font-semibold opacity-80 tabular-nums">{Math.round(sale.revenue / 10000).toLocaleString('ko-KR')}만</span>}
                </button>
              );
            })}
            {showAllTab && <button
              type="button"
              onClick={() => { if (tab !== 'all') leave(() => setTab('all')); }}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold cursor-pointer transition ${
                tab === 'all' ? 'border-primary-700 bg-primary-700 text-white' : 'border-hairline bg-canvas text-ink-muted hover:bg-canvas-soft'
              }`}
            >
              날짜 전체
            </button>}
          </div>

          {tab !== 'all' ? (
            <div className="overflow-y-auto flex-1 px-4 py-4">
              <PopupDayPanel key={tab} popupId={tab} date={date} onChanged={onPopupChanged} onDirtyChange={setPopupDirty} />
            </div>
          ) : (
          <form onSubmit={e => { e.preventDefault(); handleSave(); }} className="contents">
          <div className="overflow-y-auto flex-1 px-4 py-4 flex flex-col gap-4">
            {/* POS 실매출 */}
            <section>
              <p className="text-[11px] text-ink-faint font-semibold uppercase tracking-wide mb-2">POS 실매출</p>
              {loadingOrders ? (
                <p className="text-sm text-ink-faint py-3 text-center">불러오는 중…</p>
              ) : orders.length === 0 ? (
                <p className="text-sm text-ink-faint py-3 text-center">이 날짜에 주문 내역이 없습니다.</p>
              ) : (
                <div className="bg-canvas-soft rounded-lg border border-hairline overflow-hidden">
                  {Object.values(menuAgg).sort((a, b) => b.qty - a.qty).map((item) => (
                    <div key={item.name} className="flex items-center justify-between px-3 py-2 border-b border-hairline last:border-0">
                      <span className="text-[13px] text-ink-secondary">{item.name}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-[12px] text-ink-faint">{item.qty}개</span>
                        <span className="text-[13px] font-semibold text-ink">₩{formatPrice(item.subtotal)}</span>
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between px-3 py-2.5 bg-canvas">
                    <span className="text-[13px] font-bold text-ink">합계 ({orders.length}건)</span>
                    <span className="text-[14px] font-extrabold text-primary-700">₩{formatPrice(posRevenue)}</span>
                  </div>
                </div>
              )}
            </section>

            {/* 커스텀 입력 */}
            <section>
              <div className="flex items-center gap-2 mb-2">
                <p className="text-[11px] text-ink-faint font-semibold uppercase tracking-wide">{popups.length > 1 ? '날짜 전체 매출 입력' : '커스텀 매출 입력'}</p>
                {manualEntry && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-300">저장됨</span>}
              </div>
              {popups.length > 1 && (
                <p className="m-0 mb-2 text-[11px] text-ink-faint leading-snug">
                  이 값은 그날 모든 팝업을 합친 하루 매출로 달력·누적 합계를 덮어씁니다. 한 팝업만 고치려면 위 팝업 탭에서 고치세요.
                </p>
              )}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3 bg-canvas-soft rounded-lg border border-hairline px-3 py-2.5">
                  <span className="text-[13px] text-ink-secondary shrink-0">총 매출</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[12px] text-ink-faint">₩</span>
                    <input
                      ref={revenueRef}
                      type="text"
                      inputMode="numeric"
                      value={formatCostInput(revenue)}
                      onChange={(e) => setRevenue(parseCostInput(e.target.value))}
                      onFocus={(e) => e.target.select()}
                      placeholder={loadingOrders ? '0' : posRevenue.toLocaleString('ko-KR')}
                      className="w-28 text-right text-[13px] font-semibold bg-transparent outline-none border-none text-ink placeholder:text-ink-faint"
                      style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 bg-canvas-soft rounded-lg border border-hairline px-3 py-2.5">
                  <span className="text-[13px] text-ink-secondary shrink-0">주문 수</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={orderCount === 0 ? '' : String(orderCount)}
                      onChange={(e) => { const n = parseInt(e.target.value.replace(/[^0-9]/g, ''), 10); setOrderCount(isNaN(n) ? 0 : n); }}
                      onFocus={(e) => e.target.select()}
                      placeholder={loadingOrders ? '0' : String(orders.length)}
                      className="w-16 text-right text-[13px] font-semibold bg-transparent outline-none border-none text-ink placeholder:text-ink-faint"
                      style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                    />
                    <span className="text-[12px] text-ink-faint">건</span>
                  </div>
                </div>
                <div className="bg-canvas-soft rounded-lg border border-hairline px-3 py-2.5">
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="메모 (선택)"
                    maxLength={200}
                    className="w-full text-[13px] bg-transparent outline-none border-none text-ink placeholder:text-ink-faint"
                    style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Footer */}
          <div className="px-4 py-3 border-t border-hairline flex gap-2 shrink-0">
            {manualEntry && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="px-3 py-2.5 rounded-lg border border-hairline text-[13px] font-semibold text-rose-500 hover:bg-rose-50 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {deleting ? '삭제 중…' : '삭제'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-lg border border-hairline bg-canvas text-[13px] font-semibold text-ink-muted hover:bg-canvas-soft transition-colors cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving || loadingOrders}
              className="flex-1 py-2.5 rounded-lg bg-primary-700 text-white text-[13px] font-bold hover:bg-primary-800 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? '저장 중…' : '저장'}
            </button>
          </div>
          </form>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
