'use client'

import { useEffect, useRef, useState } from 'react'
import { formatTimeRange } from '@/lib/workhours';
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { useModalKeyboard } from '@/lib/useModalKeyboard'
import { showMsg } from '@/lib/toast'
import { assignRangeOf, worksAtPopup, type StaffPopupMap } from '@/lib/staffPopups'
import { fetchRosterShifts, fetchOtherPopupWork, bulkAddRosterAssignments } from '@/app/actions/roster'
import { fetchPopupClosedDays } from '@/app/actions/schedule'
import { buildClosedDayIndex, isClosedDay, type ClosedDayIndex } from '@/lib/closedDays'
import type { OtherPopupWork, RosterUnit } from '@/app/actions/roster'
import type { StaffProfile, StaffRole, RosterShift, PopupEvent } from '@/types/database'
import { DAY_NAMES as DAY_LABELS, isShiftActiveOn, pickOngoingPopup } from '@/lib/staffing'
import { kstToday, syncRangeEnd, syncRangeStart } from '@/lib/date'
import { getPopupPeriod } from '@/lib/popupPeriod'

interface Props {
  /** 직원 목록에서 연 경우 그 사람으로 고정. 없으면 창에서 고르고, 저장한 뒤 다음 사람을 이어서 넣는다 */
  staff?: StaffProfile
  staffList: StaffProfile[]
  staffPopupMap: StaffPopupMap
  /** staff가 없을 때 고를 사람의 역할 */
  role: StaffRole
  /** 활성 팝업 목록 — 캐셔는 일할 팝업, 주방은 기간을 고르는 데 쓴다 */
  popups: PopupEvent[]
  /** 지금 보고 있는 팝업 — 처음 고를 팝업 */
  defaultPopupId: number | null
  onClose: () => void
  onAssigned: (result: { staffId: number; popupId: number | null; count: number; closedSkipped: number }) => void
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function dateStr(y: number, m: number, d: number) {
  return `${y}-${pad(m + 1)}-${pad(d)}`
}

/** 10/2 — 좁은 칩 안에 기간을 넣을 때 */
const mdLabel = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`

const ALL_DAYS = [true, true, true, true, true, true, true]
const daysOf = (staff: StaffProfile | undefined) =>
  staff && staff.preferred_days.length > 0 ? ALL_DAYS.map((_, i) => staff.preferred_days.includes(i)) : ALL_DAYS

/** 한 사람을 요일을 골라 여러 날에 한 번에 넣는다 */
export default function StaffAssignModal({ staff: fixedStaff, staffList, staffPopupMap, role, popups, defaultPopupId, onClose, onAssigned }: Props) {
  useBodyScrollLock()
  const [staffId, setStaffId] = useState<number | null>(fixedStaff?.id ?? null)
  const staff = fixedStaff ?? staffList.find(s => s.id === staffId)
  const staffRole = fixedStaff?.staff_role ?? role
  const isCashier = staffRole === 'cashier'

  // 접속 시각(KST) 기준 오늘 — 브라우저 로컬 타임존을 쓰면 해외/서버 시간대에서 하루가 밀린다
  const todayStr = kstToday()
  // 캐셔가 일할 팝업 — 보고 있던 팝업 → 아직 안 끝난 소속 팝업 → 진행 중인 팝업
  const [popupId, setPopupId] = useState<number | null>(() => {
    if (!isCashier) return null
    const shown = popups.find(p => p.id === defaultPopupId)
    const own = popups.find(p => p.id === fixedStaff?.popup_id && p.end_date >= todayStr)
    return (shown ?? own ?? pickOngoingPopup(popups, todayStr))?.id ?? null
  })
  const popup = popups.find(p => p.id === popupId)
  const unit: RosterUnit = { staffRole, popupId }

  const [shifts, setShifts] = useState<RosterShift[] | null>(null)
  const [shiftId, setShiftId] = useState<number | null>(null)

  // 기간 기본값 — 팝업 운영 기간(운영 중이면 오늘부터). 주방은 오늘 하루로 두고 팝업 칩으로 넓힌다
  const [{ from: fromDate, to: toDate }, setRange] = useState(() => (popup ? assignRangeOf(popup, todayStr) : { from: todayStr, to: todayStr }))
  const [selectedDays, setSelectedDays] = useState<boolean[]>(() => daysOf(fixedStaff))
  // 팝업 휴무일 — 기간을 요일로 펼쳐 한 번에 채우는 화면이라 정기휴점일까지 같이 채워지던 것이
  // 이 기능의 출발점이다. 미리보기에서 미리 빼고, 서버(bulkAddRosterAssignments)에서도 한 번 더 거른다.
  const [closedDays, setClosedDays] = useState<ClosedDayIndex>(() => new Map())
  // 다른 팝업에 이미 잡힌 근무 — 같은 날 두 팝업에 넣지 않게 뺀다
  const [otherWork, setOtherWork] = useState<OtherPopupWork[]>([])

  const pickPopup = (p: PopupEvent) => {
    setRange(assignRangeOf(p, todayStr))
    if (isCashier && p.id !== popupId) { setShifts(null); setShiftId(null); setPopupId(p.id) }
  }
  const pickStaff = (id: number | null) => {
    setStaffId(id)
    setSelectedDays(daysOf(staffList.find(s => s.id === id)))
  }

  // 빠른 선택 — 진행중·예정 팝업을 앞에, 종료된 팝업은 최근 것부터 뒤에
  const popupChips = (() => {
    const rank: Record<string, number> = { 진행중: 0, 예정: 1, 종료: 2 }
    return [...popups]
      .map(p => ({ popup: p, status: getPopupPeriod(p, todayStr).status }))
      .sort((a, b) =>
        rank[a.status] - rank[b.status] || b.popup.start_date.localeCompare(a.popup.start_date))
  })()

  // 고를 사람 — 이 팝업 직원 먼저, 다른 팝업 직원은 따로 묶는다(고르면 이 팝업 직원이 된다)
  const choices = staffList.filter(s => s.staff_role === staffRole && s.status !== 'inactive')
  const mine = popupId == null ? choices : choices.filter(s => worksAtPopup(s, popupId, staffPopupMap))
  const others = popupId == null ? [] : choices.filter(s => !worksAtPopup(s, popupId, staffPopupMap))

  const [isSubmitting, setIsSubmitting] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)

  useModalKeyboard({
    active: true,
    onClose,
    containerRef: panelRef,
  })

  useEffect(() => {
    let alive = true
    if (isCashier && popupId == null) return undefined
    fetchRosterShifts({ staffRole, popupId }).then(res => {
      if (!alive) return
      const list = res.success && res.data ? res.data : []
      setShifts(list)
      setShiftId((list.find(s => fixedStaff?.preferred_shift_ids.includes(s.id)) ?? list[0])?.id ?? null)
    })
    return () => { alive = false }
  }, [isCashier, staffRole, popupId, fixedStaff])

  // 휴무일은 팝업 소속 캐셔에게만 적용된다 — 주방(popup_id null)은 팝업이 쉬어도 일이 돌아간다.
  // 기간은 사용자가 팝업 칩으로 크게 바꾸므로 기간 변화마다 다시 불러온다.
  useEffect(() => {
    if (unit.popupId == null || !fromDate || !toDate || fromDate > toDate) return undefined
    let alive = true
    fetchPopupClosedDays([unit.popupId], fromDate, toDate).then(res => {
      if (alive && res.success && res.data) setClosedDays(buildClosedDayIndex(res.data))
    })
    fetchOtherPopupWork(unit.popupId, fromDate, toDate).then(res => {
      if (alive && res.success && res.data) setOtherWork(res.data)
    })
    return () => { alive = false }
  }, [unit.popupId, fromDate, toDate])

  // 선택한 기간·요일에 해당하는 날짜 전체 (휴무일 포함) — 휴무로 몇 일이 빠졌는지 보여주려면
  // 제외 전 목록이 필요하다
  const matchedDates: string[] = (() => {
    if (!fromDate || !toDate || fromDate > toDate || !shiftId) return []
    const results: string[] = []
    const cur = new Date(fromDate + 'T00:00:00')
    const end = new Date(toDate + 'T00:00:00')
    while (cur <= end) {
      if (selectedDays[cur.getDay()]) {
        results.push(dateStr(cur.getFullYear(), cur.getMonth(), cur.getDate()))
      }
      cur.setDate(cur.getDate() + 1)
    }
    return results
  })()

  const selectedShift = shifts?.find(s => s.id === shiftId)
  // 파트 기간 밖·휴무일·다른 팝업 근무일은 뺀다
  const activeDates = matchedDates.filter(d => selectedShift && isShiftActiveOn(selectedShift, d))
  const openDates = activeDates.filter(d => !isClosedDay(closedDays, unit.popupId, d))
  const busyDates = new Set(isCashier ? otherWork.filter(w => w.staff_id === staff?.id).map(w => w.work_date) : [])
  const previewDates = openDates.filter(d => !busyDates.has(d))
  const closedCount = activeDates.length - openDates.length
  const busyCount = openDates.length - previewDates.length
  const skippedNote = [closedCount > 0 && `휴무일 ${closedCount}일`, busyCount > 0 && `다른 팝업 근무 ${busyCount}일`].filter(Boolean).join(', ')

  const toggleDay = (i: number) => {
    setSelectedDays(prev => prev.map((v, idx) => idx === i ? !v : v))
  }

  const handleSubmit = async () => {
    if (!staff || !shiftId || previewDates.length === 0) return
    setIsSubmitting(true)
    const res = await bulkAddRosterAssignments(unit, shiftId, staff.id, previewDates)
    setIsSubmitting(false)
    if (!res.success || !res.data) { showMsg(`오류: ${res.error}`); return }
    // 서버도 휴무일을 한 번 더 거른다 — 미리보기를 띄워둔 사이 다른 관리자가 휴무를 추가했을 수 있다
    onAssigned({ staffId: staff.id, popupId, count: res.data.added, closedSkipped: res.data.closedSkipped })
    if (fixedStaff) onClose()
    else pickStaff(null) // 파트·기간은 두고 다음 사람만 고르면 된다
  }

  const popupPicker = popupChips.length > 0 && (
    <div className="flex flex-wrap gap-1.5 mb-2">
      {popupChips.map(({ popup, status }) => {
        const range = assignRangeOf(popup, todayStr)
        const picked = isCashier ? popup.id === popupId : fromDate === range.from && toDate === range.to
        return (
          <button
            key={popup.id}
            type="button"
            onClick={() => pickPopup(popup)}
            title={`${popup.name} ${popup.start_date} ~ ${popup.end_date}`}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer max-w-full ${
              picked
                ? 'bg-primary-700 text-white border-primary-700'
                : 'bg-canvas-soft text-ink-muted border-hairline hover:border-primary-300'
            }`}
          >
            <span className="truncate max-w-[110px]">{popup.name}</span>
            <span className={`tabular-nums ${picked ? 'opacity-80' : 'text-ink-faint'}`}>
              {mdLabel(popup.start_date)}~{mdLabel(popup.end_date)}
            </span>
            {status !== '종료' && (
              <span className={`text-[10px] ${picked ? 'opacity-80' : 'text-primary-600'}`}>{status}</span>
            )}
          </button>
        )
      })}
      {!isCashier && <button
        type="button"
        onClick={() => setRange({ from: todayStr, to: todayStr })}
        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
          fromDate === todayStr && toDate === todayStr
            ? 'bg-primary-700 text-white border-primary-700'
            : 'bg-canvas-soft text-ink-muted border-hairline hover:border-primary-300'
        }`}
      >
        오늘
      </button>}
    </div>
  )

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        className="bg-canvas w-full max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-xl shadow-level-2 border border-hairline [scrollbar-width:thin]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-hairline bg-canvas-soft">
          <div>
            <h3 className="m-0 text-[15px] font-bold text-ink">{fixedStaff?.name ?? '여러 날 배정'}</h3>
            <p className="m-0 text-[12px] text-ink-muted">{fixedStaff ? '여러 날에 한 번에 배정' : '한 사람씩 요일을 골라 넣어요. 저장하면 다음 사람을 이어서 넣을 수 있어요'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="닫기" className="bg-transparent border-none text-ink-faint text-[22px] cursor-pointer hover:text-ink transition w-8 h-8 flex items-center justify-center">×</button>
        </div>

        <form onSubmit={e => { e.preventDefault(); handleSubmit(); }} className="p-5 flex flex-col gap-4">
          {!fixedStaff && (
            <label className="block">
              <span className="block text-[11px] font-bold text-ink-muted mb-1.5">근무자</span>
              <select
                value={staffId ?? ''}
                onChange={e => pickStaff(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 border border-hairline rounded-lg text-[13px] bg-canvas cursor-pointer focus:outline-none focus:border-primary-700"
              >
                <option value="">근무자 선택</option>
                {others.length === 0 ? mine.map(s => <option key={s.id} value={s.id}>{s.name}</option>) : (
                  <>
                    <optgroup label="이 팝업 직원">{mine.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                    <optgroup label="다른 팝업 직원 (고르면 이 팝업에도 추가)">{others.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                  </>
                )}
              </select>
            </label>
          )}

          {isCashier && (
            <div>
              <p className="m-0 mb-1.5 text-[11px] font-bold text-ink-muted">일할 팝업</p>
              {popupPicker || <p className="m-0 text-[12px] text-ink-muted">설정에서 팝업을 먼저 등록해 주세요.</p>}
            </div>
          )}

          {/* 파트 선택 */}
          <div>
            <label className="block text-[11px] font-bold text-ink-muted uppercase tracking-wide mb-1.5">파트</label>
            {shifts === null ? (
              <p className="m-0 text-[12px] text-ink-faint">{isCashier && popupId == null ? '팝업을 먼저 골라 주세요.' : '파트를 불러오는 중…'}</p>
            ) : shifts.length === 0 ? (
              <p className="m-0 text-[12px] text-ink-muted">파트가 아직 없어요. 근무 배정의 파트 관리에서 먼저 만들어 주세요.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {shifts.map(s => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setShiftId(s.id)}
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-bold border transition cursor-pointer ${
                      shiftId === s.id
                        ? 'bg-primary-700 text-white border-primary-700'
                        : 'bg-canvas-soft text-ink-muted border-hairline hover:border-primary-300'
                    }`}
                  >
                    {s.name}
                    <span className="ml-1 text-[11px] opacity-70">{formatTimeRange(s.start_time, s.end_time)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 날짜 범위 */}
          <div>
            <label className="block text-[11px] font-bold text-ink-muted uppercase tracking-wide mb-1.5">기간</label>
            {!isCashier && popupPicker}
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={fromDate}
                min={popup?.start_date}
                max={popup?.end_date}
                aria-label="시작일"
                onChange={e => { const v = e.target.value; setRange(r => ({ from: v, to: syncRangeEnd(v, r.to) })); }}
                className="flex-1 px-3 py-2 border border-hairline rounded-lg text-[12px] bg-canvas focus:outline-none focus:border-primary-700"
              />
              <span className="text-ink-faint text-[12px]">~</span>
              <input
                type="date"
                value={toDate}
                min={fromDate}
                max={popup?.end_date}
                aria-label="종료일"
                onChange={e => { const v = e.target.value; setRange(r => ({ from: syncRangeStart(r.from, v), to: v })); }}
                className="flex-1 px-3 py-2 border border-hairline rounded-lg text-[12px] bg-canvas focus:outline-none focus:border-primary-700"
              />
            </div>
          </div>

          {fromDate !== '' && fromDate < todayStr && (
            <p className="m-0 -mt-2 text-[11px] text-amber-700">지난 날짜가 들어 있어요. 저장하면 급여에도 반영돼요.</p>
          )}

          {/* 요일 선택 */}
          <div>
            <label className="block text-[11px] font-bold text-ink-muted uppercase tracking-wide mb-1.5">요일</label>
            <div className="flex gap-1">
              {DAY_LABELS.map((label, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => toggleDay(i)}
                  className={`flex-1 py-1.5 rounded-lg text-[12px] font-bold border transition cursor-pointer ${
                    selectedDays[i]
                      ? i === 0
                        ? 'bg-red-500 text-white border-red-500'
                        : i === 6
                          ? 'bg-blue-500 text-white border-blue-500'
                          : 'bg-primary-700 text-white border-primary-700'
                      : 'bg-canvas-soft text-ink-faint border-hairline'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 미리보기 */}
          <div className="rounded-lg border border-hairline bg-canvas-soft px-3 py-2.5 min-h-[48px]">
            {previewDates.length === 0 ? (
              <p className="text-[12px] text-ink-faint m-0">
                {skippedNote
                  ? `넣을 수 있는 날이 없어요 (${skippedNote} 제외).`
                  : '날짜와 요일을 선택하면 배정 예정 목록이 표시됩니다.'}
              </p>
            ) : (
              <>
                <p className="text-[11px] font-bold text-ink-muted m-0 mb-1">
                  배정 예정 <span className="text-primary-700">{previewDates.length}일</span>
                  {selectedShift && <span className="ml-1 text-ink-faint">· {selectedShift.name}</span>}
                  {skippedNote && <span className="ml-1 text-ink-faint">· {skippedNote} 제외</span>}
                </p>
                <p className="text-[11px] text-ink m-0 leading-relaxed">
                  {previewDates.map(d => {
                    const day = new Date(d + 'T00:00:00').getDay()
                    return `${d.slice(5)}(${DAY_LABELS[day]})`
                  }).join(', ')}
                </p>
              </>
            )}
          </div>

          {/* 버튼 */}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!staff || previewDates.length === 0 || isSubmitting}
              className="flex-1 py-2.5 rounded-xl border-none bg-primary-700 text-white text-[13px] font-bold cursor-pointer hover:bg-primary-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSubmitting ? '배정 중…' : !staff ? '근무자를 골라 주세요' : `${previewDates.length}일 배정하기`}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-hairline bg-transparent text-[13px] text-ink-muted cursor-pointer hover:bg-canvas-soft transition"
            >
              {fixedStaff ? '취소' : '닫기'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
