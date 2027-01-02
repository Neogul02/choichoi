'use client'

import AnimatedNumber from '@/components/AnimatedNumber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatTimeRange } from '@/lib/workhours';
import { getMyStaffProfile, type StaffPickerItem } from '@/app/actions/staff'
import { fetchStaffMonthlyDetail, fetchStaffPayEstimateInfo, type StaffDayDetail, type StaffPayEstimateInfo } from '@/app/actions/payroll'
import { minutesToHours } from '@/lib/workhours'
import { computePayslip } from '@/lib/payslip'
import dynamic from 'next/dynamic'
import { fetchMyShiftRequests } from '@/app/actions/shiftRequests'
import type { ShiftRequest } from '@/lib/shiftRequest'
import ShiftRequestModal from './_components/ShiftRequestModal'

// react-pdf를 끌고 오므로 명세서를 열 때만 불러온다
const PayslipModal = dynamic(() => import('@/components/PayslipModal'), { ssr: false })
import { formatBreakMinutes } from '@/lib/utils'
import { fetchNextShift } from '@/app/actions/roster'
import { daysUntilLabel, isShiftEnded, monthDayLabel, type NextShift } from '@/lib/nextShift'
import type { StaffRole } from '@/types/database'
import { DAY_NAMES } from '@/lib/staffing'
import { showMsg } from '@/lib/toast'
import NavBar from '@/components/NavBar'
import { Group, LargeTitle, Row, StaffPage, Switch } from '@/components/ios'
import { GroupSkeleton, Skeleton } from '@/components/Skeleton'

function pad(n: number) { return String(n).padStart(2, '0') }
function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function hhmm(t: string) { return t.slice(0, 5) }
function dayColor(day: number, fallback = 'text-ink-muted') {
  // 색 체계상 일요일만 빨강 — 토요일 파랑은 쓰지 않는다
  return day === 0 ? 'text-danger' : fallback
}
function won(n: number) { return `${n.toLocaleString('ko-KR')}원` }

// 서버 컴포넌트(app/schedule/page.tsx)가 프리페치한 초기 데이터 — null이면 기존 클라이언트 조회로 폴백
export interface InitialSchedule {
  staffId: number | null
  staffName: string
  details: StaffDayDetail[]
  payInfo: StaffPayEstimateInfo | null
  nextShift: NextShift | null
  staffRole: StaffRole | null
  /** 내 근무 변경 요청. null이면 기능을 아직 쓸 수 없다(표 적용 전) */
  requests: ShiftRequest[] | null
  cursor: { y: number; m: number }
}

