'use client';

import PopupSwitcher from './PopupSwitcher';
import { FEATURES } from '@/lib/features';
import { hardNavigate } from '@/lib/hardNavigate';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { usePresence, type PresenceUser } from '@/hooks/usePresence';
import { createSupabaseBrowserClient } from '@/lib/supabase-browser';
import { withTimeout } from '@/lib/utils';
import ConfirmDialog from '@/components/ConfirmDialog';
import { isStaffView, setStaffView } from '@/lib/staff-view';
import type { UserAppRole } from '@/types/database';
import { MY_TODO_EVENT, MY_TODO_KEY, saveMyTodoCount } from '@/lib/myTodo';
import { CASHIER_NAME_KEY, POPUP_NAME_KEY, APP_ROLE_KEY, WORKER_ROLE_KEY, clearChoichoiStorage } from '@/lib/storage-keys';

function toAppRole(value: unknown): UserAppRole {
  return value === 'admin' ? 'admin' : value === 'manager' ? 'manager' : 'user';
}

// MY 할 일은 세션에 한 번만 묻고, 그 뒤로는 MY 화면이 바뀔 때마다 알려 준다(lib/myTodo)
function readTodoCount(): number | null {
  try {
    const v = sessionStorage.getItem(MY_TODO_KEY);
    return v == null ? null : Number(v);
  } catch { return null; }
}

const NAV_COLLAPSED_KEY = 'choichoi_nav_collapsed';
// user_profiles 이름 재조회를 브라우저 세션당 1회로 제한 — NavBar는 모든 페이지에서 마운트되므로
// 매 이동마다 SELECT가 나가던 것을 캐시 우선으로 바꾼다
const PROFILE_SYNCED_KEY = 'choichoi_profile_synced';

const ALL_NAV_LINKS = [
  { href: '/pos', label: 'POS', minRole: 'user' },
  { href: '/stats', label: '통계', minRole: 'admin' },
  { href: '/hr', label: '인사', minRole: 'admin' },
  { href: '/attendance', label: '출근부', minRole: 'admin' },
  // 재고 탭은 일시 비활성(lib/features) — 다시 켜면 메뉴에 돌아온다
  ...(FEATURES.inventory ? [{ href: '/inventory', label: '재고', minRole: 'user' } as const] : []),
  { href: '/schedule', label: '내 근무', minRole: 'user' },
  { href: '/my', label: 'MY', minRole: 'user' },
  { href: '/settings', label: '설정', minRole: 'admin' },
] as const;

/** 직원이 못 여는 화면 — 여기서 직원 화면으로 바꾸면 직원의 첫 화면으로 보낸다 */
const isAdminPath = (path: string) => ALL_NAV_LINKS.some(l => l.minRole === 'admin' && path.startsWith(l.href));

/** 관리자 계정에만 보이는 관리자 ↔ 직원 화면 전환. 글자는 눌렀을 때 바뀔 화면이고, 직원 화면으로 보는 동안은 색을 채운다 */
function ViewSwitchButton({ staffView, busy, onClick }: { staffView: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={staffView ? '지금 직원 화면으로 보는 중 — 관리자 화면으로 돌아가기' : '직원에게 보이는 화면으로 바꿔 보기'}
      className={`shrink-0 flex items-center gap-1 h-8 px-2.5 rounded-full border-none text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors duration-150 disabled:opacity-50 ${
        staffView ? 'bg-label text-white hover:opacity-80' : 'bg-fill text-label-2 hover:text-label'
      }`}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="17 2 21 6 17 10" />
        <path d="M3 12V9a3 3 0 0 1 3-3h15" />
        <polyline points="7 22 3 18 7 14" />
        <path d="M21 12v3a3 3 0 0 1-3 3H3" />
      </svg>
      {staffView ? '관리자 화면' : '직원 화면'}
    </button>
  );
}

const ROLE_RANK: Record<UserAppRole, number> = { user: 0, manager: 1, admin: 2 };

