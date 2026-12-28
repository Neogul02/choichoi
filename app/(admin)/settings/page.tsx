import { cookies } from 'next/headers';
import { fetchPopupMenuHidden, fetchPopupMenuPrices, getAllMenu } from '@/app/actions/menu';
import { fetchPopupEvents } from '@/app/actions/schedule';
import { POPUP_ID_KEY } from '@/lib/storage-keys';
import SettingsPageClient from './_components/SettingsPageClient';

// 정적 프리렌더 방지 — 요청마다 최신 메뉴를 조회해 내려준다 (hr 패턴)
export const dynamic = 'force-dynamic';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ popup?: string }> }) {
  // 팝업별 판매·가격까지 한 번에 — 화면에서 따로 부르면 서버 액션이 한 줄로 서서 스위치가 1초쯤 늦게 떴다
  const [res, popups, hidden, prices, cookieStore] = await Promise.all([
    getAllMenu(), fetchPopupEvents(), fetchPopupMenuHidden(), fetchPopupMenuPrices(), cookies(),
  ]);
  const { popup } = await searchParams;
  return (
    <SettingsPageClient
      openPopupId={Number(popup) || undefined}
      initialMenuItems={res.success ? res.data ?? [] : null}
      initialSelling={{ popups, hidden, prices, currentPopupId: Number(cookieStore.get(POPUP_ID_KEY)?.value) || null }}
    />
  );
}
