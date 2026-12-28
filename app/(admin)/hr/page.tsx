import HrPageClient from './_components/HrPageClient';
import type { InitialRoster } from './_components/HrPageClient';
import { fetchStaffProfiles } from '@/app/actions/staff';
import { fetchAllUserProfiles, fetchResidentIdsForHr } from '@/app/actions/workers';
import { fetchPopupEvents, fetchPopupClosedDays } from '@/app/actions/schedule';
import { fetchAllRosterShifts, fetchRosterRange } from '@/app/actions/roster';
import type { RosterUnit } from '@/app/actions/roster';
import { fetchContractedStaffIds } from '@/app/actions/contracts';
import { fetchStaffPopupAssignments } from '@/app/actions/staffPopups';
import { cookies } from 'next/headers';
import { POPUP_ID_KEY } from '@/lib/storage-keys';
import { kstYearMonth, kstToday, ymdToDateStr, monthEndDateStr } from '@/lib/date';
import { pickOngoingPopup } from '@/lib/staffing';

// 서버 컴포넌트에서 서버 액션 함수를 직접 호출하면 HTTP 왕복 없이 in-process로 병렬 실행된다.
// 클라이언트 마운트 후 호출하던 기존 방식은 Next.js가 액션 POST를 직렬화하는 데다
// 요청마다 proxy.ts의 getUser() 인증 왕복이 붙어 초기 로딩이 수 초씩 걸렸다.
async function getHrBootstrap() {
  // 팝업 목록은 달력 초기 단위(캐셔=첫 활성 팝업) 결정에 필요해 먼저 조회
  const popupsRes = await fetchPopupEvents();
  const popups = popupsRes.success ? (popupsRes.data ?? []) : [];
  const visiblePopups = popups.filter(p => p.is_active !== false);

  // RosterCalendar의 초기 상태와 동일한 단위·당월(KST)을 프리페치 — 단위·월이 어긋나면 클라이언트가 무시하고 직접 조회
  // 캐셔 기본 팝업은 오늘 날짜가 기간에 포함된(진행 중인) 팝업 — 없으면 목록 첫 번째로 fallback
  // 여러 곳이 진행 중이면 지금 로그인한 근무지가 먼저다
  const currentId = Number((await cookies()).get(POPUP_ID_KEY)?.value) || null;
  const ongoingPopup = pickOngoingPopup(visiblePopups, kstToday(), currentId);
  const initialUnit: RosterUnit = visiblePopups.length > 0
    ? { staffRole: 'cashier', popupId: (ongoingPopup ?? visiblePopups[0]).id }
    : { staffRole: 'kitchen', popupId: null };
  const { y, m } = kstYearMonth(); // m은 0-indexed — 클라이언트 cursor.m과 동일 기준
  const monthStart = ymdToDateStr(y, m, 1);
  const monthEnd = monthEndDateStr(y, m);

  const [staffRes, profileRes, residentRes, shiftsRes, contractedRes, rosterRes, staffPopupRes, closedRes] = await Promise.all([
    fetchStaffProfiles(),
    fetchAllUserProfiles(),
    fetchResidentIdsForHr(),
    fetchAllRosterShifts(),
    fetchContractedStaffIds(),
    fetchRosterRange(initialUnit, monthStart, monthEnd),
    fetchStaffPopupAssignments(),
    fetchPopupClosedDays(undefined, monthStart, monthEnd),
  ]);

  const initialRoster: InitialRoster | null =
    rosterRes.success && rosterRes.data ? { unit: initialUnit, y, m, data: rosterRes.data, closedDays: closedRes.success ? closedRes.data ?? [] : null } : null;

  return {
    initialStaff: staffRes.success ? (staffRes.data ?? []) : [],
    initialUserProfiles: profileRes.success ? (profileRes.data ?? []) : [],
    // 주민번호 원문 — 인사탭은 admin 전용 경로이고, 열람 사실은 fetchResidentIdsForHr가 감사 로그로 남긴다
    initialResidentIds: residentRes.success ? (residentRes.data ?? {}) : {},
    initialPopups: popups,
    initialShifts: shiftsRes.success ? (shiftsRes.data ?? []) : [],
    initialContractedIds: contractedRes.success ? (contractedRes.data ?? []) : [],
    initialStaffPopupAssignments: staffPopupRes.success ? (staffPopupRes.data ?? []) : [],
    initialRoster,
  };
}

// 통계 '오늘 할 일'에서 바로 들어오는 주소 — /hr?tab=payroll&popup=12
export default async function HrPage({ searchParams }: { searchParams: Promise<{ tab?: string; popup?: string }> }) {
  const [bootstrap, { tab, popup }] = await Promise.all([getHrBootstrap(), searchParams]);
  return <HrPageClient {...bootstrap} initialTab={tab} initialPayrollPopupId={Number(popup) || undefined} />;
}
