'use client'

import NavBar from '@/components/NavBar'
import { usePresence } from '@/hooks/usePresence'
import SalesBanner from '@/components/SalesBanner'
import SalesBattle from '@/components/SalesBattle'
import PosTodaySummary from '@/components/PosTodaySummary'
import PopupPeriodWarning from '@/components/PopupPeriodWarning'
import { usePopupEventsAll } from '@/hooks/usePopupDayCompare'
import { kstToday } from '@/lib/date'
import { memo, useCallback, useEffect, useRef, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { motion } from 'framer-motion'
import { fireConfetti, fireTierConfetti } from '@/lib/confetti'
import FloatingEmojis from '@/components/FloatingEmojis'
import PosNoteWidget from '@/components/PosNoteWidget'
import ConfirmDialog from '@/components/ConfirmDialog'
import { cancelRecentOrder } from '@/app/actions/orders'
import { ORDER_CANCEL_WINDOW_MS } from '@/lib/orderCancel'
import { POS_CART_KEY, isCartEmpty, isSameCart, mergeCarts, parseCart, serializeCart, type CartCounts } from '@/lib/posCart'
import { postOrder } from '@/lib/orderQueue'
import { onMenuChanged } from '@/lib/menuBroadcast'
import { useOrderQueue } from '@/hooks/useOrderQueue'
import { withRo } from '@/lib/josa'
import { useWakeLock } from '@/hooks/useWakeLock'
import PendingOrders from './_components/PendingOrders'
import { posRead } from '@/lib/posRead'
import type { MenuItem } from '@/types/database'
import { supabase, type OrderItemInput } from '@/lib/supabase'
import type {
  SaveOrderResponse,
  OrderRecordWithItems,
  TodaysSales,
  TodayPopupSales,
} from '@/types/api'
import {
  formatPrice,
  formatKSTTime,
  getShortcutBadgeColors,
  hexWithAlpha,
} from '@/lib/utils'
import { getTier } from '@/lib/tiers'
import { CASHIER_NAME_KEY, POPUP_ID_KEY, setPopupIdCookie } from '@/lib/storage-keys'
import { queryKeys } from '@/lib/queryKeys'
import { ListSkeleton, Skeleton } from '@/components/Skeleton'

const POS_NOTE_VISIBLE_KEY = 'choichoi_pos_note_visible'
/** 매출 가림 상태 — 기기마다 기억한다(손님 앞 아이패드는 가린 채, 뒤쪽 기기는 연 채로) */
const POS_SALES_HIDDEN_KEY = 'choichoi_pos_sales_hidden'
/** 메뉴 변경 신호(lib/menuBroadcast)를 놓쳤을 때를 위한 주기 조회 */
const MENU_REFRESH_MS = 3 * 60_000

/** 확인창·근무지 목록이 떠 있는지 — 떠 있는 동안 POS 단축키가 뒤의 주문을 건드리면 안 된다 */
const isOverlayOpen = () => document.querySelector('[role="alertdialog"], [aria-modal="true"], [role="listbox"]') != null

// 클릭 한 번마다 counts가 바뀌어 부모(PosPageClient) 전체가 리렌더된다 — memo화 없이는
// 메뉴 20~40개 카드(framer-motion 포함) 전부가 매 클릭마다 다시 그려진다.
// item(react-query 캐시 참조)·count(해당 항목만 변경)·onIncrease/onDecrease(useCallback로 안정)가
// 모두 얕은 비교로 안정적이므로, 클릭한 카드만 리렌더되도록 memo 경계를 둔다.
const MenuCard = memo(function MenuCard({
  item, count, shortcutNumber, onIncrease, onDecrease,
}: {
  item: MenuItem
  count: number
  shortcutNumber: number
  onIncrease: (id: number) => void
  onDecrease: (id: number) => void
}) {
  const hasShortcut = shortcutNumber <= 9
  const badgeStyle = getShortcutBadgeColors(item.color)
  return (
    <motion.article
      whileTap={{ scale: 0.97 }}
      onClick={() => onIncrease(item.id)}
      className={`relative rounded-2xl p-3 md:p-3.5 transition-[background-color,box-shadow] duration-150 cursor-pointer ${
        count > 0
          ? 'shadow-none'
          : 'bg-canvas shadow-level-1 hover:shadow-level-2'
      }`}
      style={
        count > 0
          ? {
              backgroundColor: hexWithAlpha(item.color, 0.18),
              boxShadow: `0 0 0 3px ${hexWithAlpha(item.color, 0.65)}`,
            }
          : {}
      }
    >
      {hasShortcut && (
        <strong
          className="absolute top-2 right-2 md:right-2.5 min-w-[28px] h-[28px] px-2 rounded-full border border-black/15 text-base font-black leading-[28px] text-center z-10 shadow-[0_1px_4px_rgba(0,0,0,0.16)]"
          style={badgeStyle}
          aria-label={`${item.name} 단축키 ${shortcutNumber}번`}
        >
          {shortcutNumber}
        </strong>
      )}
      <div className="w-full text-left mb-3">
        <div className={`flex items-center gap-2.5 mb-2 ${hasShortcut ? 'pr-7' : ''}`}>
          <span
            className="w-2.5 h-2.5 md:w-3 md:h-3 rounded-full shrink-0 border-2 border-black/10"
            style={{ backgroundColor: item.color }}
          />
          <h2 className="m-0 min-w-0 text-sm md:text-base font-bold leading-snug [overflow-wrap:anywhere]">
            {item.name}
          </h2>
        </div>
        <p className="m-0 text-xl md:text-2xl font-extrabold text-ink-secondary">
          {formatPrice(item.price)}원
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          className="flex items-center justify-center w-10 h-10 rounded-lg border border-hairline text-xl md:text-2xl font-semibold cursor-pointer bg-canvas-soft transition-all duration-200 hover:bg-canvas-strong hover:border-ink-faint active:scale-95 leading-none"
          onClick={(e) => {
            e.stopPropagation()
            onDecrease(item.id)
          }}
          aria-label={`${item.name} 수량 감소`}
        >
          −
        </button>
        <motion.strong
          key={count}
          initial={{ scale: 1.25 }}
          animate={{ scale: 1 }}
          transition={{
            type: 'spring',
            stiffness: 320,
            damping: 16,
          }}
          className={`flex-1 text-base md:text-lg font-bold text-center ${count > 0 ? 'text-primary-700' : 'text-ink-secondary'}`}
        >
          {count}개
        </motion.strong>
        <button
          className="flex items-center justify-center w-10 h-10 rounded-lg border border-hairline text-xl md:text-2xl font-semibold cursor-pointer bg-canvas-soft transition-all duration-200 hover:bg-canvas-strong hover:border-ink-faint active:scale-95 leading-none"
          onClick={(e) => {
            e.stopPropagation()
            onIncrease(item.id)
          }}
          aria-label={`${item.name} 수량 증가`}
        >
          +
        </button>
      </div>
    </motion.article>
  )
})

type CheckoutVars = { items: OrderItemInput[]; totalPrice: number; cashierName?: string; requestId: string; paidAt: string; retry?: boolean }

// 서버 컴포넌트(page.tsx)가 쿠키의 popupId로 프리페치한 초기 데이터 — 없으면 기존 클라이언트 조회로 폴백
interface Props {
  initialPopupId: string | null
  initialMenu: MenuItem[] | null
  initialSales: TodaysSales | null
  initialOrders: OrderRecordWithItems[] | null
}

export default function PosPageClient({ initialPopupId, initialMenu, initialSales, initialOrders }: Props) {
  const [counts, setCounts] = useState<CartCounts>({})
  // 보관해 둔 장바구니를 읽은 뒤에만 저장한다 — 먼저 저장하면 첫 렌더의 빈 값이 덮어쓴다
  const [cartReady, setCartReady] = useState(false)
  const [cartOpen, setCartOpen] = useState(false)
  // 방금 끝난 결제 — 결제 버튼이 잠깐 '결제 완료'로 바뀐다. 다음 메뉴를 담으면 바로 원래대로
  const [paid, setPaid] = useState<{ amount: number; nth?: number } | null>(null)
  // 저장됐는지 모르는 채 실패해 화면에 되돌려 둔 주문 — 그대로 다시 결제하면 같은 requestId를 쓴다
  const failedOrderRef = useRef<{ items: OrderItemInput[]; requestId: string } | null>(null)
  const [todaySales, setTodaySales] = useState<TodaysSales>({
    totalRevenue: 0,
    totalOrders: 0,
  })
  const [flashKey, setFlashKey] = useState(0)
  // 오늘 매출 배너와 매출 배틀이 같은 블라인드 상태를 쓴다 — 한 번 탭하면 둘 다 열린다
  const [salesHidden, setSalesHidden] = useState(true)
  const [lastPayment, setLastPayment] = useState<{
    amount: number
    id: number
  } | null>(null)
  const [cashierName, setCashierName] = useState<string | null>(null)
  const [popupId, setPopupId] = useState(initialPopupId ?? '0')
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
  // 직전 결제 — 결제 후 5분 동안 '직전 결제 취소'를 띄운다(잘못 친 결제를 캐셔가 바로 되돌리게)
  const [recentOrder, setRecentOrder] = useState<{ id: number; amount: number } | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const recentOrderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (recentOrderTimerRef.current) clearTimeout(recentOrderTimerRef.current) }, [])
  // 팝업을 바꾸면 직전 결제는 다른 팝업 주문이라 취소 버튼을 치운다
  useEffect(() => { setRecentOrder(null) }, [popupId])
  const [showNote, setShowNote] = useState(true)
  useWakeLock()
  const lastPaymentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPaymentIdRef = useRef(0)
  const prevTierLvRef = useRef(0)
  const activeCashiers = usePresence(cashierName)

  useEffect(() => {
    setCashierName(localStorage.getItem(CASHIER_NAME_KEY))
    // localStorage가 원본 — 쿠키(initialPopupId)와 다르면 localStorage 값으로 교정
    const storedPopupId = localStorage.getItem(POPUP_ID_KEY) ?? '0'
    setPopupId(storedPopupId)
    try {
      const saved = parseCart(sessionStorage.getItem(POS_CART_KEY), storedPopupId, Date.now())
      if (saved) setCounts(saved)
    } catch { /* ignore */ }
    setCartReady(true)
    // 쿠키가 어긋나 있으면 맞춰 둔다 — 다음 접속부터 서버 프리페치가 같은 팝업으로 나가 두 번 받지 않게
    if (storedPopupId !== initialPopupId) setPopupIdCookie(storedPopupId)
    const savedVisible = localStorage.getItem(POS_NOTE_VISIBLE_KEY)
    if (savedVisible !== null) setShowNote(savedVisible === '1')
    // 저장값이 없으면 기본은 가림 — 처음 켠 기기에서 매출이 손님에게 보이지 않게
    if (localStorage.getItem(POS_SALES_HIDDEN_KEY) === '0') setSalesHidden(false)
  }, [initialPopupId])

  const toggleSalesHidden = () => {
    setSalesHidden((prev) => {
      const next = !prev
      try { localStorage.setItem(POS_SALES_HIDDEN_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  const toggleNote = () => {
    setShowNote((prev) => {
      const next = !prev
      try { localStorage.setItem(POS_NOTE_VISIBLE_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  const queryClient = useQueryClient()

  useEffect(() => {
    if (popupId === '0') return () => {}
    const channel = supabase
      .channel(`orders-${popupId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders', filter: `popup_id=eq.${popupId}` },
        (payload) => {
          // 내가 방금 낸 주문은 결제 성공 처리에서 이미 갱신했다 — 같은 조회를 또 보내지 않는다
          const id = (payload.new as { id?: number } | null)?.id
          if (id != null && ownOrderIdsRef.current.has(id)) return
          // 진행 중인 조회는 끊지 않고 이어 쓴다(cancelRefetch: false) — 겹치면 한 번만 나간다
          const opt = { cancelRefetch: false }
          queryClient.invalidateQueries({ queryKey: queryKeys.todayOrdersRecentAll }, opt)
          queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesAll }, opt)
          queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesByPopup }, opt)
          queryClient.invalidateQueries({ queryKey: queryKeys.todayMenuSalesAll }, opt)
          queryClient.invalidateQueries({ queryKey: queryKeys.pendingOrdersAll }, opt)
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders', filter: `popup_id=eq.${popupId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: queryKeys.pendingOrdersAll })
          queryClient.invalidateQueries({ queryKey: queryKeys.todayOrdersRecentAll })
        },
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [queryClient, popupId])

  useEffect(() => {
    const channel = supabase
      .channel(`menu-items-stock-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'menu_items' },
        () => queryClient.invalidateQueries({ queryKey: queryKeys.menuItems }),
      )
      .subscribe()
    // 팝업별 가격·판매 여부는 위 구독에 없다 — 설정 화면이 보내는 신호로 바로 따라간다
    const off = onMenuChanged(() => queryClient.invalidateQueries({ queryKey: queryKeys.menuItems }))
    return () => {
      supabase.removeChannel(channel)
      off()
    }
  }, [queryClient])

  const ownOrderIdsRef = useRef<Set<number>>(new Set())
  const checkoutFnRef = useRef<(() => void) | null>(null)
  const checkoutDebouncingRef = useRef(false)
  const displayChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(
    null,
  )
  const displaySubscribedRef = useRef(false)
  const countsRef = useRef<CartCounts>({})
  const menuItemsRef = useRef<MenuItem[]>([])

  useEffect(() => {
    if (popupId === '0') return () => {}
    const ch = supabase
      .channel(`cart-display-${popupId}`)
      .on('broadcast', { event: 'customer_update' }, ({ payload }) => {
        const { itemId, delta } = payload as { itemId: number; delta: number }
        setCounts((prev) => ({
          ...prev,
          [itemId]: Math.max(0, (prev[itemId] ?? 0) + delta),
        }))
      })
      .on('broadcast', { event: 'request_sync' }, () => {
        const c = countsRef.current
        const m = menuItemsRef.current
        const items = m
          .filter((item) => (c[item.id] ?? 0) > 0)
          .map((item) => ({
            id: item.id,
            name: item.name,
            price: item.price,
            count: c[item.id] ?? 0,
            color: item.color,
          }))
        const total = m.reduce(
          (sum, item) => sum + item.price * (c[item.id] ?? 0),
          0,
        )
        displayChannelRef.current?.send({
          type: 'broadcast',
          event: 'cart_update',
          payload: { items, totalPrice: total },
        })
      })
    displaySubscribedRef.current = false
    ch.subscribe((status) => { displaySubscribedRef.current = status === 'SUBSCRIBED' })
    displayChannelRef.current = ch
    return () => {
      displaySubscribedRef.current = false
      supabase.removeChannel(ch)
    }
  }, [popupId])

  const salesQuery = useQuery<TodaysSales>({
    queryKey: queryKeys.todaySales(popupId),
    queryFn: async () => {
      const result = await posRead<TodaysSales>('sales', { popupId })
      if (!result.success) throw new Error(result.error || '매출 로딩 실패')
      return result.data ?? { totalRevenue: 0, totalOrders: 0 }
    },
    staleTime: 60_000,
    // 서버 프리페치 데이터는 같은 popupId일 때만 유효
    ...(initialSales != null && popupId === initialPopupId ? { initialData: initialSales } : {}),
  })

  useEffect(() => {
    if (salesQuery.data) {
      if (prevTierLvRef.current === 0) {
        const { tier } = getTier(salesQuery.data.totalRevenue)
        prevTierLvRef.current = tier?.lv ?? 1
      }
      setTodaySales(salesQuery.data)
    }
  }, [salesQuery.data])

  // 오늘 매출이 난 팝업별 집계 — 배틀 칸(2곳 이상일 때만)과 오늘 현황 칸(항상)이 같이 쓴다.
  // 실시간 구독은 자기 팝업(popup_id=eq.${popupId})만 받으므로 상대 팝업 매출은 주기 조회로 따라간다.
  const battleQuery = useQuery<TodayPopupSales[]>({
    queryKey: queryKeys.todaySalesByPopup,
    queryFn: async () => {
      const result = await posRead<TodayPopupSales[]>('salesByPopup')
      if (!result.success) throw new Error(result.error || '팝업별 매출 로딩 실패')
      return result.data ?? []
    },
    staleTime: 60_000,
    // 매출을 가려 둔 동안은 볼 사람이 없으니 주기 조회를 쉰다 — 열면 아래 effect가 바로 새로 받는다
    refetchInterval: salesHidden ? false : 90_000,
    refetchOnWindowFocus: true,
  })
  useEffect(() => {
    if (!salesHidden) void queryClient.refetchQueries({ queryKey: queryKeys.todaySalesByPopup, stale: true })
  }, [salesHidden, queryClient])

  const menuQuery = useQuery<MenuItem[]>({
    // 이 팝업에서 파는 메뉴만(설정 > 메뉴의 팝업별 판매) — 팝업이 바뀌면 키도 바뀐다
    queryKey: queryKeys.menuItemsFor(popupId),
    queryFn: async () => {
      const result = await posRead<MenuItem[]>('menu', { popupId })
      if (!result.success) throw new Error(result.error || '메뉴 로딩 실패')
      return result.data ?? []
    },
    staleTime: MENU_REFRESH_MS,
    refetchInterval: MENU_REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: (previousData) => previousData,
    ...(initialMenu != null && popupId === initialPopupId ? { initialData: initialMenu } : {}),
  })

  // 팝업이 바뀌는 동안 이전 팝업 메뉴(placeholder)는 보여주지 않는다 — 여기서 안 파는 메뉴를 담지 않게
  const menuPending = menuQuery.isPlaceholderData
  const menuItems = useMemo(() => (menuPending ? [] : menuQuery.data ?? []), [menuPending, menuQuery.data])

  useEffect(() => {
    countsRef.current = counts
    if (isCartEmpty(counts)) { failedOrderRef.current = null; setCartOpen(false) }
  }, [counts])
  useEffect(() => {
    if (!cartReady) return
    try {
      if (isCartEmpty(counts)) sessionStorage.removeItem(POS_CART_KEY)
      else sessionStorage.setItem(POS_CART_KEY, serializeCart(popupId, counts, Date.now()))
    } catch { /* ignore */ }
  }, [cartReady, counts, popupId])
  useEffect(() => {
    menuItemsRef.current = menuItems
  }, [menuItems])

  const recentOrdersQuery = useQuery<OrderRecordWithItems[]>({
    queryKey: queryKeys.todayOrdersRecent(popupId),
    queryFn: async () => {
      const result = await posRead<OrderRecordWithItems[]>('recentOrders', { limit: 10, popupId })
      if (!result.success)
        throw new Error(result.error || '최근 주문 로딩 실패')
      return result.data ?? []
    },
    staleTime: 30_000,
    ...(initialOrders != null && popupId === initialPopupId ? { initialData: initialOrders } : {}),
  })

  const recentOrders = useMemo(
    () => (recentOrdersQuery.data ?? []).slice(0, 5),
    [recentOrdersQuery.data],
  )

  const totalPrice = useMemo(
    () =>
      menuItems.reduce(
        (sum, item) => sum + item.price * (counts[item.id] ?? 0),
        0,
      ),
    [counts, menuItems],
  )

  const orderedItems = useMemo(
    () => menuItems.filter((item) => (counts[item.id] ?? 0) > 0),
    [counts, menuItems],
  )

  // 금액·결제 품목과 같은 목록에서 센다 — 담은 뒤 판매를 끈 메뉴가 개수에만 남지 않게
  const totalCount = useMemo(
    () => orderedItems.reduce((sum, item) => sum + (counts[item.id] ?? 0), 0),
    [counts, orderedItems],
  )

  const showPaid = paid != null && orderedItems.length === 0
  const cartSummary = orderedItems.map((item) => `${item.name} ${counts[item.id]}`).join(', ')

  // 장바구니가 바뀔 때만 고객 화면에 보낸다 — 메뉴 재조회로는 다시 보내지 않고, 구독 전엔(REST 폴백) 보내지 않는다.
  // 구독 뒤 첫 상태는 고객 화면의 request_sync가 받아 간다.
  useEffect(() => {
    const ch = displayChannelRef.current
    if (!ch || !displaySubscribedRef.current) return
    const m = menuItemsRef.current
    const items = m
      .filter((item) => (counts[item.id] ?? 0) > 0)
      .map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        count: counts[item.id] ?? 0,
        color: item.color,
      }))
    const total = m.reduce((sum, item) => sum + item.price * (counts[item.id] ?? 0), 0)
    ch.send({
      type: 'broadcast',
      event: 'cart_update',
      payload: { items, totalPrice: total },
    })
  }, [counts])

  const increase = useCallback(
    (id: number) =>
      setCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 })),
    [],
  )

  const decrease = useCallback(
    (id: number) =>
      setCounts((prev) => ({
        ...prev,
        [id]: Math.max(0, (prev[id] ?? 0) - 1),
      })),
    [],
  )

  const resetOrder = useCallback(() => {
    countsRef.current = {} // 결제가 곧바로 실패해도(오프라인) '비어 있음'으로 보고 주문을 되돌릴 수 있게
    setCounts({})
    displayChannelRef.current?.send({
      type: 'broadcast',
      event: 'cart_reset',
      payload: {},
    })
  }, [])

  useEffect(() => {
    if (!paid) return undefined
    const id = window.setTimeout(() => setPaid(null), 1800)
    return () => window.clearTimeout(id)
  }, [paid])

  // Esc 한 번에 비우되 되돌릴 수 있게 — 실수로 눌러도 다시 담지 않는다
  const clearWithUndo = useCallback(() => {
    const cleared = countsRef.current
    if (isCartEmpty(cleared)) return
    resetOrder()
    toast('주문을 비웠어요', {
      id: 'cart-cleared',
      duration: 6000,
      action: { label: '되돌리기', onClick: () => setCounts((cur) => mergeCarts(cur, cleared)) },
    })
  }, [resetOrder])

  // 서버가 거절한 결제 — 장바구니를 되돌리고, 직접 닫거나 다시 시도할 때까지 안내를 남긴다.
  // 그 사이 다음 손님 메뉴를 담았으면 덮어쓰지 않는다(실패한 주문은 '다시 시도'로만 살린다).
  const handleCheckoutFailure = (message: string, vars: CheckoutVars, previousCounts?: CartCounts | null) => {
    if (previousCounts && isCartEmpty(countsRef.current)) {
      failedOrderRef.current = { items: vars.items, requestId: vars.requestId }
      setCounts(previousCounts)
    }
    toast.error(message, {
      id: 'checkout-error',
      description: `${formatPrice(vars.totalPrice)}원 주문이에요. 다시 시도해도 두 번 저장되지 않아요.`,
      duration: Infinity,
      closeButton: true,
      action: { label: '다시 시도', onClick: () => checkoutMutation.mutate({ ...vars, retry: true }) },
    })
  }

  const orderQueue = useOrderQueue((count) => {
    toast.dismiss('order-queued')
    toast.success(`보관한 주문 ${count}건을 저장했어요`, { id: 'order-queue-saved' })
    queryClient.invalidateQueries({ queryKey: queryKeys.todayOrdersRecentAll })
    queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesAll })
    queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesByPopup })
    queryClient.invalidateQueries({ queryKey: queryKeys.todayMenuSalesAll })
  })
  const queuedTotal = orderQueue.queue.reduce((sum, o) => sum + o.totalPrice, 0)

  const checkoutMutation = useMutation<
    SaveOrderResponse,
    Error,
    // requestId: 처음 결제할 때 만든 값을 '다시 시도'에서도 그대로 보낸다 — 응답만 잃은 주문이 두 번 저장되지 않게
    // retry: 토스트의 '다시 시도' — 그 사이 담아 둔 다음 손님 장바구니를 지우거나 덮어쓰지 않는다
    CheckoutVars,
    { previousCounts: CartCounts | null }
  >({
    // 기본값(online)이면 인터넷이 끊긴 동안 요청을 보류한 채 '처리 중…'에서 멈춘다 — 바로 실패시켜 알린다
    networkMode: 'always',
    mutationFn: ({ items, totalPrice, cashierName: name, requestId }) =>
      postOrder({ items, totalPrice, cashierName: name, popupId, requestId }),
    onMutate: (vars) => {
      if (vars.retry) return { previousCounts: null }
      const previousCounts = { ...counts }
      resetOrder()
      return { previousCounts }
    },
    onSuccess: (result, vars, context) => {
      if (result.success) {
        // 실패했던 주문이 저장됐다 — 안내를 닫고, 그 주문이 화면에 그대로 남아 있으면 비운다(한 번 더 결제하지 않게)
        if (vars.retry) {
          toast.dismiss('checkout-error')
          // 다음 손님이 똑같은 메뉴를 고른 경우와 헷갈리지 않게, 되돌려 둔 그 주문일 때만 비운다
          if (failedOrderRef.current?.requestId === vars.requestId && isSameCart(countsRef.current, vars.items)) resetOrder()
        }
        displayChannelRef.current?.send({
          type: 'broadcast',
          event: 'checkout_complete',
          payload: {
            items: vars.items.map((item) => ({
              ...item,
              color: menuItems.find((m) => m.id === item.id)?.color,
            })),
            totalPrice: vars.totalPrice,
          },
        })

        // 눈이 가 있는 결제 버튼에서 알린다 — 위쪽 토스트는 폰에서 내비를 가렸다
        setPaid({ amount: vars.totalPrice, nth: result.dailyOrderNumber })
        if (result.orderId != null) {
          ownOrderIdsRef.current.add(result.orderId)
          setRecentOrder({ id: result.orderId, amount: vars.totalPrice })
          if (recentOrderTimerRef.current) clearTimeout(recentOrderTimerRef.current)
          // 서버도 5분을 다시 확인한다 — 화면 타이머는 버튼을 치우는 용도
          recentOrderTimerRef.current = setTimeout(() => setRecentOrder(null), ORDER_CANCEL_WINDOW_MS - 5_000)
        }

        if (result.sales) {
          const { tier: newTier } = getTier(result.sales.totalRevenue)
          const newLv = newTier?.lv ?? 1
          if (newLv > prevTierLvRef.current) {
            fireTierConfetti(newTier!.name)
            toast.success(`🏆 ${newTier!.ko} 달성!`, { duration: 4000, id: 'tier-up' })
          }
          prevTierLvRef.current = newLv
          setTodaySales(result.sales)
          // 응답에 온 합계를 캐시에 바로 넣는다 — 다시 조회하지 않는다
          queryClient.setQueryData(queryKeys.todaySales(popupId), result.sales)
        } else {
          // 주문은 저장됐는데 합계만 못 받은 경우 — 다시 조회한다
          queryClient.invalidateQueries({ queryKey: queryKeys.todaySales(popupId) })
        }
        setFlashKey((k) => k + 1)

        if (lastPaymentTimerRef.current)
          clearTimeout(lastPaymentTimerRef.current)
        setLastPayment({ amount: vars.totalPrice, id: ++lastPaymentIdRef.current })
        lastPaymentTimerRef.current = setTimeout(
          () => setLastPayment(null),
          1200,
        )

        fireConfetti()
        // 실시간 INSERT가 먼저 와서 조회가 진행 중이면 끊지 않고 그걸 쓴다(cancelRefetch: false)
        const opt = { cancelRefetch: false }
        queryClient.invalidateQueries({ queryKey: queryKeys.todayOrdersRecentAll }, opt)
        queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesByPopup }, opt)
        queryClient.invalidateQueries({ queryKey: queryKeys.todayMenuSalesAll }, opt)
      } else {
        handleCheckoutFailure(result.error || '결제 오류가 발생했습니다', vars, context?.previousCounts)
      }
    },
    onError: (_error, vars, context) => {
      // 연결 문제 — 결제는 이미 끝났으니 주문을 기기에 보관하고 다음 손님을 받는다. 연결되면 저절로 저장된다
      const { items, totalPrice: amount, cashierName: name, requestId, paidAt } = vars
      if (!orderQueue.enqueue({ items, totalPrice: amount, cashierName: name, popupId, requestId, paidAt })) {
        handleCheckoutFailure('인터넷이 끊겨 결제를 저장하지 못했어요', vars, context?.previousCounts)
        return
      }
      if (vars.retry) {
        toast.dismiss('checkout-error')
        if (failedOrderRef.current?.requestId === requestId && isSameCart(countsRef.current, items)) resetOrder()
      }
      toast.warning('인터넷이 불안정해 주문을 보관했어요', {
        id: 'order-queued',
        description: '다시 결제하지 마세요. 연결되면 자동으로 저장돼요.',
        duration: 5000,
      })
    },
  })

  // 운영 기간이 아닌 팝업으로 결제 중이면(빨간 경고 띠) 결제 직전에 한 번 더 묻는다.
  // '그래도 결제'를 고르면 이 화면을 새로 띄우기 전까지는 다시 묻지 않는다(줄 선 손님 앞에서 매번 막지 않게).
  const { data: popupEventsAll } = usePopupEventsAll(popupId !== '0')
  const outOfPeriodPopup = useMemo(() => {
    if (!popupEventsAll || popupId === '0') return null
    const p = popupEventsAll.find((e) => String(e.id) === popupId)
    const today = kstToday()
    return p && (today < p.start_date || today > p.end_date) ? p : null
  }, [popupEventsAll, popupId])
  const [periodConfirmOpen, setPeriodConfirmOpen] = useState(false)
  const periodAcceptedRef = useRef(false)

  const handleCancelRecent = async () => {
    if (!recentOrder || cancelling) return
    setCancelling(true)
    const r = await cancelRecentOrder(recentOrder.id, popupId)
    setCancelling(false)
    setCancelConfirmOpen(false)
    if (!r.success || !r.data) {
      toast.error(r.error ?? '결제를 취소하지 못했어요. 다시 해 주세요.')
      if (r.error?.includes('이미 취소') || r.error?.includes('5분')) setRecentOrder(null)
      return
    }
    toast.success(`₩${formatPrice(recentOrder.amount)} 결제를 취소했어요`, { id: 'checkout-cancel' })
    setRecentOrder(null)
    if (recentOrderTimerRef.current) clearTimeout(recentOrderTimerRef.current)
    setTodaySales(r.data)
    queryClient.setQueryData(queryKeys.todaySales(popupId), r.data)
    const { tier } = getTier(r.data.totalRevenue)
    prevTierLvRef.current = tier?.lv ?? 1
    queryClient.invalidateQueries({ queryKey: queryKeys.todayOrdersRecentAll })
    queryClient.invalidateQueries({ queryKey: queryKeys.todaySalesByPopup })
    queryClient.invalidateQueries({ queryKey: queryKeys.todayMenuSalesAll })
  }

  const handleCheckout = () => {
    if (checkoutMutation.isPending) return
    if (totalPrice <= 0) {
      toast.warning(totalPrice < 0 ? '할인 금액이 주문 금액보다 큽니다' : '주문하신 항목이 없습니다')
      return
    }
    if (outOfPeriodPopup && !periodAcceptedRef.current) {
      setPeriodConfirmOpen(true)
      return
    }
    const items = menuItems
      .filter((item) => counts[item.id] > 0)
      .map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        count: counts[item.id],
      }))
    // 실패해서 되돌려 둔 주문을 결제 버튼으로 다시 보내는 경우도 '다시 시도'와 같다
    const failed = failedOrderRef.current && isSameCart(counts, failedOrderRef.current.items) ? failedOrderRef.current : null
    if (failed) toast.dismiss('checkout-error')
    checkoutMutation.mutate({
      items,
      totalPrice,
      cashierName: cashierName ?? undefined,
      requestId: failed?.requestId ?? crypto.randomUUID(),
      paidAt: new Date().toISOString(),
    })
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // 확인창의 엔터가 결제로, Cmd+1(브라우저 탭 이동)이 메뉴 담기로 이어지지 않게
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isOverlayOpen()) return
      const active = document.activeElement
      const isTyping =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          (active as HTMLElement).isContentEditable)
      if (isTyping) return

      if (event.key === 'Escape') {
        event.preventDefault()
        clearWithUndo()
        return
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        if (checkoutDebouncingRef.current) return
        checkoutDebouncingRef.current = true
        // 키 반복·연타만 막는다 — 결제 중복은 isPending이 막는다
        setTimeout(() => {
          checkoutDebouncingRef.current = false
        }, 300)
        checkoutFnRef.current?.()
        return
      }

      if (/^[1-9]$/.test(event.key)) {
        const targetItem = menuItems[Number(event.key) - 1]
        if (!targetItem) return
        event.preventDefault()
        increase(targetItem.id)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [menuItems, clearWithUndo, increase])

  useEffect(() => {
    checkoutFnRef.current = handleCheckout
  })

  return (
    <>
      <NavBar activeCashiers={activeCashiers} />

      <main className="min-h-screen p-3 md:p-5 pb-24 md:pb-5 md:px-8 max-w-[1100px] mx-auto">
        <PopupPeriodWarning popupId={popupId} />
        {/* 결제 대기 헤더 */}
        <motion.header
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="relative rounded-2xl p-3.5 md:p-4 mb-3 bg-[#fff5f5] border border-rose-200 shadow-level-1"
        >
          <button
            onClick={toggleNote}
            title={showNote ? '공유 메모장 숨기기' : '공유 메모장 표시'}
            aria-label="공유 메모장 토글"
            aria-pressed={showNote}
            className={`hidden xl:flex items-center justify-center w-9 h-9 rounded-full border cursor-pointer transition-all duration-200 absolute top-1/2 -right-14 -translate-y-1/2 text-[15px] ${
              showNote
                ? 'bg-primary-700 border-primary-700 text-white shadow-level-1'
                : 'bg-canvas border-hairline text-ink-faint hover:text-ink-muted'
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3v4a1 1 0 0 0 1 1h4" />
              <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" />
              <line x1="9" y1="13" x2="15" y2="13" />
              <line x1="9" y1="17" x2="13" y2="17" />
            </svg>
          </button>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold tracking-[0.04em] px-2 py-0.5 rounded-full bg-rose-500 text-white">
                결제 대기
              </span>
              <span className="text-[12px] font-semibold text-ink-faint">
                {totalCount}개
              </span>
            </div>
            <button
              className="text-[12px] font-bold text-rose-400 border border-rose-200 rounded-lg px-2.5 py-1 bg-canvas cursor-pointer transition-all duration-200 hover:bg-rose-50 active:scale-95 disabled:opacity-40 disabled:cursor-default"
              disabled={totalCount === 0}
              onClick={() => setResetConfirmOpen(true)}
            >
              초기화
            </button>
          </div>
          <motion.div
            key={totalPrice}
            initial={{ opacity: 0.4, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="text-[clamp(22px,6vw,36px)] font-black text-rose-500 leading-[1.1]"
          >
            {formatPrice(totalPrice)}원
          </motion.div>
        </motion.header>

        <div>
          {/* 메뉴 그리드 */}
          <section
            className="grid grid-cols-2 md:grid-cols-3 gap-2 md:gap-2.5 mb-4"
            aria-label="메뉴 목록"
          >
            {menuQuery.isError && menuItems.length === 0 ? (
              <p className="m-0 text-rose-500 text-sm">
                메뉴를 불러오지 못했습니다. 다시 시도해주세요.{' '}
                <button
                  type="button"
                  onClick={() => menuQuery.refetch()}
                  className="underline font-semibold cursor-pointer bg-transparent border-none text-rose-500 p-0"
                >
                  다시 시도
                </button>
              </p>
            ) : (menuQuery.isLoading || menuPending) && menuItems.length === 0 ? (
              <>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} aria-hidden className="rounded-2xl p-3 md:p-3.5 bg-canvas shadow-level-1 h-[92px]">
                    <Skeleton className="h-4 w-3/5 mb-2" />
                    <Skeleton className="h-3 w-2/5" />
                  </div>
                ))}
              </>
            ) : null}
            {menuItems.map((item, index) => (
              <MenuCard
                key={item.id}
                item={item}
                count={counts[item.id] ?? 0}
                shortcutNumber={index + 1}
                onIncrease={increase}
                onDecrease={decrease}
              />
            ))}
          </section>

          {/* 최근 주문 */}
          <section
            className="bg-canvas rounded-2xl mb-4 p-3.5 md:p-4 shadow-level-1 border border-hairline"
            aria-label="최근 주문"
          >
            <h2 className="m-0 mb-3 text-[16px] font-bold text-ink">
              최근 주문
            </h2>
            {recentOrdersQuery.isLoading ? (
              <ListSkeleton rows={3} label="최근 주문 불러오는 중" />
            ) : recentOrdersQuery.isError ? (
              <p className="m-0 text-rose-500 text-sm">
                불러오지 못했습니다. 다시 시도해주세요.{' '}
                <button
                  type="button"
                  onClick={() => recentOrdersQuery.refetch()}
                  className="underline font-semibold cursor-pointer bg-transparent border-none text-rose-500 p-0"
                >
                  다시 시도
                </button>
              </p>
            ) : recentOrders.length === 0 ? (
              <p className="m-0 text-ink-faint text-sm">
                오늘 주문 내역이 없습니다.
              </p>
            ) : (
              <ul className="m-0 p-0 list-none">
                {recentOrders.map((order, index) => (
                  <li
                    key={order.id}
                    className={`py-2.5 ${index !== recentOrders.length - 1 ? 'border-b border-hairline' : ''} ${order.id === recentOrder?.id ? 'animate-row-flash rounded-lg' : ''}`}
                  >
                    <div className="flex justify-between items-center mb-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-ink-muted text-xs font-medium">
                          {formatKSTTime(order.created_at)}
                        </span>
                        {order.cashier_name && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-canvas-soft text-ink-muted">
                            {order.cashier_name}
                          </span>
                        )}
                      </div>
                      <strong className="text-sm font-bold text-primary-700">
                        {formatPrice(order.total_price)}원
                      </strong>
                    </div>
                    <p className="m-0 text-ink-muted text-xs truncate">
                      {order.items.length > 0
                        ? order.items
                            .map((item) => `${item.name} × ${item.quantity}`)
                            .join(', ')
                        : '-'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>


          {showNote && <PosNoteWidget cashierName={cashierName} />}

          {/* 화면 아래 고정 결제 바 — 폰·아이패드(가로/세로)·노트북 모두. 메뉴가 길어도 결제 버튼이 첫 화면에 있다 */}
          {/* iOS Safari에서 position:sticky 요소는 내부 텍스트만 바뀌면 스크롤 전까지 리페인트가
              지연되는 버그가 있다(스크롤하면 정상 표시됨). translateZ(0)로 레이어를 분리해도 간헐적으로
              남아서(2026-10 재발), 바뀌는 숫자는 key로 요소 자체를 새로 만든다 — 위쪽 결제 대기 금액이
              key={totalPrice}로 매번 새 요소라 항상 즉시 보이는 것과 같은 방식이다. 텍스트 노드만 바꾸면
              WebKit이 그 레이어를 다시 그리지 않을 수 있지만, 요소 삽입은 레이아웃·페인트를 반드시 일으킨다. */}
          <div
            className="sticky bottom-0 left-0 right-0 z-30 -mx-3 md:-mx-8"
            style={{ transform: 'translateZ(0)', willChange: 'transform' }}
          >
            <div className="absolute -top-6 inset-x-0 h-6 bg-gradient-to-t from-canvas-soft to-transparent pointer-events-none" />
            {orderQueue.queue.length > 0 && (
              <div className="px-3 md:px-8 pt-2 bg-canvas-soft">
                <PendingOrders
                  queue={orderQueue.queue}
                  total={queuedTotal}
                  flushing={orderQueue.flushing}
                  rejected={orderQueue.rejected}
                  onRetry={orderQueue.flush}
                  onDiscard={orderQueue.discard}
                />
              </div>
            )}
            {recentOrder && !checkoutMutation.isPending && (
              <div className="px-3 md:px-8 pt-2 bg-canvas-soft flex justify-end">
                <button
                  type="button"
                  onClick={() => setCancelConfirmOpen(true)}
                  className="px-3 py-1.5 rounded-full border border-hairline bg-canvas text-[13px] font-semibold text-ink-muted cursor-pointer hover:text-rose-600 hover:border-rose-200 transition"
                >
                  ↩ 직전 결제 취소 · {formatPrice(recentOrder.amount)}원
                </button>
              </div>
            )}
            {/* 담은 메뉴 — 예전엔 메뉴 카드 아래 '주문 상세'에 있어 폰에서는 스크롤해야 보였다. 결제 직전에 눈이 가는 자리에 둔다 */}
            {orderedItems.length > 0 && (
              <div className="px-3 md:px-8 pt-2 bg-canvas-soft">
                <section aria-label="담은 메뉴" className="animate-rise-in rounded-2xl border border-hairline bg-canvas overflow-hidden">
                  <div
                    className={`grid transition-[grid-template-rows,visibility] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${cartOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] invisible'}`}
                  >
                    <ul className="min-h-0 m-0 p-0 list-none max-h-[36dvh] overflow-y-auto overscroll-contain">
                      {orderedItems.map((item) => (
                        <li key={item.id} className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-hairline text-sm">
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <button type="button" onClick={() => decrease(item.id)} aria-label={`${item.name} 하나 빼기`} className="w-10 h-10 shrink-0 rounded-lg border-none bg-canvas-soft text-lg font-semibold cursor-pointer active:bg-canvas-strong">−</button>
                          <strong key={counts[item.id]} className="w-7 text-center tabular-nums">{counts[item.id]}</strong>
                          <button type="button" onClick={() => increase(item.id)} aria-label={`${item.name} 하나 더`} className="w-10 h-10 shrink-0 rounded-lg border-none bg-canvas-soft text-lg font-semibold cursor-pointer active:bg-canvas-strong">+</button>
                          <strong className="w-[76px] shrink-0 pr-2 text-right font-bold text-primary-700 tabular-nums">{formatPrice(item.price * counts[item.id])}원</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCartOpen((v) => !v)}
                    aria-expanded={cartOpen}
                    className="w-full min-h-[40px] px-4 flex items-center gap-3 border-none bg-transparent text-left text-[13px] text-ink-secondary cursor-pointer"
                  >
                    {/* key — 위 결제 버튼 숫자와 같은 이유(iOS Safari 리페인트 지연) */}
                    <span key={cartSummary} className="min-w-0 flex-1 truncate">{cartOpen ? '담은 메뉴' : cartSummary}</span>
                    <span className="shrink-0 inline-flex items-center gap-1 font-semibold text-ink-muted">
                      {cartOpen ? '접기' : '펼치기'}
                      <svg width="10" height="6" viewBox="0 0 12 7" fill="none" aria-hidden="true" className={`transition-transform duration-200 ${cartOpen ? '' : 'rotate-180'}`}><path d="M1 1l5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </span>
                  </button>
                </section>
              </div>
            )}
            {/* pb: 아이폰 홈바(safe-area)와 결제 버튼 겹침 방지 */}
            <div className="px-3 md:px-8 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-canvas-soft flex items-stretch gap-2">
              <button
                type="button"
                onClick={handleCheckout}
                disabled={checkoutMutation.isPending || orderedItems.length === 0}
                className={`flex-1 min-w-0 px-5 py-4 rounded-2xl text-white font-bold flex items-center justify-between gap-3 transition active:scale-[0.99] active:opacity-100 ${
                  showPaid
                    ? 'bg-tint'
                    : 'bg-primary-700 hover:bg-primary-800 shadow-[0_10px_30px_rgba(8,68,49,0.4)] disabled:bg-ink-faint disabled:opacity-60 disabled:shadow-none disabled:cursor-not-allowed'
                }`}
              >
                {showPaid ? (
                  <>
                    <span role="status" className="flex items-center gap-2.5">
                      <span className="animate-pop w-7 h-7 rounded-full bg-white text-tint flex items-center justify-center">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" className="animate-draw-check" /></svg>
                      </span>
                      <span className="text-base">결제 완료{paid?.nth ? ` · 오늘 ${paid.nth}번째` : ''}</span>
                    </span>
                    <span className="text-lg font-black tabular-nums">{formatPrice(paid?.amount ?? 0)}원</span>
                  </>
                ) : (
                  <>
                <span className="flex items-center gap-2.5">
                  <span key={totalCount} className="animate-pop min-w-7 h-7 px-2 rounded-full bg-canvas/20 text-xs font-black flex items-center justify-center tabular-nums">
                    {totalCount}개
                  </span>
                  <span className="text-base">
                    {checkoutMutation.isPending ? '처리 중…' : '결제하기'}
                  </span>
                </span>
                <span key={totalPrice} className="text-lg font-black tabular-nums">
                  {formatPrice(totalPrice)}원
                </span>
                  </>
                )}
              </button>
              {/* 접힌 공유 메모 버튼이 들어오는 자리(md 이상) — 결제 버튼 옆이라 메뉴 카드를 가리지 않는다 */}
              <div id="pos-note-slot" className="hidden md:flex shrink-0" />
            </div>
          </div>
        </div>

        <SalesBanner
          totalRevenue={todaySales.totalRevenue}
          totalOrders={todaySales.totalOrders}
          corrected={todaySales.corrected}
          flashKey={flashKey}
          lastPayment={lastPayment}
          hidden={salesHidden}
          onToggle={toggleSalesHidden}
        />

        <SalesBattle
          rows={battleQuery.data ?? []}
          currentPopupId={popupId && popupId !== '0' ? Number(popupId) : null}
          hidden={salesHidden}
          onToggle={toggleSalesHidden}
        />

        <PosTodaySummary
          rows={battleQuery.data ?? []}
          currentPopupId={popupId && popupId !== '0' ? Number(popupId) : null}
          totalRevenue={todaySales.totalRevenue}
          totalOrders={todaySales.totalOrders}
          corrected={todaySales.corrected}
          hidden={salesHidden}
          onToggle={toggleSalesHidden}
        />


      </main>
      <FloatingEmojis burstKey={flashKey} />
      <ConfirmDialog
        open={resetConfirmOpen}
        title="주문을 초기화할까요?"
        description="현재 담긴 주문 내역이 모두 사라집니다."
        confirmLabel="초기화"
        danger
        onConfirm={() => {
          resetOrder()
          setResetConfirmOpen(false)
        }}
        onClose={() => setResetConfirmOpen(false)}
      />
      <ConfirmDialog
        open={cancelConfirmOpen}
        title="직전 결제를 취소할까요?"
        description={recentOrder ? `${formatPrice(recentOrder.amount)}원 결제가 오늘 매출에서 빠져요. 결제 후 5분 안에만 취소할 수 있어요.` : undefined}
        confirmLabel="결제 취소"
        cancelLabel="그대로 두기"
        danger
        busy={cancelling}
        onConfirm={() => { void handleCancelRecent() }}
        onClose={() => setCancelConfirmOpen(false)}
      />
      <ConfirmDialog
        open={periodConfirmOpen}
        title={`${withRo(outOfPeriodPopup?.name ?? '')} 결제할까요?`}
        description="운영 기간이 아닌 팝업이에요. 이대로 결제하면 이 팝업 매출로 저장됩니다. 위 빨간 안내에서 오늘 팝업으로 바꿀 수 있어요."
        confirmLabel="그래도 결제"
        danger
        onConfirm={() => {
          periodAcceptedRef.current = true
          setPeriodConfirmOpen(false)
          handleCheckout()
        }}
        onClose={() => setPeriodConfirmOpen(false)}
      />
    </>
  )
}
