'use client';

import dynamic from 'next/dynamic';
import { useCallback, useMemo, useRef, useState } from 'react';
import SlideTabs from '@/components/SlideTabs';
import NavBar from '@/components/NavBar';
import ConfirmDialog from '@/components/ConfirmDialog';
import { showMsg } from '@/lib/toast';
import {
  createStaffProfile, updateStaffProfile,
  updateStaffStatus, deleteStaffProfile, updateStaffOrder,
} from '@/app/actions/staff';
import type { StaffProfileInput } from '@/app/actions/staff';
import type { UserProfile } from '@/app/actions/workers';
import type { RosterUnit, RosterMonthData } from '@/app/actions/roster';
import { fetchContractedStaffIds, type ContractedPair } from '@/app/actions/contracts';
import { assignStaffToPopup } from '@/app/actions/staffPopups';
import type { StaffProfile, StaffStatus, StaffRole, RosterShift, PopupEvent, PopupClosedDay, StaffPopupAssignment } from '@/types/database';
import StaffFormModal from './StaffFormModal';
import RosterCalendar, { type RosterFocus } from './RosterCalendar';
import { homePopupAfterJoin, worksAtPopup, type StaffPopupMap } from '@/lib/staffPopups';
import { kstToday } from '@/lib/date';
import PayrollPanel from './PayrollPanel';
import ContractsPanel from './ContractsPanel';
import HiringPanel from './HiringPanel';
import StaffAssignModal from './StaffAssignModal';
import ImportStaffFromPopupModal from './ImportStaffFromPopupModal';
import PopupFilterPicker, { type PopupScope } from './PopupFilterPicker';
import { StaffRow, StaffCard, type StaffPersonal } from './StaffList';
import { useStaffFilters } from './useStaffFilters';
import { STATUS_FILTERS } from './useStaffFilters';
import type { RoleFilter, StatusFilter } from './useStaffFilters';
import { STATUS_LABELS, ROLE_LABELS } from './constants';
import { useModal } from '@/lib/useModal';
import { birthFromMasked, birthFromResidentId, formatResidentId } from '@/lib/resident-id';

const HrContractModal = dynamic(() => import('./HrContractModal'), { ssr: false });
const StaffContractsListModal = dynamic(() => import('./StaffContractsListModal'), { ssr: false });
const StaffCalendarModal = dynamic(() => import('./StaffCalendarModal'), { ssr: false });

type RightTab = 'roster' | 'hiring' | 'payroll' | 'contracts';

export interface InitialRoster {
  unit: RosterUnit;
  y: number;
  m: number;
  data: RosterMonthData;
  /** 같은 달의 휴무일 — 못 읽었으면 null(화면에서 다시 읽는다) */
  closedDays: PopupClosedDay[] | null;
}

interface Props {
  initialStaff: StaffProfile[];
  initialUserProfiles: UserProfile[];
  initialPopups: PopupEvent[];
  initialShifts: RosterShift[];
  initialContractedIds: ContractedPair[];
  initialStaffPopupAssignments: StaffPopupAssignment[];
  /** user_profiles.id → 주민등록번호 13자리 원문 (admin 전용 경로에서만 내려온다) */
  initialResidentIds: Record<string, string>;
  initialRoster: InitialRoster | null;
  /** 처음 열 오른쪽 탭 — 모르는 값이면 근무 배정 */
  initialTab?: string;
  /** 급여 정산을 이 팝업으로 연다 */
  initialPayrollPopupId?: number;
}

const RIGHT_TABS: { key: RightTab; label: string }[] = [
  { key: 'roster', label: '근무 배정' },
  { key: 'hiring', label: '구인' },
  { key: 'payroll', label: '급여 정산' },
  { key: 'contracts', label: '계약서' },
];