// 근무자가 자기 근무 일정을 보는 화면 — nav의 "스케줄" 탭.
// MY 페이지 안 탭으로 있었지만(2026-08-24) 가장 자주 보는 화면이라 다시 nav로 끌어올렸다.
// 가장 자주 확인하는 다음 근무를 맨 위에, 그 아래 이달 예상 급여·예정·지난 근무를 보여준다.
export default function ScheduleClient({ initial, staffPicker }: { initial: InitialSchedule | null; staffPicker: StaffPickerItem[] | null }) {
  // 관리자/매니저는 본인 근무 기록이 없어도 다른 직원의 스케줄을 조회할 수 있어야 하므로
  // "내 staffId"(ownStaffId, 고정)와 "현재 화면에 보이는 staffId"(viewingId)를 분리한다
  const [ownStaffId, setOwnStaffId] = useState<number | null>(initial?.staffId ?? null)
  const [viewingId, setViewingId] = useState<number | null>(initial?.staffId ?? null)
  const [staffName, setStaffName] = useState(initial?.staffName ?? '')
  const [loaded, setLoaded] = useState(initial != null)
  const [cursor, setCursor] = useState<{ y: number; m: number } | null>(initial?.cursor ?? null)
  const [details, setDetails] = useState<StaffDayDetail[]>(initial?.details ?? [])
  const [isLoading, setIsLoading] = useState(false)
  const [payInfo, setPayInfo] = useState<StaffPayEstimateInfo | null>(initial?.payInfo ?? null)
  const [nextShift, setNextShift] = useState<NextShift | null>(initial?.nextShift ?? null)
  const [ownRole, setOwnRole] = useState<StaffRole | null>(initial?.staffRole ?? null)
  const [requests, setRequests] = useState<ShiftRequest[] | null>(initial?.requests ?? null)
  const [requesting, setRequesting] = useState<StaffDayDetail | null>(null)
  const loadRequests = useCallback(() => {
    fetchMyShiftRequests().then(r => { if (r.success) setRequests(r.data ?? null) }).catch(() => {})
  }, [])
  // 프리페치된 첫 달은 상세 재조회를 건너뛴다
  const skipFirstDetailRef = useRef(initial != null && initial.staffId != null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  const canPickStaff = (staffPicker?.length ?? 0) > 0

  const today = todayStr()

  // 일별 상세(달력·기본급)와 급여 정보(시급·조정 항목·기본 공제)를 함께 불러온다
  const loadMonth = useCallback(async (targetId: number, y: number, m: number) => {
    const [detailRes, payRes, nextRes] = await Promise.all([
      fetchStaffMonthlyDetail(targetId, y, m),
      fetchStaffPayEstimateInfo(targetId, y, m),
      fetchNextShift(targetId),
    ])
    // 조회 실패를 조용히 넘기면 "근무 정보 없음" 화면과 구분되지 않는다 —
    // 실제로 서버 오류를 배정이 없는 것으로 오해해 문의가 들어온 적이 있다
    if (!detailRes.success) showMsg(`근무 일정을 불러오지 못했습니다: ${detailRes.error}`)
    setDetails(detailRes.success && detailRes.data ? detailRes.data : [])
    setPayInfo(payRes.success && payRes.data ? payRes.data : null)
    setNextShift(nextRes.success ? nextRes.data ?? null : null)
  }, [])

  useEffect(() => {
    if (initial != null) return // 서버 프리페치 성공 시 마운트 조회 생략
    const now = new Date()
    setCursor({ y: now.getFullYear(), m: now.getMonth() })
    getMyStaffProfile().then(profileRes => {
      if (profileRes.success && profileRes.data) {
        setOwnStaffId(profileRes.data.id)
        setViewingId(profileRes.data.id)
        setStaffName(profileRes.data.name)
        setOwnRole(profileRes.data.staff_role)
        loadRequests()
      }
      if (!profileRes.success) showMsg(`근무 일정을 불러오지 못했습니다: ${profileRes.error}`)
      setLoaded(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!cursor || !viewingId) return
    if (skipFirstDetailRef.current) { skipFirstDetailRef.current = false; return }
    setIsLoading(true)
    setSelectedDate(null)
    loadMonth(viewingId, cursor.y, cursor.m).then(() => setIsLoading(false))
  }, [cursor, viewingId, loadMonth])

  // 앱 복귀/탭 전환 시 최신 스케줄로 갱신 — 관리자가 배정을 바꾸거나 퇴근을 찍어도 새로고침 없이 반영.
  // 30초 이내 재포커스는 건너뛴다(문자 확인하러 잠깐 탭 전환했다 돌아오는 등 빈번한 재조회 방지).
  const lastFocusRefetchAtRef = useRef(0)
  const FOCUS_REFETCH_MIN_INTERVAL_MS = 30_000
  useEffect(() => {
    const onFocus = () => {
      if (!viewingId) return
      const now = Date.now()
      if (now - lastFocusRefetchAtRef.current < FOCUS_REFETCH_MIN_INTERVAL_MS) return
      lastFocusRefetchAtRef.current = now
      if (cursor) loadMonth(viewingId, cursor.y, cursor.m)
      loadRequests()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [viewingId, cursor, loadMonth, loadRequests])

  const handlePickStaff = useCallback((id: number, name: string) => {
    if (id === viewingId) return
    // 아래에서 상세를 직접 조회하므로, viewingId 변경으로 뒤따라 돌아가는 상세 재조회 effect는 건너뛴다
    skipFirstDetailRef.current = true
    setViewingId(id)
    setStaffName(name)
    setSelectedDate(null)
    if (!cursor) return
    setIsLoading(true)
    loadMonth(id, cursor.y, cursor.m).then(() => setIsLoading(false))
  }, [viewingId, cursor, loadMonth])

  const prevMonth = () => setCursor(c => c ? (c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 }) : c)
  const nextMonth = () => setCursor(c => c ? (c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 }) : c)
  const goToday = () => { const now = new Date(); setCursor({ y: now.getFullYear(), m: now.getMonth() }) }

  const totalDays = new Set(details.map(d => d.date)).size

  // 총 시간은 유급 "분"을 전부 합산한 뒤 마지막에 한 번만 반올림 — 급여정산(fetchMonthlyPayroll)과 동일 기준
  const totalHours = minutesToHours(details.reduce((s, d) => s + d.paidMinutes, 0))

  if (!loaded || !cursor) {
    return <Shell><div className="flex flex-col gap-7"><Skeleton className="h-8 w-32" /><Skeleton className="h-12 w-48" /><GroupSkeleton rows={4} /></div></Shell>
  }

  if (!viewingId) {
    // 관리자/매니저는 본인 근무 기록이 없어도 선택기를 바로 띄운다 — "할 게 없는 빈 화면" 대신 다른 직원 조회로 안내
    if (canPickStaff) {
      return (
        <Shell>
          <LargeTitle title="내 근무" />
          <StaffPicker staffPicker={staffPicker!} ownStaffId={ownStaffId} viewingId={viewingId} onPick={handlePickStaff} />
        </Shell>
      )
    }
    return (
      <Shell>
        <LargeTitle title="내 근무" />
        <div className="py-12 text-center">
          <p className="m-0 text-[17px] font-semibold text-label">아직 등록된 근무가 없어요</p>
          <p className="m-0 mt-1 text-[15px] text-label-2">관리자가 근무를 배정하면 여기에 보여요.</p>
        </div>
      </Shell>
    )
  }

  const isOwn = viewingId === ownStaffId
  const clock = new Date()
  const ended = (d: StaffDayDetail) => isShiftEnded(d.date, d.startTime, d.endTime, today, clock.getHours() * 60 + clock.getMinutes())
  const viewingRole = isOwn ? ownRole : staffPicker?.find(s => s.id === viewingId)?.staff_role ?? null

  return (
    <Shell>
      <LargeTitle title={isOwn ? '내 근무' : `${staffName}님의 근무`} subtitle={isOwn && staffName ? staffName : undefined} />

      {canPickStaff && (
        <StaffPicker staffPicker={staffPicker!} ownStaffId={ownStaffId} viewingId={viewingId} onPick={handlePickStaff} />
      )}

      <NextShiftCard shift={nextShift} today={today} />

      {/* 데스크톱: 왼쪽 급여·기록, 오른쪽 달력 */}
      <div className="flex flex-col gap-7 lg:grid lg:grid-cols-[380px_1fr] lg:gap-8 lg:items-start">
        <div className="flex flex-col gap-7">
          {/* key — 직원·달을 바꾸면 원천징수 스위치를 그 사람의 기본 공제로 다시 맞춘다 */}
          <PayEstimate key={`${viewingId}-${cursor.y}-${cursor.m}`} year={cursor.y} month={cursor.m} name={staffName} details={details} payInfo={payInfo} isLoading={isLoading} byRoster={viewingRole === 'cashier'} />
          {!isLoading && <>
            <WorkDetailList kind="upcoming" details={details.filter(d => !ended(d))}
              today={today} requests={isOwn ? requests : null} onRequest={setRequesting} />
            <WorkDetailList kind="past" details={details.filter(ended)} today={today} />
          </>}
        </div>

        <Group
          header={isLoading ? '\u00a0' : totalDays === 0 ? '이 달 배정된 근무가 없어요' : `근무 ${totalDays}일 · 유급 ${totalHours}시간`}
        >
          <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
            <h2 className="m-0 text-[20px] font-bold tracking-[-0.01em] text-label">{cursor.y}년 {cursor.m + 1}월</h2>
            <div className="flex items-center gap-1">
              <button onClick={goToday} className="h-9 px-2 border-0 bg-transparent text-[16px] text-tint cursor-pointer active:opacity-60">오늘</button>
              <button onClick={prevMonth} aria-label="이전 달" className="w-9 h-9 border-0 bg-transparent text-tint cursor-pointer active:opacity-60 flex items-center justify-center">
                <svg width="10" height="17" viewBox="0 0 10 17" fill="none" aria-hidden><path d="M8.5 1.5 1.5 8.5l7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              <button onClick={nextMonth} aria-label="다음 달" className="w-9 h-9 border-0 bg-transparent text-tint cursor-pointer active:opacity-60 flex items-center justify-center">
                <svg width="10" height="17" viewBox="0 0 10 17" fill="none" aria-hidden><path d="M1.5 1.5 8.5 8.5l-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            </div>
          </div>
          {isLoading ? (
            <div role="status" aria-label="근무 달력 불러오는 중" className="grid grid-cols-7 gap-y-2 px-2 pb-4 pt-6">
              {Array.from({ length: 35 }).map((_, i) => <Skeleton key={i} className="mx-auto h-9 w-9 rounded-full" />)}
            </div>
          ) : (
            <>
              <WorkerCalendar
                year={cursor.y}
                month={cursor.m}
                details={details}
                today={today}
                selectedDate={selectedDate}
                onSelectDate={d => setSelectedDate(prev => prev === d ? null : d)}
              />
              {selectedDate && <DayDetail dateStr={selectedDate} entries={details.filter(d => d.date === selectedDate)} />}
            </>
          )}
        </Group>
      </div>

      {requesting && (
        <ShiftRequestModal
          shift={requesting}
          pending={requests?.find(r => r.assignment_id === requesting.assignmentId && r.status === 'pending') ?? null}
          today={today}
          onClose={() => setRequesting(null)}
          onChanged={loadRequests}
        />
      )}
    </Shell>
  )
}

// 로딩·빈 상태·본문이 모두 같은 틀 안에서 그려지도록 셸을 하나로 둔다
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <NavBar />
      <StaffPage>{children}</StaffPage>
    </>
  )
}

// ── 직원 선택기 (관리자/매니저 전용) ──────────────────────────────────────────

function StaffPicker({ staffPicker, ownStaffId, viewingId, onPick }: {
  staffPicker: StaffPickerItem[]
  ownStaffId: number | null
  viewingId: number | null
  onPick: (id: number, name: string) => void
}) {
  const ownName = ownStaffId != null ? staffPicker.find(s => s.id === ownStaffId)?.name ?? null : null
  const kitchen = staffPicker.filter(s => s.staff_role === 'kitchen' && s.id !== ownStaffId)
  const cashier = staffPicker.filter(s => s.staff_role === 'cashier' && s.id !== ownStaffId)

  return (
    <Group header="직원 선택 (관리자)">
      <label className="ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white">
        <span className="sr-only">조회할 직원</span>
        <select
          value={viewingId ?? ''}
          onChange={e => {
            const id = Number(e.target.value)
            const picked = staffPicker.find(s => s.id === id)
            onPick(id, picked?.name ?? (id === ownStaffId ? (ownName ?? '나') : ''))
          }}
          className="w-full h-[44px] border-0 bg-transparent text-[16px] text-label outline-none cursor-pointer"
        >
          {viewingId == null && <option value="" disabled>직원을 선택하세요</option>}
          {ownStaffId != null && <option value={ownStaffId}>내 근무{ownName ? ` (${ownName})` : ''}</option>}
          {kitchen.length > 0 && (
            <optgroup label="주방">
              {kitchen.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </optgroup>
          )}
          {cashier.length > 0 && (
            <optgroup label="캐셔">
              {cashier.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </optgroup>
          )}
        </select>
      </label>
    </Group>
  )
}

// ── 이달 예상 급여 ─────────────────────────────────────────────────────────────
// 급여정산 상세(PayrollDetailModal)와 같은 식: 유급 시간 × 시급 = 기본급, 여기에 그 달 조정 항목을 더한다.
// 출근부로 퇴근을 찍으면 그날 배정이 실측 시간으로 바뀌므로, 이 금액은 찍힌 근무를 따라간다.
// 근무자도 정산 내역을 그대로 볼 수 있게 공개한다(2026-10-31) — 원천징수 공제 체크로 공제 후 금액을 직접 확인한다.

function PayEstimate({ year, month, name, details, payInfo, isLoading, byRoster }: {
  year: number
  month: number
  name: string
  details: StaffDayDetail[]
  payInfo: StaffPayEstimateInfo | null
  isLoading: boolean
  /** 캐셔는 출퇴근을 찍지 않는다 — 배정된 근무표로 계산한 금액이다 */
  byRoster: boolean
}) {
  // 관리자가 이미 원천징수를 넣었으면 확정값이라 끌 수 없다. 아니면 직원 기본 공제가 원천징수일 때 켜진 채로 시작한다
  const [withholdingOn, setWithholdingOn] = useState(payInfo?.defaultDeduction === 'withholding33')
  // payInfo가 늦게 도착해도(포커스 재조회 등) 기본값을 따라가도록, 사용자가 건드리기 전까지는 기본 공제를 쓴다
  const [touched, setTouched] = useState(false)
  const switchOn = touched ? withholdingOn : payInfo?.defaultDeduction === 'withholding33'
  // 계산은 급여명세서와 공유한다(lib/payslip.ts) — 화면과 PDF 숫자가 어긋나지 않게
  const slip = useMemo(() => computePayslip(details, payInfo, switchOn, year, month), [details, payInfo, switchOn, year, month])
  const { withholdingSaved, withholdingLabel, rawMinutes: rawSum, breakMinutes: breakSum, totalHours, basePay, rateFormula, insuranceEligible, paid } = slip
  const checked = withholdingSaved || switchOn
  const estimate = slip.finalPay != null ? { lines: slip.lines, finalPay: slip.finalPay } : null
  const [showSlip, setShowSlip] = useState(false)

  return (
    <section>
      {/* 금액이 이 화면의 주인공 — 카드 없이 바탕 위에 크게 */}
      <div className="px-1">
        <div className="flex items-center gap-2">
          <p className="m-0 text-[15px] text-label-2">{month + 1}월 {paid ? '급여' : '예상 급여'}</p>
          {paid && <span className="text-[12px] font-semibold text-tint bg-tint-soft rounded-full px-2 py-[1px]">지급 완료</span>}
        </div>
        {isLoading ? (
          <Skeleton className="mt-1 h-[48px] w-48" />
        ) : estimate == null ? (
          <>
            <p className="m-0 mt-1 text-[22px] font-semibold text-label">시급이 아직 등록되지 않았어요</p>
            <p className="m-0 mt-1 text-[15px] text-label-2">관리자에게 시급 등록을 요청해 주세요.</p>
          </>
        ) : (
          <p className="m-0 mt-0.5 text-[44px] font-bold leading-[1.1] tracking-[-0.03em] text-tint tabular-nums">
            <AnimatedNumber value={estimate.finalPay} formatter={(n) => n.toLocaleString('ko-KR')} /><span className="ml-1 text-[24px] font-semibold tracking-normal">원</span>
          </p>
        )}
      </div>

      {!isLoading && estimate != null && (
        <div className="mt-4">
          <Group
            footer={paid ? '관리자가 정산을 마친 금액이에요.' : byRoster ? '근무표 기준으로 계산한 예상 금액이에요. 확정 금액은 관리자 정산 후 정해져요.' : '출퇴근 기록과 남은 근무표로 계산한 예상 금액이에요. 확정 금액은 관리자 정산 후 정해져요.'}
          >
            <Row label="유급 시간" sub={`실근무 ${minutesToHours(rawSum)}h − 휴게 ${minutesToHours(breakSum)}h`} value={`${totalHours}h`} />
            <Row label="기본급" sub={rateFormula} value={won(basePay!)} />
            {estimate.lines.map((l, i) => (
              <Row
                key={i}
                label={l.label}
                sub={l.estimated ? '정산 전 예상' : undefined}
                value={<span className={l.amount < 0 ? 'text-label' : 'text-tint'}>{`${l.amount >= 0 ? '+' : '−'}${won(Math.abs(l.amount))}`}</span>}
              />
            ))}
            <Row
              label={withholdingLabel}
              sub={withholdingSaved ? '정산에 반영됨' : '켜면 공제 후 금액을 볼 수 있어요'}
              value={<Switch checked={checked} disabled={withholdingSaved} onChange={v => { setTouched(true); setWithholdingOn(v) }} label={`${withholdingLabel} 적용`} />}
            />
            {estimate.lines.length > 0 && (
              <Row label={<span className="font-semibold">{paid ? '지급액' : '예상 지급액'}</span>} value={<span className="font-semibold text-label">{won(estimate.finalPay)}</span>} />
            )}
            {details.length > 0 && <Row label="급여명세서 보기" sub="근무 내역과 지급·공제를 PDF로" tone="tint" onClick={() => setShowSlip(true)} chevron />}
          </Group>
          {showSlip && (
            <PayslipModal
              name={name} year={year} month={month} details={details} numbers={slip}
              issuedAt={new Date().toLocaleDateString('ko-KR')}
              onClose={() => setShowSlip(false)}
            />
          )}
          {checked && insuranceEligible && (
            <p className="m-0 mt-2 px-4 text-[13px] text-warn">4대보험 가입자는 보통 원천징수를 떼지 않아요. 실제 공제는 관리자 정산을 따라요.</p>
          )}
          {payInfo?.pension && payInfo.pension.status !== 'none' && (
            <p className="m-0 mt-2 px-4 text-[13px] text-label-2">
              {payInfo.pension.status === 'eligible'
                ? `이번 달 국민연금·건강보험 가입 대상이에요 (${payInfo.pension.reasons.join(', ')})`
                : '다음 달까지 이어서 일하면 국민연금·건강보험 가입 대상이 돼요'}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

// ── 다음 근무 — 이 화면을 여는 가장 흔한 이유라 맨 위에 둔다 ─────────────────────────

function NextShiftCard({ shift, today }: { shift: NextShift | null; today: string }) {
  if (!shift) {
    return (
      <Group>
        <Row icon="calendar" label="다음 근무" sub="예정된 근무가 없어요" />
      </Group>
    )
  }
  return (
    <section aria-label="다음 근무" className="rounded-[16px] bg-tint px-5 py-4 text-white">
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span className="font-semibold">다음 근무 · {daysUntilLabel(shift.date, today)}</span>
        <span className="truncate text-white/85">{shift.place}</span>
      </div>
      <p className="m-0 mt-1.5 text-[24px] font-bold leading-tight tracking-[-0.02em] tabular-nums">
        {monthDayLabel(shift.date)} <span className="whitespace-nowrap">{formatTimeRange(shift.startTime, shift.endTime)}</span>
      </p>
      <p className="m-0 mt-1.5 text-[14px] leading-snug text-white/85">
        {shift.coworkers.length > 0 ? `같이 일해요: ${shift.coworkers.join(', ')}` : '이날은 혼자 근무해요'}
      </p>
    </section>
  )
}

// ── 예정·지난 근무 (급여정산 상세와 같은 숫자) ─────────────────────────────────────────

function WorkDetailList({ kind, details, today, requests = null, onRequest }: {
  kind: 'upcoming' | 'past'
  details: StaffDayDetail[]
  today: string
  /** 최신순. null이면 요청할 수 없는 목록(지난 근무·다른 직원) */
  requests?: ShiftRequest[] | null
  onRequest?: (d: StaffDayDetail) => void
}) {
  const [open, setOpen] = useState(false)
  const totalHours = minutesToHours(details.reduce((s, d) => s + d.paidMinutes, 0))
  const hasCustom = details.some(d => d.isCustomTime || d.isCustomBreak)
  // 접었을 때 예정은 가까운 3건, 지난 근무는 최근 3건
  const shown = open ? details : kind === 'upcoming' ? details.slice(0, 3) : details.slice(-3)

  if (details.length === 0) return null

  return (
    <Group
      header={`${kind === 'upcoming' ? '예정 근무' : '지난 근무'} ${details.length}건`}
      headerRight={details.length > 3 && (
        <button onClick={() => setOpen(v => !v)} aria-expanded={open} className="border-0 bg-transparent p-0 text-[15px] text-tint cursor-pointer">
          {open ? '접기' : '모두 보기'}
        </button>
      )}
      footer={requests != null ? '내일 이후 근무를 누르면 빼거나 시간을 바꿔 달라고 요청할 수 있어요.' : hasCustom ? '초록 글자는 파트 기본값과 다른 시간·휴게예요 (출퇴근 기록 또는 관리자 조정).' : undefined}
    >
      {shown.map((d, i) => {
        const day = new Date(d.date + 'T00:00:00').getDay()
        const canRequest = requests != null && d.date > today
        const status = requests?.find(r => r.assignment_id === d.assignmentId)?.status
        return (
          <Row
            key={i}
            onClick={canRequest ? () => onRequest?.(d) : undefined}
            chevron={canRequest}
            label={<>{Number(d.date.slice(5, 7))}월 {Number(d.date.slice(8))}일 <span className={dayColor(day, 'text-label-2')}>{DAY_NAMES[day]}</span></>}
            sub={
              <>
                <span className={d.isCustomTime ? 'text-tint' : undefined}>{formatTimeRange(d.startTime, d.endTime)}</span>
                {' · '}
                <span className={d.isCustomBreak ? 'text-tint' : undefined}>{d.breakMinutes > 0 ? `휴게 ${formatBreakMinutes(d.breakMinutes)}` : '휴게 없음'}</span>
                {d.shiftName && <> · {d.shiftName}</>}
                {status === 'pending' && <span className="font-semibold text-warn"> · 변경 요청 중</span>}
                {status === 'rejected' && <span className="text-label-2"> · 요청이 거절됐어요</span>}
                {status === 'approved' && <span className="text-tint"> · 요청대로 바뀌었어요</span>}
              </>
            }
            value={`${d.hours}h`}
          />
        )
      })}
      {!open && details.length > 3 && (
        <Row label={<span className="text-label-2">{kind === 'upcoming' ? '이후' : '이전'} {details.length - 3}건 숨김</span>} onClick={() => setOpen(true)} chevron />
      )}
      <Row label={<span className="font-semibold">합계</span>} value={<span className="font-semibold text-label">{totalHours}h</span>} />
    </Group>
  )
}

// ── 근무자용 월 달력 — 캘린더 앱처럼 숫자 원 + 시작 시각 ─────────────────────────

function WorkerCalendar({ year, month, details, today, selectedDate, onSelectDate }: {
  year: number
  month: number
  details: StaffDayDetail[]
  today: string
  selectedDate: string | null
  onSelectDate: (d: string) => void
}) {
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const byDate = new Map<string, StaffDayDetail[]>()
  for (const d of details) {
    if (!byDate.has(d.date)) byDate.set(d.date, [])
    byDate.get(d.date)!.push(d)
  }

  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  return (
    <div className="px-2 pb-3">
      <div className="grid grid-cols-7 pt-2 pb-1">
        {DAY_NAMES.map((d, i) => (
          <div key={d} className={`text-center text-[12px] font-medium ${dayColor(i, 'text-label-3')}`}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-1">
        {cells.map((day, i) => {
          if (day === null) return <div key={i} className="h-[58px]" />
          const dateStr = `${year}-${pad(month + 1)}-${pad(day)}`
          const dayShifts = byDate.get(dateStr) ?? []
          const isWork = dayShifts.length > 0
          const isToday = dateStr === today
          const isSelected = dateStr === selectedDate
          const dow = i % 7
          // 선택: 꽉 찬 초록 원 / 근무일: 연한 초록 원 / 오늘: 초록 글자
          const circle = isSelected
            ? 'bg-tint text-white font-semibold'
            : isWork
              ? 'bg-tint-soft text-tint font-semibold'
              : isToday ? 'text-tint font-semibold' : dayColor(dow, 'text-label')
          const sub = isWork
            ? { text: hhmm(dayShifts[0].startTime) + (dayShifts.length > 1 ? '+' : ''), cls: 'text-tint' }
            : { text: '·', cls: 'text-transparent' }
          const inner = (
            <>
              <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[17px] tabular-nums ${circle}`}>{day}</span>
              <span className={`h-[14px] text-[11px] leading-[14px] tabular-nums ${sub.cls}`}>{sub.text}</span>
            </>
          )
          const cls = 'flex h-[58px] flex-col items-center justify-start gap-0.5 border-0 bg-transparent p-0'
          return isWork ? (
            <button key={i} onClick={() => onSelectDate(dateStr)} aria-pressed={isSelected} aria-label={`${month + 1}월 ${day}일 근무`} className={`${cls} cursor-pointer focus-visible:outline-2 focus-visible:outline-tint rounded-lg`}>
              {inner}
            </button>
          ) : (
            <div key={i} className={cls}>{inner}</div>
          )
        })}
      </div>
    </div>
  )
}

// ── 선택한 날짜 상세 — 달력 아래 같은 목록에 이어 붙인다 ───────────────────────────

function DayDetail({ dateStr, entries }: {
  dateStr: string
  entries: StaffDayDetail[]
}) {
  const d = new Date(dateStr + 'T00:00:00')
  return (
    <div className="border-t-[0.5px] border-separator">
      <p className="m-0 px-4 pt-3 pb-1 text-[13px] text-label-2">{d.getMonth() + 1}월 {d.getDate()}일 {DAY_NAMES[d.getDay()]}요일</p>
      {entries.map((e, i) => (
        <Row
          key={i}
          label={formatTimeRange(e.startTime, e.endTime)}
          sub={e.breakMinutes > 0 ? `${e.shiftName} · 휴게 ${formatBreakMinutes(e.breakMinutes)}` : e.shiftName}
          value={`${e.hours}h`}
        />
      ))}
    </div>
  )
}
