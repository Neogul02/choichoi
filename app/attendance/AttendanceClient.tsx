'use client'

import { useCallback, useEffect, useState } from 'react'
import NavBar from '@/components/NavBar'
import { useWakeLock } from '@/hooks/useWakeLock'
import ConfirmDialog from '@/components/ConfirmDialog'
import { showMsg } from '@/lib/toast'
import { addDays, kstToday } from '@/lib/date'
import { formatTimeRange } from '@/lib/workhours'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { ATTENDANCE_BREAK_OPTIONS, ATTENDANCE_BREAK_MAX, ATTENDANCE_BREAK_STEP, ATTENDANCE_LOG_DAYS as LOG_DAYS, type AttendanceBreak, formatWorkedDuration, kstHHMMOf, kstHHMMSSOf, kstSlashDateOf } from '@/lib/attendance'
import { formatPhoneInput, isValidKoreanPhone } from '@/lib/phone'
import {
  clockIn, clockOut, fetchAttendanceBoard, fetchAttendanceRosterSettings, setAttendanceHidden, type AttendanceRosterEntry, fetchAttendanceLog, fetchMissingClockIns, recordMissedAttendance, voidAttendance,
  type AttendanceBoard, type AttendanceBoardItem, type AttendanceLogEntry, type ClockOutDone, type MissingClockIn,
} from '@/app/actions/attendance'
import { removeRosterAssignment } from '@/app/actions/roster'

const REFRESH_MS = 60 * 1000
// 관리자 기록(출퇴근·미출근)은 출근 버튼처럼 분 단위로 바뀌지 않는다 — 주기 갱신은 10분에 한 번만, 대신
// 출근·퇴근·취소 직후와 화면이 다시 보일 때는 바로 새로 받는다
const LOG_REFRESH_EVERY = 10
// 퇴근 결과 팝업은 다음 사람이 바로 쓸 수 있게 저절로 닫힌다
const RESULT_AUTO_CLOSE_MS = 8 * 1000

const breakLabel = (m: number) => {
  if (m === 0) return '없음'
  const h = Math.floor(m / 60), r = m % 60
  return h === 0 ? `${r}분` : r === 0 ? `${h}시간` : `${h}시간 ${r}분`
}

type Phase = 'before' | 'working' | 'done'
const phaseOf = (item: AttendanceBoardItem): Phase =>
  !item.record ? 'before' : item.record.status === 'open' ? 'working' : 'done'

interface Props {
  initialBoard: AttendanceBoard | null
  initialLog: AttendanceLogEntry[] | null
  initialMissing: MissingClockIn[]
  isAdmin: boolean
}