// 초기 데이터는 서버 컴포넌트(page.tsx)가 렌더 시점에 병렬 조회해 props로 내려준다
// — 클라이언트 마운트 후 서버 액션 직렬 워터폴(6회 왕복)을 없애기 위함
export default function HrPageClient({ initialStaff, initialUserProfiles, initialPopups, initialShifts, initialContractedIds, initialStaffPopupAssignments, initialResidentIds, initialRoster, initialTab, initialPayrollPopupId }: Props) {
  // 달력·급여 패널과 등록 모달은 구체 역할만 받으므로, '전체' 뷰에서도 마지막 선택 역할을 유지
  const [concreteRole, setConcreteRole] = useState<StaffRole>('cashier');
  // 스케줄 달력·캐셔 단위 필터에는 활성 팝업만 노출
  const activePopups = useMemo(() => initialPopups.filter(p => p.is_active !== false), [initialPopups]);
  const [allShifts] = useState<RosterShift[]>(initialShifts);
  const [staffList, setStaffList] = useState<StaffProfile[]>(initialStaff);
  const [userProfiles] = useState<UserProfile[]>(initialUserProfiles);

  // staff_profiles에는 생년월일·주민번호가 없다 — user_profile_id로 연결된 계정에서 끌어온다.
  // 생년월일은 주민번호 앞자리라 원문이 없어도 마스킹값만으로 계산된다 (미등록이면 그때만 null).
  const personalByStaffId = useMemo(() => {
    const byProfileId = new Map(initialUserProfiles.map(u => [u.id, u]));
    const map = new Map<number, StaffPersonal>();
    for (const s of initialStaff) {
      const profile = s.user_profile_id ? byProfileId.get(s.user_profile_id) : undefined;
      if (!profile) continue;
      const raw = initialResidentIds[profile.id] ?? null;
      const birth = raw
        ? birthFromResidentId(raw.slice(0, 6), raw[6])
        : birthFromMasked(profile.resident_reg_no_masked);
      // 계정만 연결되고 주민번호는 미등록일 수 있다 — 이때도 map에 넣어야 '계정 미연결'로 잘못 표시되지 않는다.
      // 복호화가 한 건 실패해도 마스킹값으로 떨어뜨려 '미등록'과 구분한다.
      map.set(s.id, {
        residentId: raw ? formatResidentId(raw) : profile.resident_reg_no_masked,
        age: birth?.age ?? null,
      });
    }
    return map;
  }, [initialStaff, initialUserProfiles, initialResidentIds]);

  // 팝업 필터 — 인사 탭 진입 시 항상 전체 기준으로 시작 (로그인 시 선택한 팝업으로 미리 좁혀두면
  // 다른 팝업 근무자가 안 보여 혼동을 준다는 피드백으로 편의 기본값 제거, 필요 시 직접 선택)
  const [popupFilter, setPopupFilter] = useState<PopupScope>('all');
  const [staffPopupAssignments, setStaffPopupAssignments] = useState<StaffPopupAssignment[]>(initialStaffPopupAssignments);
  const staffPopupMap = useMemo<StaffPopupMap>(() => {
    const map = new Map<number, Set<number>>();
    for (const a of staffPopupAssignments) {
      if (!map.has(a.staff_id)) map.set(a.staff_id, new Set());
      map.get(a.staff_id)!.add(a.popup_id);
    }
    return map;
  }, [staffPopupAssignments]);
  // 어느 팝업에도 엮이지 않은 근무자 — 소속 팝업도, 배정 이력도 없는 사람
  const isUnassigned = (s: StaffProfile) => s.popup_id === null && !staffPopupMap.has(s.id);
  const unassignedCount = useMemo(
    () => staffList.filter(isUnassigned).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staffList, staffPopupMap],
  );
  // 팝업 필터는 역할/상태/검색보다 먼저 적용되는 상위 필터 — 계약서/급여 탭은 아래에서 원본 staffList를 그대로 사용한다.
  // 소속 팝업(popup_id)과 배정 이력(staff_popup_assignments) 중 하나만 걸려도 이 팝업 사람으로 본다 —
  // 예전에 둘을 각각 거르던 드롭다운과 캐셔 팝업 버튼 줄을 이 하나로 합쳤다.
  const popupScopedStaff = useMemo(
    () => {
      if (popupFilter === 'all') return staffList;
      if (popupFilter === 'none') return staffList.filter(isUnassigned);
      // 주방은 팝업에 속하지 않고 모든 팝업 일을 하므로 늘 함께 보여준다
      return staffList.filter(s => s.staff_role === 'kitchen' || worksAtPopup(s, popupFilter, staffPopupMap));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staffList, popupFilter, staffPopupMap],
  );
  // 팝업을 실제로 하나 고른 경우에만 쓰이는 id — '전체 팝업'·'미배정'에서는 null
  const selectedPopupId = typeof popupFilter === 'number' ? popupFilter : null;
  const importFromPopup = useModal<number>(); // 직원을 추가할 팝업 id

  // 서버(joinStaffToPopup)와 같은 기준으로 화면의 소속도 맞춘다 — 다시 불러오지 않아도 후보·목록에 바로 나온다
  const handleStaffPlaced = useCallback((staffId: number, popupId: number) => {
    const target = initialPopups.find(p => p.id === popupId);
    if (!target) return;
    setStaffPopupAssignments(prev => prev.some(a => a.staff_id === staffId && a.popup_id === popupId)
      ? prev
      : [...prev, { id: -staffId, staff_id: staffId, popup_id: popupId, created_at: new Date().toISOString() }]);
    if (staffPopupMap.get(staffId)?.has(popupId)) return;
    setStaffList(prev => prev.map(s => s.id === staffId && s.staff_role === 'cashier'
      ? { ...s, popup_id: homePopupAfterJoin(s.popup_id, target, initialPopups, kstToday()) } : s));
  }, [initialPopups, staffPopupMap]);

  // 팝업을 골라 보는 중이면 그 팝업 기준으로 소속·계약서를 보여준다(여러 팝업에서 일하는 사람)
  const viewedPopupId = (s: StaffProfile) =>
    s.staff_role === 'cashier' && selectedPopupId !== null ? selectedPopupId : s.popup_id;

  // 역할·팝업·상태·검색 필터 + 컬럼 정렬
  const {
    roleFilter, setRoleFilter, statusFilter, setStatusFilter,
    search, setSearch, sortKey, sortDir, handleSort, statusCounts, filtered,
    setupOnly, setSetupOnly, setupCount,
  } = useStaffFilters(popupScopedStaff, allShifts);
  const form = useModal();
  const [editingStaff, setEditingStaff] = useState<StaffProfile | null>(null);

  // 달력에 보여 줄 팝업 — 왼쪽에서 팝업을 고르거나 구인 탭에서 '배정하기'를 누르면 바뀐다
  const [rosterFocus, setRosterFocus] = useState<RosterFocus | null>(
    initialTab === 'roster' && initialPayrollPopupId ? { popupId: initialPayrollPopupId } : null,
  );
  const handlePopupFilter = (value: PopupScope) => {
    setPopupFilter(value);
    if (typeof value !== 'number') return;
    setConcreteRole('cashier');
    if (roleFilter === 'kitchen') setRoleFilter('all');
    setRosterFocus({ popupId: value });
  };
  const openRosterAt = (popupId: number, date: string) => {
    setConcreteRole('cashier');
    setRosterFocus({ popupId, date });
    setRightTab('roster');
  };

  // 우측 패널 탭
  const [rightTab, setRightTab] = useState<RightTab>(RIGHT_TABS.find(t => t.key === initialTab)?.key ?? 'roster');
  // lg 미만(폰·아이패드 세로): 직원 목록과 오른쪽 탭을 위쪽 탭 하나로 바꿔 가며 본다 — 목록이 위에 쌓여 탭까지 한참 내려가던 문제
  const [mobilePane, setMobilePane] = useState<'staff' | 'right'>('right');

  // 드래그 리사이저
  const [leftWidth, setLeftWidth] = useState(500);
  const containerRef = useRef<HTMLDivElement>(null);

  const contract = useModal<StaffProfile>();
  const contractsList = useModal<StaffProfile>();
  // staff가 없으면 달력에서 연 '여러 날 배정' — 창에서 사람을 고른다
  const assigning = useModal<{ staff?: StaffProfile; popupId: number | null }>();
  const calendar = useModal<StaffProfile>();

  // 계약서 작성완료 — worker_id뿐 아니라 popup_id까지 짝지어 판정 (팝업 이동 시 재계약 필요 케이스 반영)
  const contractKey = (workerId: number, popupId: number | null) => `${workerId}:${popupId}`;
  const [completedContracts, setCompletedContracts] = useState<Set<string>>(
    () => new Set(initialContractedIds.map(p => contractKey(p.workerId, p.popupId))),
  );
  const refreshContractedStaffIds = () => {
    fetchContractedStaffIds().then(res => {
      if (res.success && res.data) setCompletedContracts(new Set(res.data.map(p => contractKey(p.workerId, p.popupId))));
    });
  };
  // 계약서 탭 재조회 트리거 — 작성·삭제 시 좌측 배지와 함께 갱신
  const [contractsRefreshKey, setContractsRefreshKey] = useState(0);
  const refreshContracts = () => {
    refreshContractedStaffIds();
    setContractsRefreshKey(k => k + 1);
  };

  // 배정 후 캘린더 리프레시 트리거
  const [calendarRefreshKey, setCalendarRefreshKey] = useState(0);

  // 근무자 순서 드래그
  const [draggingStaffId, setDraggingStaffId] = useState<number | null>(null);
  const [dragOverStaffId, setDragOverStaffId] = useState<number | null>(null);

  // pointer 이벤트 사용 — 마우스뿐 아니라 터치/펜으로도 리사이즈 가능
  const handleDividerPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    let dragging = true;
    const onPointerMove = (ev: PointerEvent) => {
      if (!dragging || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const next = ev.clientX - rect.left;
      setLeftWidth(Math.max(260, Math.min(next, rect.width - 300)));
    };
    const onPointerUp = () => {
      dragging = false;
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
  }, []);

  const handleStaffDrop = async (targetId: number) => {
    if (!draggingStaffId || draggingStaffId === targetId) { setDraggingStaffId(null); setDragOverStaffId(null); return; }
    const filteredIds = filtered.map(s => s.id);
    const fromIdx = filteredIds.indexOf(draggingStaffId);
    const toIdx = filteredIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) { setDraggingStaffId(null); setDragOverStaffId(null); return; }
    const newOrder = [...filteredIds];
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, draggingStaffId);
    const currentOrders = filteredIds.map(id => staffList.find(s => s.id === id)!.sort_order);
    const updates = newOrder.map((id, i) => ({ id, sort_order: currentOrders[i] }));
    setStaffList(prev => {
      const orderMap = new Map(updates.map(u => [u.id, u.sort_order]));
      return [...prev].map(s => orderMap.has(s.id) ? { ...s, sort_order: orderMap.get(s.id)! } : s)
        .sort((a, b) => a.sort_order - b.sort_order);
    });
    setDraggingStaffId(null);
    setDragOverStaffId(null);
    await updateStaffOrder(updates);
  };

  const handleSubmit = async (input: StaffProfileInput) => {
    if (editingStaff) {
      const r = await updateStaffProfile(editingStaff.id, input);
      if (r.success && r.data) {
        setStaffList(p => p.map(s => s.id === editingStaff.id ? r.data! : s));
        showMsg('수정되었습니다');
        form.close(); setEditingStaff(null);
      } else showMsg(`오류: ${r.error}`);
    } else {
      const r = await createStaffProfile(input);
      if (r.success && r.data) {
        setStaffList(p => [r.data!, ...p]);
        // 팝업이 선택된 상태에서 등록하면 해당 팝업에 바로 배정 — 별도 조작 없이 현재 보고 있는 팝업 목록에 나타난다
        if (selectedPopupId !== null) {
          const staffId = r.data.id;
          assignStaffToPopup(staffId, selectedPopupId).then(res => {
            if (res.success) setStaffPopupAssignments(p => [...p, { id: -staffId, staff_id: staffId, popup_id: selectedPopupId, created_at: new Date().toISOString() }]);
          });
        }
        showMsg(`${input.name} 등록됨`);
        form.close();
      } else showMsg(`오류: ${r.error}`);
    }
  };

  // 상태 변경은 즉시 반영하지 않고 확인 팝업을 거친다 — 취소 시 select는 staff.status로 되돌아가 표시됨
  const [statusChangeTarget, setStatusChangeTarget] = useState<{ staff: StaffProfile; status: StaffStatus } | null>(null);

  const handleStatusChange = (staff: StaffProfile, status: StaffStatus) => {
    if (status === staff.status) return;
    setStatusChangeTarget({ staff, status });
  };

  const confirmStatusChange = async () => {
    if (!statusChangeTarget) return;
    const { staff, status } = statusChangeTarget;
    setStatusChangeTarget(null);
    const r = await updateStaffStatus(staff.id, status);
    if (r.success && r.data) setStaffList(p => p.map(s => s.id === staff.id ? r.data! : s));
    else showMsg(`오류: ${r.error}`);
  };

  const handleDelete = async (staff: StaffProfile) => {
    const r = await deleteStaffProfile(staff.id);
    if (r.success) {
      setStaffList(p => p.filter(s => s.id !== staff.id));
      form.close(); setEditingStaff(null);
      showMsg('삭제되었습니다');
    } else showMsg(`오류: ${r.error}`);
  };

  const handleHealthCertUploaded = (staffId: number, path: string) => {
    setStaffList(p => p.map(s => s.id === staffId ? { ...s, health_cert_url: path, has_health_cert: true } : s));
    showMsg('보건증 업로드 완료');
  };


  return (
    <>
      <NavBar />
      <main className="min-h-screen p-3 md:p-5">
        {/* lg 미만 위쪽 탭: 직원 · 근무 배정 · 급여 정산 · 계약서 */}
        <SlideTabs
          label="인사 화면"
          fill
          className="lg:hidden mb-3"
          options={[{ key: 'staff', label: '직원' }, ...RIGHT_TABS]}
          value={mobilePane === 'staff' ? 'staff' : rightTab}
          onChange={key => { if (key === 'staff') setMobilePane('staff'); else { setMobilePane('right'); setRightTab(key); } }}
        />
        <div ref={containerRef} className="flex flex-col lg:flex-row items-stretch lg:items-start select-none gap-4 lg:gap-0">
          {/* 좌측: 직원 목록 — lg 미만에서는 위쪽 '직원' 탭일 때만 */}
          <div className={`${mobilePane === 'staff' ? 'flex' : 'hidden'} lg:flex flex-col shrink-0 min-w-0 w-full lg:w-[var(--left-w)]`} style={{ '--left-w': `${leftWidth}px` } as React.CSSProperties}>
            {/* 팝업 필터 + 기존 근무자 추가 */}
            {initialPopups.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <PopupFilterPicker popups={initialPopups} value={popupFilter} onChange={handlePopupFilter} unassignedCount={unassignedCount} />
                {selectedPopupId !== null && (
                  <button
                    onClick={() => importFromPopup.open(selectedPopupId)}
                    className="px-3 py-1.5 rounded-xl border border-primary-200 bg-primary-50 text-primary-700 text-[12px] font-bold cursor-pointer hover:bg-primary-100 transition"
                  >
                    기존 근무자 추가
                  </button>
                )}
              </div>
            )}

            {/* 주방/캐셔 + 등록 버튼 */}
            <div className="flex items-center gap-2 mb-3">
              <SlideTabs
                label="역할"
                options={(['all', 'cashier', 'kitchen'] as RoleFilter[]).map(r => ({
                  key: r,
                  label: r === 'all' ? '전체' : ROLE_LABELS[r],
                  count: r === 'all' ? popupScopedStaff.length : popupScopedStaff.filter(x => x.staff_role === r).length,
                }))}
                value={roleFilter}
                onChange={r => { setRoleFilter(r); if (r !== 'all') setConcreteRole(r); }}
              />
              <button
                onClick={() => { setEditingStaff(null); form.open(); }}
                className="ml-auto px-3.5 py-2 rounded-xl border-none bg-primary-700 text-white text-[13px] font-bold cursor-pointer hover:bg-primary-800 transition"
              >
                + 등록
              </button>
            </div>

            {/* 상태 필터 + 검색 */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <SlideTabs<StatusFilter>
                label="상태"
                size="sm"
                options={STATUS_FILTERS.map(({ key, label }) => ({ key, label, count: statusCounts[key] }))}
                value={statusFilter}
                onChange={k => setStatusFilter(k)}
              />
              {/* 가입 때 자동으로 만들어진 임시 프로필 — 시급을 넣으면 목록에서 빠진다 */}
              {setupCount > 0 && (
                <button
                  onClick={() => setSetupOnly(v => !v)}
                  aria-pressed={setupOnly}
                  className={`px-2.5 py-1.5 text-[12px] font-bold rounded-xl border cursor-pointer transition whitespace-nowrap shadow-level-1 ${
                    setupOnly ? 'bg-amber-500 border-amber-500 text-white' : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                  }`}
                >
                  배치 필요 <span className={setupOnly ? 'opacity-80' : ''}>{setupCount}</span>
                </button>
              )}
              <input enterKeyHint="search"
                type="text" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="이름/전화 검색"
                className="px-3 py-1.5 border border-hairline rounded-xl text-[13px] bg-canvas shadow-level-1 focus:outline-none focus:border-primary-700 flex-1 min-w-[130px] max-w-[220px]"
              />
            </div>

            {/* 클릭 복사·드래그 정렬은 눈에 띄지 않는 동작이라 한 줄 안내를 둔다 */}
            <p className="m-0 mb-1.5 text-[11px] text-ink-faint">
              이름·전화번호는 클릭하면 복사 · 드래그로 선택도 가능 · <span className="font-semibold">⋮⋮</span> 를 잡으면 순서 변경
            </p>

            {/* 직원 테이블 */}
            <div className="bg-canvas rounded-2xl border border-hairline shadow-level-1 overflow-hidden">
              {filtered.length === 0 ? (
                <p className="text-ink-faint text-sm p-6 text-center m-0">
                  {popupFilter === 'none' && popupScopedStaff.length === 0
                    ? '어느 팝업에도 속하지 않은 직원이 없습니다.'
                    : selectedPopupId !== null && popupScopedStaff.length === 0
                    ? '이 팝업에 아직 직원이 없어요. "기존 근무자 추가"를 누르거나 근무표에 바로 넣어도 돼요.'
                    : staffList.length === 0 ? '등록된 직원이 없습니다. 면접자 정보를 등록해보세요.' : '조건에 맞는 직원이 없습니다.'}
                </p>
              ) : (
                <>
                {/* md 이상: 테이블 (드래그 순서변경 포함) */}
                <div className="hidden md:block max-h-[calc(100dvh-280px)] overflow-y-auto overflow-x-auto">
                  <table className="w-full min-w-[460px] border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-hairline bg-canvas-soft sticky top-0">
                        <th className="w-5 px-1 py-2"></th>
                        {([['name','이름'],['status','상태'],['shifts','파트']] as ['name'|'status'|'shifts', string][]).map(([key, label]) => (
                          <th
                            key={key}
                            onClick={() => handleSort(key)}
                            className="text-left px-2 py-2 font-semibold text-ink-muted cursor-pointer select-none hover:text-ink transition whitespace-nowrap"
                          >
                            {label}
                            <span className={`ml-1 text-[11px] ${sortKey === key ? 'text-primary-700' : 'text-ink-faint'}`}>
                              {sortKey === key ? (sortDir === 'asc' ? '↑' : '↓') : '⇅'}
                            </span>
                          </th>
                        ))}
                        <th className="px-2 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((staff, i) => (
                        <StaffRow
                          key={staff.id}
                          staff={staff}
                          personal={personalByStaffId.get(staff.id) ?? null}
                          isLast={i === filtered.length - 1}
                          shiftNames={staff.preferred_shift_ids.map(id => allShifts.find(s => s.id === id)?.name).filter(Boolean).join(' · ')}
                          popup={initialPopups.find(p => p.id === viewedPopupId(staff)) ?? null}
                          onRowClick={() => { setEditingStaff(staff); form.open(); }}
                          onStatusChange={s => handleStatusChange(staff, s)}
                          contractDone={completedContracts.has(contractKey(staff.id, viewedPopupId(staff)))}
                          onContract={() => contract.open({ ...staff, popup_id: viewedPopupId(staff) })}
                          onContractsList={() => contractsList.open(staff)}
                          onAssign={() => assigning.open({ staff, popupId: viewedPopupId(staff) })}
                          onCalendar={() => calendar.open(staff)}
                          isDragging={draggingStaffId === staff.id}
                          isDragOver={dragOverStaffId === staff.id}
                          onDragStart={() => setDraggingStaffId(staff.id)}
                          onDragOver={() => setDragOverStaffId(staff.id)}
                          onDragEnd={() => { setDraggingStaffId(null); setDragOverStaffId(null); }}
                          onDrop={() => handleStaffDrop(staff.id)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* md 미만: 카드 리스트 — 손잡이를 꾹 눌러 순서 변경 (포인터 이벤트, 터치 지원) */}
                <div className="md:hidden divide-y divide-hairline max-h-[calc(100dvh-280px)] overflow-y-auto">
                  {filtered.map(staff => (
                    <StaffCard
                      key={staff.id}
                      staff={staff}
                      personal={personalByStaffId.get(staff.id) ?? null}
                      shiftNames={staff.preferred_shift_ids.map(id => allShifts.find(s => s.id === id)?.name).filter(Boolean).join(' · ')}
                      popup={initialPopups.find(p => p.id === viewedPopupId(staff)) ?? null}
                      contractDone={completedContracts.has(contractKey(staff.id, viewedPopupId(staff)))}
                      onRowClick={() => { setEditingStaff(staff); form.open(); }}
                      onStatusChange={s => handleStatusChange(staff, s)}
                      onContract={() => contract.open({ ...staff, popup_id: viewedPopupId(staff) })}
                      onContractsList={() => contractsList.open(staff)}
                      onAssign={() => assigning.open({ staff, popupId: viewedPopupId(staff) })}
                      onCalendar={() => calendar.open(staff)}
                      isDragging={draggingStaffId === staff.id}
                      isDragOver={dragOverStaffId === staff.id}
                      onReorderStart={() => setDraggingStaffId(staff.id)}
                      onReorderOver={targetId => setDragOverStaffId(targetId)}
                      onReorderEnd={() => { setDraggingStaffId(null); setDragOverStaffId(null); }}
                      onReorderDrop={targetId => handleStaffDrop(targetId)}
                    />
                  ))}
                </div>
                </>
              )}
            </div>
          </div>

          {/* 드래그 바 */}
          <div
            onPointerDown={handleDividerPointerDown}
            className="hidden lg:flex w-3 shrink-0 self-stretch cursor-col-resize items-center justify-center group touch-none"
          >
            <div className="w-0.5 h-12 rounded-full bg-hairline group-hover:bg-primary-400 transition-colors" />
          </div>

          {/* 우측: 탭 + 패널 */}
          <div className={`${mobilePane === 'right' ? 'flex' : 'hidden'} lg:flex flex-1 min-w-0 w-full lg:min-w-[300px] flex-col gap-3`}>
            {/* 우측 탭 — lg 미만은 위쪽 탭이 대신한다 */}
            <div className="hidden lg:flex flex-wrap items-center gap-2">
              <SlideTabs<RightTab> label="인사 화면" options={RIGHT_TABS} value={rightTab} onChange={k => setRightTab(k)} />
            </div>

            {rightTab === 'roster'
              ? <RosterCalendar staffList={staffList} popups={activePopups} allPopups={initialPopups} roleFilter={concreteRole} refreshSignal={calendarRefreshKey} initialData={initialRoster ?? undefined}
                  staffPopupMap={staffPopupMap}
                  focus={rosterFocus}
                  // 왼쪽 목록을 팝업으로 좁혀 보고 있을 때만 따라 바꾼다 — 전체로 보고 있으면 그대로 둔다
                  onPopupPick={id => setPopupFilter(prev => (typeof prev === 'number' ? id : prev))}
                  onStaffPlaced={handleStaffPlaced}
                  onAssignDays={unit => assigning.open({ popupId: unit.popupId })}
                  onAddStaff={id => importFromPopup.open(id)}
                />
              : rightTab === 'hiring'
                ? <HiringPanel onOpenRoster={openRosterAt} />
              : rightTab === 'payroll'
                ? <PayrollPanel
                    defaultRole={concreteRole}
                    initialPopupId={initialPayrollPopupId}
                    onRetire={async (staffId) => {
                      const r = await updateStaffStatus(staffId, 'inactive');
                      if (r.success && r.data) {
                        setStaffList(p => p.map(s => s.id === staffId ? r.data! : s));
                        return true;
                      }
                      showMsg(`오류: ${r.error}`);
                      return false;
                    }}
                  />
                : <ContractsPanel
                    staffList={staffList}
                    popups={initialPopups}
                    refreshSignal={contractsRefreshKey}
                    onWriteContract={s => contract.open(s)}
                    onChanged={refreshContractedStaffIds}
                  />
            }
          </div>
        </div>
      </main>

      {form.isOpen && (
        <StaffFormModal
          staff={editingStaff}
          userProfiles={userProfiles}
          popups={activePopups}
          defaultRole={roleFilter === 'all' ? undefined : roleFilter}
          defaultPopupId={selectedPopupId}
          onClose={() => { form.close(); setEditingStaff(null); }}
          onSubmit={handleSubmit}
          onDelete={editingStaff ? () => handleDelete(editingStaff) : undefined}
          onHealthCertUploaded={handleHealthCertUploaded}
        />
      )}

      {importFromPopup.value != null && (
        <ImportStaffFromPopupModal
          staffList={staffList}
          popupId={importFromPopup.value}
          popupName={initialPopups.find(p => p.id === importFromPopup.value)?.name ?? ''}
          staffPopupMap={staffPopupMap}
          popups={initialPopups}
          onClose={importFromPopup.close}
          onImported={staffIds => {
            const popupId = importFromPopup.value!;
            staffIds.forEach(id => handleStaffPlaced(id, popupId));
            // 퇴사한 사람을 다시 부르면 서버가 확정으로 되돌린다
            setStaffList(prev => prev.map(s => staffIds.includes(s.id) && s.status === 'inactive' ? { ...s, status: 'confirmed' } : s));
            showMsg(`${staffIds.length}명을 추가했어요. 이제 근무표에 넣을 수 있어요`);
          }}
        />
      )}

      {contract.value && (
        <HrContractModal
          staff={contract.value}
          onClose={contract.close}
          onComplete={refreshContracts}
        />
      )}

      {contractsList.value && (
        <StaffContractsListModal
          staffId={contractsList.value.id}
          name={contractsList.value.name}
          onClose={contractsList.close}
          onChange={refreshContracts}
        />
      )}

      {assigning.value && (
        <StaffAssignModal
          staff={assigning.value.staff}
          staffList={staffList}
          staffPopupMap={staffPopupMap}
          role={concreteRole}
          popups={activePopups}
          defaultPopupId={assigning.value.popupId}
          onClose={assigning.close}
          onAssigned={({ staffId, popupId, count, closedSkipped }) => {
            const name = staffList.find(s => s.id === staffId)?.name ?? '';
            const closedNote = closedSkipped > 0 ? ` · 휴무일 ${closedSkipped}일 제외` : '';
            showMsg((count > 0 ? `${name} ${count}일 배정 완료` : '새로 배정된 날짜가 없습니다 (이미 배정됨)') + closedNote);
            if (popupId != null) handleStaffPlaced(staffId, popupId);
            if (count > 0) setCalendarRefreshKey(k => k + 1);
          }}
        />
      )}

      {calendar.value && (
        <StaffCalendarModal
          staffId={calendar.value.id}
          name={calendar.value.name}
          onClose={calendar.close}
        />
      )}


      <ConfirmDialog
        open={statusChangeTarget != null}
        title={`${statusChangeTarget?.staff.name}님의 상태를 '${statusChangeTarget ? STATUS_LABELS[statusChangeTarget.status] : ''}'로 변경할까요?`}
        confirmLabel="변경"
        danger={statusChangeTarget?.status === 'inactive'}
        onConfirm={confirmStatusChange}
        onClose={() => setStatusChangeTarget(null)}
      />
    </>
  );
}
