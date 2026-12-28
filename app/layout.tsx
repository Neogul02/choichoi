import type { Metadata, Viewport } from 'next';
import { SpeedInsights } from '@vercel/speed-insights/next';
// 셀프호스팅 Pretendard (dynamic subset) — CDN 렌더 블로킹 제거, 폰트 파일은 빌드 시 번들에 포함
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './globals.css';
import localFont from 'next/font/local';
import Providers from './providers';
import { cookies } from 'next/headers';
import PasswordGate, { type GateInitial } from './password-gate';
import { kakaoEnabled } from '@/lib/kakao';
import { getAuthUser } from '@/app/actions/_base';
import { fetchActivePopupEvents } from '@/app/actions/schedule';
import { POPUP_ID_KEY } from '@/lib/storage-keys';

// 화면 문구 글자만 모은 Pretendard 한 파일(scripts/build-core-font.py) — 미리 받아 두면 화면마다 조각 8~14개를 받지 않는다.
// 여기 없는 글자(이름·메뉴 일부)는 위 다이내믹 서브셋이 이어받는다(globals.css font-family 순서).
const coreFont = localFont({ src: './fonts/choichoi-core.woff2', weight: '45 920', display: 'swap', variable: '--font-core', adjustFontFallback: false });

export const metadata: Metadata = {
  title: 'ChoiChoi POS',
  description: 'choichoi POS System',
  icons: { icon: '/icons/favicon-64.png', apple: '/icons/apple-touch-icon.png' },
  manifest: '/manifest.json',
  // 홈 화면에 추가했을 때 사파리 주소창 없이 standalone 앱처럼 열리게 함
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'ChoiChoi' },
};

// viewportFit: cover — 이게 없으면 env(safe-area-inset-*)가 항상 0으로 계산돼
// 아이폰 홈 인디케이터 회피 코드(POS 결제바, stats 모달 등)가 무효화된다.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 입력칸 누를 때 화면 확대 방지 — 예전엔 iOS에만 스크립트로 붙였는데, Next가 head의 viewport meta를
  // 다시 그리면서 값이 지워지고 삼성 인터넷 등 안드로이드 브라우저도 확대돼 계속 확대됐다(2026-12-10).
  // 처음부터 meta에 넣는다. globals.css의 입력 글자 16px과 짝.
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#084431',
  // 다크모드 미지원 — 기기가 다크모드여도(크롬·삼성 인터넷의 자동 어둡게 포함) 항상 밝은 화면으로 그린다.
  // POS 색 배지·금액이 강제로 반전돼 안 보이던 문제(2026-11-26). globals.css의 color-scheme과 짝.
  colorScheme: 'only light',
};

// 로그인 게이트의 첫 렌더를 서버에서 정한다(password-gate.tsx GateInitial 참고).
// getClaims()는 JWT를 로컬 검증해 네트워크 왕복이 없다. 판정은 화면 표시용일 뿐이고 권한은 proxy.ts가 건다.
async function getGateInitial(): Promise<GateInitial> {
  const [user, cookieStore] = await Promise.all([getAuthUser(), cookies()]);
  if (!user) {
    // 로그인 폼에 근무지 목록을 실어 보낸다 — 화면이 뜬 뒤 따로 받으면 그동안 '주방'만 보인다
    const popups = await fetchActivePopupEvents();
    return { checked: true, authed: false, popups: popups.success ? popups.data ?? [] : undefined };
  }
  // 세션은 있지만 이 세션에서 관리자 코드를 통과하지 않았다 — 서버는 일반 user로 보므로 코드부터 다시 묻는다
  if (user.adminCodePending) return { checked: true, authed: false, adminCodePending: true };
  if (!cookieStore.get(POPUP_ID_KEY)?.value) return { checked: false, authed: false };
  return { checked: true, authed: true };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const gateInitial = await getGateInitial();
  return (
    // suppressHydrationWarning(html) — 아래 스크립트가 하이드레이션 전에 data-nav-collapsed를 붙인다
    <html lang="ko" className={coreFont.variable} suppressHydrationWarning>
      <head>
        {/* 내비를 접어 둔 사람은 첫 그림부터 접힌 상태로 — React가 깨어나기 전에 펼쳐졌다 접히며 화면이 흔들리던 것 방지 */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('choichoi_nav_collapsed')==='true')document.documentElement.dataset.navCollapsed='1'}catch(e){}" }} />
      </head>
      {/* suppressHydrationWarning — 브라우저 확장이 React 하이드레이션 전에 <body>에 제 표식을
          심는다(`__processed_<uuid>__="true"` 같은 속성). 확장이 고친 DOM이 React에게는 "서버가 보낸
          HTML"로 보여 매번 하이드레이션 불일치로 잡힌다. 우리 코드는 <body>에 속성을 하나도 주지 않으므로
          여기서 가릴 진짜 불일치가 없다.
          이 플래그는 **이 엘리먼트 한 개**의 속성·텍스트에만 적용되고 자식 트리는 그대로 검사된다 —
          앱 안의 실제 하이드레이션 버그를 덮지 않는다. */}
      <body suppressHydrationWarning>
        <Providers>
          <PasswordGate initial={gateInitial} kakao={kakaoEnabled()}>{children}</PasswordGate>
        </Providers>
        <SpeedInsights />
      </body>
    </html>
  );
}
