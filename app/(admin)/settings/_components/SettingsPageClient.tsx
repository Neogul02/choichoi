'use client';

import { useState } from 'react';
import NavBar from '@/components/NavBar';
import { LargeTitle, Segmented } from '@/components/ios';
import type { MenuItem } from '@/types/database';
import MenuManagementSection, { type InitialSelling } from './MenuManagementSection';
import PopupManagementSection from './PopupManagementSection';
import UserManagementSection from './UserManagementSection';
import DevToolsSection from './DevToolsSection';

type ActiveTab = 'menu' | 'popups' | 'users' | 'devtools';

// 탭 순서 = 쓰는 빈도 순. 폰 폭(375px)에서 네 칸이 한 줄에 들어가도록 짧게 부른다.
const TABS: readonly (readonly [ActiveTab, string])[] = [
  ['menu', '메뉴'],
  ['popups', '팝업'],
  ['users', '유저'],
  ['devtools', '개발'],
];

/**
 * openPopupId가 있으면(통계 '오늘 할 일'에서 온 경우) 팝업 탭에서 그 팝업을 바로 연다.
 * 설정 — 사장님이 주로 폰으로 보는 화면이라 직원 화면(MY)과 같은 iOS 그룹 목록으로 짠다.
 * 줄에는 이름·상태 스위치만 두고, 고치기·지우기는 줄을 눌러 여는 시트에서 한다.
 */
export default function SettingsPageClient({ initialMenuItems, initialSelling, openPopupId }: { openPopupId?: number; initialMenuItems: MenuItem[] | null; initialSelling: InitialSelling }) {
  const [activeTab, setActiveTab] = useState<ActiveTab>(openPopupId ? 'popups' : 'menu');

  return (
    <>
      <NavBar />
      <main className="min-h-screen bg-grouped pb-16 select-text">
        <div className={`mx-auto px-4 ${activeTab === 'devtools' ? 'max-w-[1100px]' : 'max-w-[640px]'}`}>
          <div className="pt-3 lg:pt-5">
            <LargeTitle title="설정" />
          </div>
          {/* 탭 — 긴 목록을 내려도 바꿀 수 있게 위에 붙는다 */}
          <div className="sticky top-0 z-20 -mx-4 px-4 py-2 glass">
            <div className={activeTab === 'devtools' ? 'max-w-[608px]' : ''}>
              <Segmented<ActiveTab> options={TABS} value={activeTab} onChange={setActiveTab} label="설정 항목" />
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-7">
            {/* 메뉴는 탭을 옮겨도 살려 둔다 — 다시 마운트하면 서버가 처음 내려준 목록으로 되돌아가 방금 고친 내용이 사라져 보인다 */}
            <div className={activeTab === 'menu' ? 'contents' : 'hidden'}>
              <MenuManagementSection initialMenuItems={initialMenuItems} initialSelling={initialSelling} />
            </div>
            {activeTab === 'popups' && <PopupManagementSection openPopupId={openPopupId} />}
            {activeTab === 'users' && <UserManagementSection />}
            {activeTab === 'devtools' && <DevToolsSection />}
          </div>
        </div>
      </main>
    </>
  );
}