export default function AttendanceClient({ initialBoard, initialLog, initialMissing, isAdmin }: Props) {
  const [board, setBoard] = useState(initialBoard)
  const [log, setLog] = useState(initialLog)
  const [missing, setMissing] = useState(initialMissing)
  const [selected, setSelected] = useState<AttendanceBoardItem | null>(null)
  const [finished, setFinished] = useState<ClockOutDone | null>(null)
  const [editingRoster, setEditingRoster] = useState(false)
  // 자동 닫힘 타이머가 1분마다 오는 reload 렌더에 리셋되지 않도록 고정
  const closeResult = useCallback(() => setFinished(null), [])
  const nowHHMM = useNowHHMM()
  useWakeLock()

  const reload = useCallback(async (withLog = true) => {
    const r = await fetchAttendanceBoard()
    if (r.success && r.data) setBoard(r.data)
    if (isAdmin && withLog) {
      const today = kstToday()
      const from = addDays(today, -(LOG_DAYS - 1))
      const [l, m] = await Promise.all([fetchAttendanceLog(from, today), fetchMissingClockIns(from, today)])
      if (l.success && l.data) setLog(l.data)
      if (m.success && m.data) setMissing(m.data)
    }
  }, [isAdmin])

  // 아이패드를 켜 둔 채로 하루를 넘기므로 주기적으로, 그리고 화면이 다시 보일 때 새로 고친다
  useEffect(() => {
    let tick = 0
    const id = window.setInterval(() => {
      // 화면이 꺼져 있는 동안은 받지 않는다 — 다시 보일 때 visibilitychange가 한 번에 맞춘다
      if (document.visibilityState !== 'visible') return
      tick += 1
      reload(tick % LOG_REFRESH_EVERY === 0)
    }, REFRESH_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [reload])

  return (
    <>
      <NavBar />
      <main className="min-h-screen p-4 pb-10">
        <div className="relative max-w-[1100px] mx-auto space-y-5">
          <ReloadButton />
          {isAdmin && (
            <button
              type="button"
              onClick={() => setEditingRoster(true)}
              className="absolute left-0 top-0 rounded-full border border-hairline bg-canvas px-4 py-2.5 text-[14px] font-semibold text-ink-muted cursor-pointer active:scale-[0.97] transition"
            >
              명단 편집
            </button>
          )}
          <Clock />
          {!board ? (
            <p className="text-center text-ink-muted py-10">출근부를 불러오지 못했습니다. 새로고침 해주세요.</p>
          ) : board.items.length === 0 ? (
            <p className="text-center text-ink-muted py-10">등록된 주방 직원이 없습니다.</p>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {board.items.map(item => (
                <StaffCard
                  key={item.staffId}
                  item={item}
                  onPick={setSelected}
                  late={phaseOf(item) === 'before' && !!item.scheduledStart && nowHHMM != null
                    && board.today === kstToday() && nowHHMM > item.scheduledStart}
                />
              ))}
            </div>
          )}
          {isAdmin && missing.length > 0 && <MissingClockInList items={missing} onChanged={reload} />}
          {isAdmin && log && <AdminLog entries={log} onChanged={reload} />}
        </div>
      </main>
      {selected && (
        <PunchDialog
          item={selected}
          onClose={() => { setSelected(null); reload() }}
          onDone={(out) => { setSelected(null); setFinished(out); reload() }}
        />
      )}
      {finished && <ClockOutResult result={finished} onClose={closeResult} />}
      {editingRoster && (
        <RosterEditDialog
          onClose={() => setEditingRoster(false)}
          onSaved={() => { setEditingRoster(false); reload() }}
        />
      )}
    </>
  )
}

// 홈 화면 앱(standalone)으로 띄운 키오스크 아이패드엔 브라우저 새로고침이 없다.
// 데이터만 다시 받는 reload()가 아니라 페이지 전체를 다시 불러온다 — 화면이 멈췄을 때와
// 새 배포를 받아야 할 때 둘 다 이걸로 해결되어야 하기 때문이다.
function ReloadButton() {
  const [reloading, setReloading] = useState(false)
  return (
    <button
      type="button"
      onClick={() => { setReloading(true); window.location.reload() }}
      disabled={reloading}
      aria-label="새로고침"
      className="absolute right-0 top-0 flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-4 py-2.5 text-[14px] font-semibold text-ink-muted cursor-pointer active:scale-[0.97] transition disabled:opacity-60"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={reloading ? 'animate-spin' : ''}>
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
      새로고침
    </button>
  )
}

// 시계는 브라우저 시각이다(화면 안내용). 실제 기록 시각은 서버가 정한다
function Clock() {
  const now = useNow()
  return (
    <div className="text-center pt-12 sm:pt-2">
      <p className="m-0 text-[16px] font-semibold text-ink-muted tabular-nums">{now == null ? '\u00a0' : kstSlashDateOf(now)}</p>
      <p className="m-0 text-[48px] font-extrabold text-ink tabular-nums leading-tight">
        {now == null ? '--:--:--' : kstHHMMSSOf(now)}
      </p>
      <p className="m-0 text-[13px] text-ink-faint">이름을 눌러 출근·퇴근하세요. 출근과 퇴근은 각각 한 번만 누를 수 있습니다.</p>
    </div>
  )
}

// 1초마다 갱신되는 현재 시각 — 서버 렌더 때는 null(하이드레이션 불일치 방지)
function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

// 지금 KST 'HH:MM' — 서버 렌더와 어긋나지 않게 마운트 후에만 값을 갖고, 지각 표시용이라 분 단위면 충분하다
function useNowHHMM(): string | null {
  const [now, setNow] = useState<string | null>(null)
  useEffect(() => {
    setNow(kstHHMMOf(Date.now()))
    const id = window.setInterval(() => setNow(kstHHMMOf(Date.now())), 30 * 1000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function StaffCard({ item, onPick, late }: {
  item: AttendanceBoardItem
  onPick: (i: AttendanceBoardItem) => void
  /** 근무표 출근 시각이 지났는데 아직 출근 전 */
  late: boolean
}) {
  const phase = phaseOf(item)
  const rec = item.record
  const tone =
    phase === 'working' ? 'border-emerald-400 bg-emerald-50 attendance-working'
    : phase === 'done' ? 'border-hairline bg-canvas-soft'
    : late ? 'border-rose-300 bg-rose-50'
    : 'border-hairline bg-canvas'
  return (
    <button
      type="button"
      disabled={phase === 'done'}
      onClick={() => onPick(item)}
      className={`text-left rounded-xl border-2 p-4 min-h-[120px] flex flex-col justify-between cursor-pointer transition-colors disabled:cursor-default ${tone}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="m-0 text-[22px] font-bold text-ink">{item.name}</p>
        {item.scheduledStart && (
          <span className="shrink-0 mt-1 px-2 py-0.5 rounded-full border border-hairline bg-canvas-soft text-[13px] font-bold text-ink-secondary tabular-nums">
            {item.scheduledStart} 출근
          </span>
        )}
      </div>
      {phase === 'working' && rec ? (
        <div className="mt-3">
          <span className="inline-flex items-center gap-1.5 text-[14px] font-bold text-emerald-700">
            <span className="relative flex w-2.5 h-2.5">
              <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
              <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-emerald-500" />
            </span>
            근무 중
          </span>
          <p className="m-0 mt-0.5 text-[13px] text-emerald-800 tabular-nums">{rec.clockIn} 출근</p>
        </div>
      ) : phase === 'done' && rec ? (
        <div className="mt-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-semibold text-ink-muted">퇴근 완료</span>
            {rec.paidMinutes != null && (
              <span className="px-2.5 py-0.5 rounded-full bg-primary-700 text-white text-[14px] font-bold tabular-nums">
                {formatWorkedDuration(rec.paidMinutes)} 근무
              </span>
            )}
          </div>
          <p className="m-0 mt-1 text-[12px] text-ink-faint tabular-nums">
            {rec.clockIn.slice(0, 5)}~{rec.clockOut?.slice(0, 5)} · 휴게 {breakLabel(rec.breakMinutes ?? 0)}
          </p>
        </div>
      ) : (
        <p className={`m-0 mt-3 text-[14px] font-semibold ${late ? 'text-rose-600' : 'text-ink-secondary'}`}>
          {late ? '출근 시각 지남' : '출근 전'}
        </p>
      )}
    </button>
  )
}

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const

// 배경을 눌러도 닫히지 않는다 — 공용 아이패드에서 번호를 누르다 바깥을 스쳐 입력이 날아가지 않게.
// 닫기는 취소 버튼으로만.
function PunchDialog({ item, onClose, onDone }: {
  item: AttendanceBoardItem
  onClose: () => void
  /** 퇴근이면 결과(근무시간)를 넘긴다 — 출근은 토스트로 충분 */
  onDone: (out: ClockOutDone | null) => void
}) {
  useBodyScrollLock(true)
  const isOut = phaseOf(item) === 'working'
  const now = useNow()
  const [brk, setBrk] = useState<AttendanceBreak | null>(null)
  // '직접 입력' — 빠른 선택(없음·30분·1시간) 밖의 휴게(예: 1시간 30분)를 10분 단위로 맞춘다
  const [customBreak, setCustomBreak] = useState(false)
  const [digits, setDigits] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const press = (k: (typeof KEYPAD)[number]) => {
    setError(null)
    if (k === 'clear') setDigits('')
    else if (k === 'back') setDigits(d => d.slice(0, -1))
    else setDigits(d => (d.length < 11 ? d + k : d))
  }

  const ready = isValidKoreanPhone(digits) && (!isOut || brk != null)

  // 실패하면 창을 유지하고 번호만 지운다 — 번호를 잘못 눌렀으면 바로 다시 입력할 수 있게
  const fail = (message: string | undefined) => {
    setError(message ?? '기록하지 못했습니다.')
    setDigits('')
  }

  const submit = async () => {
    if (busy || !ready) return
    setBusy(true)
    if (isOut && item.record) {
      const r = await clockOut(item.record.id, brk!, digits)
      setBusy(false)
      if (r.success && r.data) onDone(r.data)
      else fail(r.error)
      return
    }
    const r = await clockIn(item.staffId, digits)
    setBusy(false)
    if (r.success && r.data) {
      showMsg(`${r.data.name}님 ${r.data.time} 출근 완료`)
      onDone(null)
    } else fail(r.error)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-canvas w-full max-w-[460px] max-h-[100dvh] overflow-y-auto rounded-2xl shadow-level-2 border border-hairline p-6">
        <p className="m-0 text-[24px] font-bold text-ink">{item.name}님</p>
        <p className="m-0 mt-1 text-[18px] text-ink-secondary">
          <span className="font-bold text-ink tabular-nums">{now == null ? '--:--:--' : kstHHMMSSOf(now)}</span>에 {isOut ? '퇴근' : '출근'}합니다
        </p>
        {isOut && (
          <div className="mt-4">
            <p className="m-0 mb-2 text-[15px] font-semibold text-ink">쉬는시간이 있었나요?</p>
            <div className="grid grid-cols-4 gap-2">
              {ATTENDANCE_BREAK_OPTIONS.map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setCustomBreak(false); setBrk(m) }}
                  className={`py-3 rounded-xl border-2 text-[16px] font-bold cursor-pointer transition-colors ${
                    !customBreak && brk === m ? 'border-primary-700 bg-primary-700 text-white' : 'border-hairline bg-canvas text-ink'
                  }`}
                >
                  {breakLabel(m)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => { setCustomBreak(true); setBrk(b => (b != null && !(ATTENDANCE_BREAK_OPTIONS as readonly number[]).includes(b) ? b : 90)) }}
                className={`py-3 rounded-xl border-2 text-[15px] font-bold cursor-pointer transition-colors ${
                  customBreak ? 'border-primary-700 bg-primary-700 text-white' : 'border-hairline bg-canvas text-ink'
                }`}
              >
                직접 입력
              </button>
            </div>
            {customBreak && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border-2 border-primary-200 bg-primary-50 px-2 py-2">
                <button
                  type="button"
                  onClick={() => setBrk(b => Math.max(0, (b ?? 0) - ATTENDANCE_BREAK_STEP))}
                  disabled={(brk ?? 0) <= 0}
                  aria-label="휴게 10분 줄이기"
                  className="w-16 py-2.5 rounded-lg border border-hairline bg-canvas text-[18px] font-bold text-ink cursor-pointer disabled:opacity-40"
                >−10</button>
                <span className="text-[22px] font-extrabold text-primary-700 tabular-nums">{breakLabel(brk ?? 0)}</span>
                <button
                  type="button"
                  onClick={() => setBrk(b => Math.min(ATTENDANCE_BREAK_MAX, (b ?? 0) + ATTENDANCE_BREAK_STEP))}
                  disabled={(brk ?? 0) >= ATTENDANCE_BREAK_MAX}
                  aria-label="휴게 10분 늘리기"
                  className="w-16 py-2.5 rounded-lg border border-hairline bg-canvas text-[18px] font-bold text-ink cursor-pointer disabled:opacity-40"
                >+10</button>
              </div>
            )}
          </div>
        )}
        <div className="mt-4">
          <p className="m-0 mb-2 text-[15px] font-semibold text-ink">본인 확인 — 전화번호를 입력하세요</p>
          <div className={`h-[52px] rounded-xl border-2 flex items-center justify-center text-[24px] font-bold tabular-nums tracking-wide ${
            error ? 'border-rose-400 text-rose-600' : 'border-hairline text-ink'
          }`}>
            {digits ? formatPhoneInput(digits) : <span className="text-[16px] font-medium text-ink-faint">010-0000-0000</span>}
          </div>
          {error && <p className="m-0 mt-1.5 text-[13px] font-semibold text-rose-600">{error}</p>}
          <div className="grid grid-cols-3 gap-2 mt-3">
            {KEYPAD.map(k => (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                disabled={busy}
                className={`py-3 rounded-xl border border-hairline text-[20px] font-bold cursor-pointer active:bg-primary-50 disabled:opacity-50 ${
                  k === 'clear' || k === 'back' ? 'bg-canvas-soft text-ink-secondary text-[15px]' : 'bg-canvas text-ink'
                }`}
              >
                {k === 'clear' ? '전체 지움' : k === 'back' ? '←' : k}
              </button>
            ))}
          </div>
        </div>
        <p className="m-0 mt-4 text-[12px] text-ink-faint">
          {isOut ? '퇴근은 한 번만 기록됩니다.' : '출근은 한 번만 기록됩니다.'} 잘못 눌렀다면 관리자에게 알려주세요.
        </p>
        {/* 확인 버튼이 왜 안 눌리는지 바로 위에 알려 준다 */}
        {!ready && !busy && (
          <p className="m-0 mt-3 text-[13px] font-semibold text-amber-700" role="status">
            {!isValidKoreanPhone(digits) ? '전화번호를 끝까지 입력해 주세요' : '쉬는 시간을 골라 주세요'}
          </p>
        )}
        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 py-3.5 rounded-xl border border-hairline bg-canvas-soft text-ink-secondary text-[16px] font-semibold cursor-pointer disabled:opacity-50"
          >
            취소
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || !ready}
            className="flex-1 py-3.5 rounded-xl border-none bg-primary-700 text-white text-[16px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? '기록 중…' : isOut ? '퇴근' : '출근'}
          </button>
        </div>
      </div>
    </div>
  )
}

// 퇴근 직후 그날 근무시간을 크게 보여준다. 숫자는 급여에 들어가는 유급 분(lib/workhours.ts)과 같다
function ClockOutResult({ result, onClose }: { result: ClockOutDone; onClose: () => void }) {
  useBodyScrollLock(true)
  // 하루 마무리 축하 — 결과 팝업이 뜰 때 한 번만 터뜨린다 (canvas-confetti 기본 z-index 100이라 팝업 위로 보인다).
  // 퇴근할 때만 쓰므로 출근부 첫 화면 번들에 넣지 않고 그때 불러온다
  useEffect(() => { import('@/lib/confetti').then(m => m.fireConfetti()) }, [])
  useEffect(() => {
    const id = window.setTimeout(onClose, RESULT_AUTO_CLOSE_MS)
    return () => window.clearTimeout(id)
  }, [onClose])
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      role="dialog"
      aria-modal="true"
      // 입력이 없는 안내 창이라 아무 데나 눌러도 닫는다
      onClick={onClose}
    >
      <div className="bg-canvas w-full max-w-[400px] rounded-2xl shadow-level-2 border border-hairline overflow-hidden text-center">
        <div className="bg-primary-50 px-6 pt-7 pb-6">
          <div className="w-14 h-14 rounded-full bg-primary-700 text-white flex items-center justify-center mx-auto">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
          </div>
          <p className="m-0 mt-3 text-[20px] font-bold text-ink">{result.name}님 퇴근 완료</p>
          <p className="m-0 mt-0.5 text-[14px] text-ink-muted">오늘도 수고하셨어요</p>
        </div>
        <div className="px-6 py-6">
          <p className="m-0 text-[14px] font-semibold text-ink-muted">오늘 근무</p>
          <p className="m-0 mt-1 text-[52px] leading-none font-extrabold text-primary-700 tabular-nums">
            {formatWorkedDuration(result.paidMinutes)}
          </p>
          <p className="m-0 mt-3 text-[14px] text-ink-secondary tabular-nums">
            {result.startTime} ~ {result.endTime} · 휴게 {breakLabel(result.breakMinutes)}
          </p>
          {result.monthPaidMinutes != null && (
            <p className="m-0 mt-2 text-[14px] font-semibold text-ink tabular-nums">
              이번 달 누적 {formatWorkedDuration(result.monthPaidMinutes)}
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="mt-6 w-full py-3.5 rounded-xl border-none bg-primary-700 text-white text-[16px] font-bold cursor-pointer"
          >
            확인
          </button>
        </div>
      </div>
    </div>
  )
}

// ── 관리자: 최근 기록 확인·취소 ─────────────────────────────────────────────

function AdminLog({ entries, onChanged }: { entries: AttendanceLogEntry[]; onChanged: () => void }) {
  const [target, setTarget] = useState<AttendanceLogEntry | null>(null)
  const [busy, setBusy] = useState(false)

  const runVoid = async () => {
    if (!target) return
    setBusy(true)
    const r = await voidAttendance(target.id)
    setBusy(false)
    setTarget(null)
    if (r.success) showMsg(`${target.name}님 ${target.workDate} 기록을 취소했습니다`)
    else showMsg(`오류: ${r.error}`)
    onChanged()
  }

  return (
    <section className="rounded-xl border border-hairline bg-canvas p-4">
      <h2 className="m-0 mb-1 text-[16px] font-bold text-ink">최근 {LOG_DAYS}일 출퇴근 기록</h2>
      <p className="m-0 mb-3 text-[12px] text-ink-faint">
        퇴근을 찍으면 그날 근무표 시간이 실측으로 바뀝니다. 시간 정정은 인사 → 근무표에서, 잘못 누른 기록은 여기서 취소하세요.
      </p>
      {entries.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-muted">기록이 없습니다.</p>
      ) : (
        <ul className="m-0 p-0 list-none divide-y divide-hairline">
          {entries.map(e => (
            <li key={e.id} className="py-2.5 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[14px] font-semibold text-ink">
                  {e.workDate.slice(5)} · {e.name}
                </p>
                <p className="m-0 text-[12px] text-ink-muted tabular-nums">
                  출근 {e.clockIn} · 퇴근 {e.clockOut ?? '—'}
                  {e.breakMinutes != null && ` · 휴게 ${breakLabel(e.breakMinutes)}`}
                  {e.plannedStart && e.plannedEnd && ` · 계획 ${formatTimeRange(e.plannedStart, e.plannedEnd)}`}
                </p>
                <div className="flex flex-wrap gap-1 mt-1">
                  {e.unscheduled && <Flag tone="amber">근무표 없이 출근</Flag>}
                  {e.missingClockOut && <Flag tone="rose">퇴근 누락 — 근무표는 계획값</Flag>}
                  {e.breakShort && <Flag tone="amber">법정 휴게 미달</Flag>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTarget(e)}
                className="shrink-0 px-3 py-1.5 rounded-lg border border-hairline bg-canvas-soft text-[12px] font-semibold text-ink-secondary cursor-pointer hover:bg-rose-50 hover:text-rose-600"
              >
                기록 취소
              </button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!target}
        title="출퇴근 기록을 취소할까요?"
        description={target ? `${target.name}님 ${target.workDate} 기록을 지웁니다. ${
          target.unscheduled ? '근무표 없이 출근해 생긴 근무도 함께 삭제됩니다.'
          : target.status === 'closed' ? '근무표 시간은 원래 계획값으로 돌아갑니다.'
          : '근무표는 그대로입니다.'
        } 취소하면 다시 출근할 수 있습니다.` : undefined}
        confirmLabel="기록 취소"
        danger
        busy={busy}
        dismissOnBackdrop={false}
        onConfirm={runVoid}
        onClose={() => setTarget(null)}
      />
    </section>
  )
}

// 근무표엔 있는데 출근을 안 찍은 날 — 급여가 계획값으로 잡히므로 결근이면 지우고, 일했으면 실측으로 고친다
function MissingClockInList({ items, onChanged }: { items: MissingClockIn[]; onChanged: () => void }) {
  const [absent, setAbsent] = useState<MissingClockIn | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const runAbsent = async () => {
    if (!absent) return
    setBusy(true)
    const r = await removeRosterAssignment(absent.assignmentId)
    setBusy(false)
    setAbsent(null)
    showMsg(r.success ? `${absent.name}님 ${absent.workDate} 근무를 결근으로 지웠습니다` : `오류: ${r.error}`)
    onChanged()
  }

  return (
    <section className="rounded-xl border border-rose-200 bg-rose-50/40 p-4">
      <h2 className="m-0 mb-1 text-[16px] font-bold text-ink">출근 기록 없음 {items.length}건</h2>
      <p className="m-0 mb-3 text-[12px] text-ink-faint">
        근무표엔 있는데 출근을 찍지 않은 날입니다. 그대로 두면 급여는 계획 시간으로 계산됩니다.
        결근이면 &lsquo;결근 처리&rsquo;로 지우고, 실제로 일했다면 &lsquo;시간 정정&rsquo;으로 실측 시간을 넣으세요. 확인을 마치면 목록에서 빠집니다.
      </p>
      <ul className="m-0 p-0 list-none divide-y divide-rose-100">
        {items.map(m => (
          <li key={m.assignmentId} className="py-2">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[14px] font-semibold text-ink">{m.workDate.slice(5)} · {m.name}</p>
                <p className="m-0 text-[12px] text-ink-muted tabular-nums">
                  {m.plannedStart && m.plannedEnd ? `계획 ${formatTimeRange(m.plannedStart, m.plannedEnd)}` : '시간 미정'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(editing === m.assignmentId ? null : m.assignmentId)}
                className="shrink-0 px-3 py-1.5 rounded-lg border border-hairline bg-canvas text-[12px] font-semibold text-ink-secondary cursor-pointer hover:bg-canvas-soft"
              >
                시간 정정
              </button>
              <button
                type="button"
                onClick={() => setAbsent(m)}
                className="shrink-0 px-3 py-1.5 rounded-lg border border-rose-200 bg-canvas text-[12px] font-semibold text-rose-600 cursor-pointer hover:bg-rose-50"
              >
                결근 처리
              </button>
            </div>
            {editing === m.assignmentId && (
              <TimeFixForm item={m} onDone={() => { setEditing(null); onChanged() }} />
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!absent}
        title="결근으로 처리할까요?"
        description={absent ? `${absent.name}님 ${absent.workDate} 근무를 근무표에서 지웁니다. 이 날은 급여에서 빠집니다.` : undefined}
        confirmLabel="결근 처리"
        danger
        busy={busy}
        dismissOnBackdrop={false}
        onConfirm={runAbsent}
        onClose={() => setAbsent(null)}
      />
    </section>
  )
}

// 출근을 못 찍었지만 일한 날 — 실제 시작·종료로 출퇴근 기록을 만든다(키오스크 퇴근과 같은 경로, 기록 취소로 되돌림)
function TimeFixForm({ item, onDone }: { item: MissingClockIn; onDone: () => void }) {
  const [start, setStart] = useState(item.plannedStart?.slice(0, 5) ?? '')
  const [end, setEnd] = useState(item.plannedEnd?.slice(0, 5) ?? '')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!start || !end) { showMsg('시작·종료 시각을 모두 입력하세요'); return }
    setSaving(true)
    const r = await recordMissedAttendance(item.assignmentId, start, end)
    setSaving(false)
    if (!r.success) { showMsg(`오류: ${r.error}`); return }
    showMsg(`${item.name}님 ${item.workDate} 근무를 ${formatTimeRange(start, end)}로 고쳤습니다`)
    onDone()
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
      <input type="time" value={start} onChange={e => setStart(e.target.value)}
        className="px-2 py-1.5 border border-hairline rounded-lg bg-canvas tabular-nums" aria-label="시작" />
      <span className="text-ink-muted">~</span>
      <input type="time" value={end} onChange={e => setEnd(e.target.value)}
        className="px-2 py-1.5 border border-hairline rounded-lg bg-canvas tabular-nums" aria-label="종료" />
      <button type="button" onClick={save} disabled={saving}
        className="px-3 py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer disabled:opacity-50">
        {saving ? '저장 중…' : '저장'}
      </button>
    </div>
  )
}

function Flag({ tone, children }: { tone: 'amber' | 'rose'; children: React.ReactNode }) {
  const cls = tone === 'rose' ? 'bg-rose-50 text-rose-600 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200'
  return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${cls}`}>{children}</span>
}

// 관리자 전용 — 출근부에 띄울 주방 직원을 고른다. 체크 = 보임. 오늘 근무표에 있는 사람은 숨겨도 서버가 다시 띄운다
function RosterEditDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  useBodyScrollLock(true)
  const [entries, setEntries] = useState<AttendanceRosterEntry[] | null>(null)
  const [visible, setVisible] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetchAttendanceRosterSettings().then(res => {
      if (!res.success || !res.data) { setError(res.error ?? '명단을 불러오지 못했습니다.'); return }
      setEntries(res.data)
      setVisible(new Set(res.data.filter(e => !e.hidden).map(e => e.staffId)))
    })
  }, [])

  const toggle = (id: number) => setVisible(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const save = async () => {
    if (!entries) return
    setSaving(true)
    const res = await setAttendanceHidden(entries.filter(e => !visible.has(e.staffId)).map(e => e.staffId))
    setSaving(false)
    if (!res.success) { setError(res.error ?? '저장하지 못했습니다.'); return }
    showMsg('출근부 명단을 저장했어요')
    onSaved()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      role="dialog"
      aria-modal="true"
      aria-label="출근부 명단 편집"
    >
      <div className="bg-canvas w-full max-w-[460px] max-h-[100dvh] flex flex-col rounded-2xl shadow-level-2 border border-hairline">
        <div className="px-6 pt-6 pb-3">
          <p className="m-0 text-[20px] font-bold text-ink">출근부 명단 편집</p>
          <p className="m-0 mt-1 text-[14px] text-ink-muted">체크한 주방 직원만 출근부에 보여요. 숨겨도 오늘 근무표에 있으면 보여요.</p>
        </div>
        {entries && entries.length > 0 && (
          <div className="flex items-center justify-between px-6 pb-2 text-[13px]">
            <span className="text-ink-muted tabular-nums">{visible.size}/{entries.length}명 보임</span>
            <span className="flex gap-3">
              <button type="button" className="text-primary-700 font-semibold cursor-pointer" onClick={() => setVisible(new Set(entries.map(e => e.staffId)))}>전체 선택</button>
              <button type="button" className="text-ink-muted font-semibold cursor-pointer" onClick={() => setVisible(new Set())}>전체 해제</button>
            </span>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-3">
          {!entries && !error && <p className="text-center text-ink-muted py-8">불러오는 중…</p>}
          {entries?.length === 0 && <p className="text-center text-ink-muted py-8">재직 중인 주방 직원이 없습니다.</p>}
          {entries?.map(e => (
            <label key={e.staffId} className="flex items-center gap-3 px-3 py-3 rounded-xl cursor-pointer active:bg-canvas-soft">
              <input
                type="checkbox"
                checked={visible.has(e.staffId)}
                onChange={() => toggle(e.staffId)}
                className="w-5 h-5 accent-primary-700 cursor-pointer"
              />
              <span className={`text-[16px] ${visible.has(e.staffId) ? 'text-ink font-semibold' : 'text-ink-faint'}`}>{e.name}</span>
            </label>
          ))}
        </div>
        {error && <p className="m-0 px-6 pt-2 text-[14px] text-rose-700">{error}</p>}
        <div className="flex gap-2 p-4 border-t border-hairline">
          <button type="button" onClick={onClose} disabled={saving}
            className="flex-1 h-12 rounded-xl border border-hairline bg-canvas text-[16px] font-semibold text-ink-secondary cursor-pointer disabled:opacity-60">
            취소
          </button>
          <button type="button" onClick={save} disabled={!entries || saving}
            className="flex-1 h-12 rounded-xl bg-primary-700 text-white text-[16px] font-bold cursor-pointer disabled:opacity-60">
            {saving ? '저장 중…' : '저장'}
          </button>
        </div>
      </div>
    </div>
  )
}