export default function NavBar({ activeCashiers: activeCashiersProp }: { activeCashiers?: PresenceUser[] } = {}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  // 계정의 역할 그대로 — 직원 화면으로 보는 중이어도 'admin'이라 되돌아오는 버튼이 남는다
  const [role, setRole] = useState<UserAppRole>('user');
  const [staffView, setStaffViewState] = useState(false);
  const [switchingView, setSwitchingView] = useState(false);
  // 주방으로 접속했으면 POS 탭을 감춘다 — 주방 인원은 결제를 치지 않는다.
  // localStorage는 서버 렌더 때 없으므로 effect에서 읽어 hydration 불일치를 피한다.
  const [isKitchen, setIsKitchen] = useState(false);
  // 주방 출근부 키오스크 계정 — 출근부 탭 하나만 보인다(그 외 경로는 proxy.ts가 돌려보낸다)
  const [isKiosk, setIsKiosk] = useState(false);
  const [cashierName, setCashierName] = useState<string | null>(null);
  const [popupName, setPopupName] = useState<string | null>(null);
  const [myTodo, setMyTodo] = useState(0);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const ownActiveCashiers = usePresence(activeCashiersProp !== undefined ? null : cashierName);
  const activeCashiers = activeCashiersProp ?? ownActiveCashiers;

  // 저장된 값(접힘·이름·근무지·역할)은 화면을 그리기 전에 반영한다 — useEffect면 기본값으로 한 번 그려진 뒤
  // 바뀌어 내비가 깜빡이고 높이가 흔들렸다. NavBar는 페이지마다 새로 마운트되므로 이동할 때마다 그 일이 있었다.
  useLayoutEffect(() => {
    try {
      setCollapsed(localStorage.getItem(NAV_COLLAPSED_KEY) === 'true');
      setCashierName(localStorage.getItem(CASHIER_NAME_KEY));
      setPopupName(localStorage.getItem(POPUP_NAME_KEY));
      // 마지막으로 확인된 역할을 즉시 적용 — 아래 세션 조회가 실패해도 관리자 탭이 사라지지 않는다
      const cachedRole = localStorage.getItem(APP_ROLE_KEY);
      if (cachedRole === 'admin' || cachedRole === 'manager') setRole(cachedRole);
      if (cachedRole === 'kiosk') setIsKiosk(true);
      setStaffViewState(isStaffView());
      setIsKitchen(localStorage.getItem(WORKER_ROLE_KEY) === 'kitchen');
      setMyTodo(readTodoCount() ?? 0);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {

    const supabase = createSupabaseBrowserClient();

    const applyRole = (value: unknown) => {
      const appRole = toAppRole(value);
      setRole(appRole);
      setIsKiosk(value === 'kiosk');
      try { localStorage.setItem(APP_ROLE_KEY, value === 'kiosk' ? 'kiosk' : appRole); } catch { /* ignore */ }
    };

    const loadProfile = async () => {
      // getUser()는 마운트마다 네트워크 왕복이라 간헐적으로 실패하면 role이 'user'로
      // 남아 관리자 탭이 사라졌다 — 로컬 세션 기반 getSession()으로 대체하고,
      // 실패 시에는 위에서 적용한 캐시 역할을 그대로 유지한다.
      let session: Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session'] = null;
      try {
        ({ data: { session } } = await withTimeout(supabase.auth.getSession(), 5000, '권한 확인'));
      } catch { return; }
      if (!session) return;
      applyRole(session.user.app_metadata?.role);

      // 이름이 캐시돼 있고 이 세션에서 이미 동기화했다면 네트워크 조회 생략
      try {
        if (localStorage.getItem(CASHIER_NAME_KEY) && sessionStorage.getItem(PROFILE_SYNCED_KEY)) return;
      } catch { /* ignore */ }

      const { data: profile } = await supabase
        .from('user_profiles')
        .select('name')
        .eq('id', session.user.id)
        .maybeSingle()
      const displayName = profile?.name
        ?? session.user.user_metadata?.name
        ?? session.user.email?.split('@')[0]
        ?? null
      if (displayName) {
        try { localStorage.setItem(CASHIER_NAME_KEY, displayName) } catch { /* ignore */ }
        setCashierName(displayName)
      }
      try { sessionStorage.setItem(PROFILE_SYNCED_KEY, '1') } catch { /* ignore */ }
    }
    loadProfile()

    // 콜백이 세션을 직접 전달하므로 getUser() 재조회가 필요 없다
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        try {
          localStorage.removeItem(APP_ROLE_KEY);
          sessionStorage.removeItem(PROFILE_SYNCED_KEY);
          sessionStorage.removeItem(MY_TODO_KEY);
        } catch { /* ignore */ }
        setRole('user');
        setIsKiosk(false);
      } else if (session) {
        applyRole(session.user.app_metadata?.role);
      }
      // 그 외 세션 없는 이벤트에서는 캐시 역할 유지 (일시적 상태로 탭이 사라지지 않도록)
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    try { setIsKitchen(localStorage.getItem(WORKER_ROLE_KEY) === 'kitchen'); } catch { /* ignore */ }
  }, [pathname]);

  useEffect(() => {
    const onChange = (e: Event) => setMyTodo((e as CustomEvent<number>).detail);
    window.addEventListener(MY_TODO_EVENT, onChange);
    // 첫 화면의 주문·조회를 먼저 보내고 묻는다
    const timer = readTodoCount() == null ? setTimeout(() => {
      fetch('/api/my/todo').then(r => r.json()).then(r => { if (r.success) saveMyTodoCount(r.data); }).catch(() => {});
    }, 1500) : undefined;
    return () => { window.removeEventListener(MY_TODO_EVENT, onChange); clearTimeout(timer); };
  }, []);

  const shownRole: UserAppRole = role === 'admin' && staffView ? 'user' : role;
  const visibleLinks = useMemo(
    () => ALL_NAV_LINKS.filter((l) =>
      isKiosk
        ? l.href === '/attendance'
        : ROLE_RANK[shownRole] >= ROLE_RANK[l.minRole] && !(isKitchen && l.href === '/pos'),
    ),
    [shownRole, isKitchen, isKiosk]
  );

  // 폰에서 탭이 넘치면 지금 화면의 탭이 보이게 민다 — '설정'에 있어도 탭이 잘려 어디인지 알 수 없었다
  const tabListRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const list = tabListRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !active) return;
    const l = list.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    if (a.left < l.left || a.right > l.right) list.scrollLeft += a.left - l.left - (l.width - a.width) / 2;
  }, [pathname, visibleLinks, collapsed]);

  const currentIndex = visibleLinks.findIndex(l => pathname?.startsWith(l.href));
  const navDirection = (href: string): string[] | undefined => {
    const target = visibleLinks.findIndex(l => l.href === href);
    if (currentIndex < 0 || target < 0 || target === currentIndex) return undefined;
    return [target > currentIndex ? 'nav-forward' : 'nav-back'];
  };

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(NAV_COLLAPSED_KEY, String(next)); } catch { /* ignore */ }
      // layout.tsx의 첫 그림용 표식도 같이 — 남아 있으면 CSS가 펼친 헤더를 숨긴다
      if (next) document.documentElement.dataset.navCollapsed = '1';
      else delete document.documentElement.dataset.navCollapsed;
      return next;
    });
  };

  // 서버가 내려준 데이터·캐시가 모두 역할에 묶여 있어 새로 띄운다
  const switchView = () => {
    setSwitchingView(true);
    const next = !staffView;
    setStaffView(next);
    try { sessionStorage.removeItem(MY_TODO_KEY); } catch { /* ignore */ }
    const path = window.location.pathname;
    hardNavigate(next && isAdminPath(path) ? (isKitchen ? '/schedule' : '/pos') : path);
  };

  const confirmLogout = () => {
    clearChoichoiStorage();
    try { sessionStorage.removeItem(PROFILE_SYNCED_KEY); sessionStorage.removeItem(MY_TODO_KEY); } catch { /* ignore */ }
    // signOut 응답을 기다리지 않고 즉시 이동한다 — 호출이 멈추거나 느려도
    // /pos에 머무는 일 없이 항상 역할 선택 화면(/)으로 보낸다.
    try {
      createSupabaseBrowserClient().auth.signOut().catch(() => {});
    } catch { /* ignore */ }
    hardNavigate('/');
  };

  return (
    <>
      {/* 화면 전환 때 내비는 제자리에 둔다(globals.css site-nav) — 내용만 움직여야 어디로 갔는지 읽힌다 */}
      <div className="relative z-30" style={{ viewTransitionName: 'site-nav' }}>
        {/* 접어 둔 사람의 첫 그림(하이드레이션 전)은 layout.tsx 스크립트가 <html data-nav-collapsed>로 숨긴다(globals.css) */}
        <div>
        <AnimatePresence initial={false}>
          {!collapsed && (
            <motion.header
              key="navbar"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              data-nav-header
              className="overflow-hidden glass shadow-[inset_0_-0.5px_0_rgba(60,60,67,0.29)]"
            >
              <div className="px-3 lg:px-5 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-0">
                {/* 1단: 로고 + 접속자 + 모바일 전용 액션 — 높이 고정(h-9): 늦게 채워지는 이름·근무지 배지가 줄 높이를 바꾸지 않게 */}
                <div className="flex h-9 items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Link href={visibleLinks[0]?.href ?? '/my'} className="m-0 text-[20px] lg:text-[22px] font-bold tracking-[-0.02em] text-label shrink-0 no-underline hover:opacity-70 transition-opacity">ChoiChoi</Link>
                    {/* 근무지 배지 — 눌러서 로그아웃 없이 바꾼다(권한은 서버가 확인) */}
                    {popupName && <PopupSwitcher popupName={popupName} />}
                    {activeCashiers.length > 0 && (
                      <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                        <span className="hidden lg:inline text-[12px] text-label-3 shrink-0">접속 중</span>
                        <div className="flex gap-2 flex-nowrap whitespace-nowrap">
                          {activeCashiers.map((u) => (
                              <span
                                key={u.name}
                                className="flex items-center gap-1 text-[12px] text-label-2"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-tint" />
                                {u.name}
                              </span>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 모바일 전용 우측 액션 */}
                  <div className="flex lg:hidden items-center gap-1.5 shrink-0">
                    {role === 'admin' && <ViewSwitchButton staffView={staffView} busy={switchingView} onClick={switchView} />}
                    {/* PWA(홈 화면 앱)에는 브라우저 새로고침 UI가 없어 전체 리로드 버튼 제공 */}
                    <button
                      onClick={() => window.location.reload()}
                      title="새로고침"
                      aria-label="새로고침"
                      className="flex items-center justify-center w-8 h-8 rounded-full bg-transparent text-label-2 hover:bg-fill hover:text-label border-none cursor-pointer transition-colors duration-150"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
                        <polyline points="21 3 21 9 15 9"/>
                      </svg>
                    </button>
                    <button
                      onClick={() => setShowLogoutConfirm(true)}
                      title="로그아웃"
                      aria-label="로그아웃"
                      className="flex items-center justify-center w-8 h-8 rounded-full bg-transparent text-label-2 hover:bg-fill hover:text-danger border-none cursor-pointer transition-colors duration-150"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                        <polyline points="16 17 21 12 16 7"/>
                        <line x1="21" y1="12" x2="9" y2="12"/>
                      </svg>
                    </button>
                  </div>
                </div>

                {/* 2단: 네비게이션 + 데스크탑 전용 액션 */}
                <div className="flex h-9 items-center justify-between lg:justify-end gap-2 min-w-0">
                  <nav className="min-w-0 flex-1 lg:flex-initial">
                    <ul ref={tabListRef} className="flex gap-0.5 sm:gap-1.5 lg:gap-2 m-0 p-0 list-none flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {visibleLinks.map(({ href, label }) => (
                        <li key={href}>
                          <Link
                            href={href}
                            // 탭 순서대로 오른쪽이면 앞으로, 왼쪽이면 뒤로 — 슬라이드 방향이 메뉴 위치와 맞는다
                            transitionTypes={navDirection(href)}
                            aria-current={pathname === href ? 'page' : undefined}
                            // 화면이 바뀔 때 초록 칸이 새 탭 자리로 미끄러진다(globals.css nav-pill)
                            style={pathname === href ? { viewTransitionName: 'nav-pill' } : undefined}
                            className={`block px-2.5 sm:px-3 py-1.5 lg:px-3.5 text-[14px] lg:text-[15px] rounded-full no-underline font-medium transition-colors duration-150 whitespace-nowrap ${
                              pathname === href
                                ? 'bg-tint text-white'
                                : 'bg-transparent text-label-2 hover:bg-fill hover:text-label'
                            }`}
                          >
                            {label}
                            {href === '/my' && myTodo > 0 && pathname !== '/my' && (
                              <span className="ml-1 inline-block h-2 w-2 rounded-full bg-danger align-[2px]" role="img" aria-label={`할 일 ${myTodo}개`} />
                            )}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </nav>

                  {/* 데스크탑 전용 우측 액션 */}
                  <div className="hidden lg:flex items-center gap-2">
                    <div className="w-px h-5 bg-separator shrink-0" />
                    {role === 'admin' && <ViewSwitchButton staffView={staffView} busy={switchingView} onClick={switchView} />}
                    <button
                      onClick={() => setShowLogoutConfirm(true)}
                      title="로그아웃"
                      aria-label="로그아웃"
                      className="shrink-0 flex items-center justify-center w-8 h-8 rounded-full bg-transparent text-label-2 hover:bg-fill hover:text-danger border-none cursor-pointer transition-colors duration-150"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                        <polyline points="16 17 21 12 16 7"/>
                        <line x1="21" y1="12" x2="9" y2="12"/>
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            </motion.header>
          )}
        </AnimatePresence>
        </div>

        {/* 접기 손잡이는 헤더 아래에 겹쳐 띄운다 — 줄을 따로 차지하면 헤더와 화면 사이에 빈 띠가 생겼다 */}
        <div className={`pointer-events-none absolute inset-x-0 top-full flex h-0 px-3 ${pathname === '/pos' ? 'justify-center' : 'justify-end'}`}>
          {/* 손잡이(w-9 h-4)보다 넓은 히트 영역 — 아래 화면을 최소한으로 덮는다 */}
          <button
            onClick={toggle}
            aria-label={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
            className="pointer-events-auto flex items-start justify-center w-11 h-7 shrink-0 group cursor-pointer bg-transparent border-none p-0"
          >
            <span className="flex items-center justify-center w-9 h-4 rounded-b-[8px] glass shadow-[inset_0_-0.5px_0_rgba(60,60,67,0.29)] group-hover:bg-fill transition-colors">
              <motion.svg
                animate={{ rotate: collapsed ? 180 : 0 }}
                transition={{ duration: 0.22, ease: 'easeInOut' }}
                width="12"
                height="6"
                viewBox="0 0 12 6"
                fill="none"
                className="text-ink-faint group-hover:text-ink-muted transition-colors"
              >
                <path d="M1 5L6 1L11 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </motion.svg>
            </span>
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={showLogoutConfirm}
        title="로그아웃하시겠습니까?"
        description="다시 로그인해야 이용할 수 있습니다."
        confirmLabel="로그아웃"
        danger
        onConfirm={confirmLogout}
        onClose={() => setShowLogoutConfirm(false)}
      />
  </>
  );
}
