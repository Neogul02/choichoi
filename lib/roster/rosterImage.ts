import { DAY_NAMES, isWeekendDay, type WeekendConfig } from '@/lib/staffing'
import { isKoreanHoliday } from '@/lib/holidays'
import { formatTimeRange } from '@/lib/workhours'
import { dayOfWeek } from '@/lib/date'

/**
 * 주간 근무표 공유 이미지 — 카톡 단톡방에 올리기 좋은 PNG.
 * 모델 만들기(순수, 테스트 대상)와 캔버스 그리기를 나눈다.
 */

export interface RosterImageColumn {
  date: string
  /** "12/14 (월)" */
  label: string
  dow: number
  holiday: boolean
  weekend: boolean
  closed: string | null
}

export interface RosterImageCell {
  /** 그 날 파트 시간(주말이면 주말 시간) */
  time: string
  names: { name: string; time?: string }[]
}

export interface RosterImageRow {
  label: string
  cells: RosterImageCell[]
}

export interface RosterImageModel {
  title: string
  subtitle: string
  columns: RosterImageColumn[]
  rows: RosterImageRow[]
}

interface ShiftLike { id: number; start_time: string; end_time: string }
interface AssignmentLike { start_time: string | null; end_time: string | null; staff_profiles?: { name: string } | null; staff_id: number }

export function buildRosterImageModel<S extends ShiftLike>(p: {
  title: string
  dates: string[]
  shifts: S[]
  getAssigned: (date: string, shiftId: number) => AssignmentLike[]
  getShiftOn: (date: string, shift: S) => S
  getShiftLabel: (shift: S) => string
  /** 휴무 라벨(없으면 null) */
  getClosedLabel: (date: string) => string | null
  weekendCfg?: WeekendConfig | null
}): RosterImageModel {
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`
  const columns = p.dates.map(date => {
    const dow = dayOfWeek(date)
    return {
      date,
      label: `${md(date)} (${DAY_NAMES[dow]})`,
      dow,
      holiday: isKoreanHoliday(date),
      weekend: isWeekendDay(date, p.weekendCfg),
      closed: p.getClosedLabel(date),
    }
  })
  // 한 주 내내 배정이 없는 파트는 줄을 만들지 않는다 — 이미지가 쓸데없이 길어진다
  const rows = p.shifts
    .map(shift => ({
      label: p.getShiftLabel(shift),
      cells: p.dates.map(date => {
        const dayShift = p.getShiftOn(date, shift)
        const base = `${dayShift.start_time.slice(0, 5)}~${dayShift.end_time.slice(0, 5)}`
        return {
          time: formatTimeRange(dayShift.start_time, dayShift.end_time),
          names: p.getAssigned(date, shift.id).map(a => {
            const t = a.start_time && a.end_time ? `${a.start_time.slice(0, 5)}~${a.end_time.slice(0, 5)}` : base
            return { name: a.staff_profiles?.name ?? `#${a.staff_id}`, ...(t !== base ? { time: t } : {}) }
          }),
        }
      }),
    }))
    .filter(r => r.cells.some(c => c.names.length > 0))
  return {
    title: p.title,
    subtitle: `${md(p.dates[0])} ~ ${md(p.dates[p.dates.length - 1])} 근무표`,
    columns,
    rows,
  }
}

// ── 그리기 ──────────────────────────────────────────────────────────
const C = {
  bg: '#ffffff',
  ink: '#1c1c1e',
  muted: '#6b6b70',
  faint: '#aeaeb2',
  line: '#e3e3e8',
  head: '#f4f6f5',
  tint: '#0b6b4a',
  tintSoft: '#e8f3ee',
  sun: '#e5484d',
  sat: '#2f6fdb',
  weekendBg: '#f5f8ff',
  closedBg: '#f2f2f4',
}
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif'

export async function drawRosterImage(model: RosterImageModel, scale = 2): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) await document.fonts.ready
  const PAD = 28
  const LABEL_W = 120
  const COL_W = 132
  const HEAD_H = 52
  const TITLE_H = 76
  const NAME_H = 22
  const TIME_H = 16
  const CELL_PAD = 10

  const rowHeights = model.rows.map(r => {
    const tallest = Math.max(1, ...r.cells.map(c => c.names.reduce((h, n) => h + NAME_H + (n.time ? TIME_H : 0), 0)))
    return Math.max(64, tallest + 2 * CELL_PAD + 18)
  })
  const width = PAD * 2 + LABEL_W + COL_W * model.columns.length
  const height = PAD * 2 + TITLE_H + HEAD_H + rowHeights.reduce((a, b) => a + b, 0) + 28

  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.textBaseline = 'top'

  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, width, height)

  // 제목
  ctx.fillStyle = C.ink
  ctx.font = `800 26px ${FONT}`
  ctx.fillText(model.title, PAD, PAD)
  ctx.fillStyle = C.muted
  ctx.font = `600 15px ${FONT}`
  ctx.fillText(model.subtitle, PAD, PAD + 36)

  const top = PAD + TITLE_H
  const left = PAD + LABEL_W

  // 헤더
  ctx.fillStyle = C.head
  ctx.fillRect(PAD, top, width - PAD * 2, HEAD_H)
  model.columns.forEach((col, i) => {
    const x = left + i * COL_W
    if (col.weekend) { ctx.fillStyle = C.weekendBg; ctx.fillRect(x, top, COL_W, HEAD_H) }
    ctx.fillStyle = col.dow === 0 || col.holiday ? C.sun : col.dow === 6 ? C.sat : C.ink
    ctx.font = `700 15px ${FONT}`
    ctx.textAlign = 'center'
    ctx.fillText(col.label, x + COL_W / 2, top + (col.holiday ? 9 : 17))
    if (col.holiday) {
      ctx.font = `600 11px ${FONT}`
      ctx.fillText('공휴일', x + COL_W / 2, top + 30)
    }
    ctx.textAlign = 'left'
  })

  // 본문
  let y = top + HEAD_H
  model.rows.forEach((row, ri) => {
    const h = rowHeights[ri]
    ctx.fillStyle = C.tint
    ctx.font = `800 15px ${FONT}`
    wrapText(ctx, row.label, PAD + 10, y + CELL_PAD, LABEL_W - 16, 19)
    row.cells.forEach((cell, ci) => {
      const col = model.columns[ci]
      const x = left + ci * COL_W
      if (col.closed) { ctx.fillStyle = C.closedBg; ctx.fillRect(x, y, COL_W, h) }
      else if (col.weekend) { ctx.fillStyle = C.weekendBg; ctx.fillRect(x, y, COL_W, h) }
      ctx.textAlign = 'center'
      if (col.closed) {
        ctx.fillStyle = C.faint
        ctx.font = `700 14px ${FONT}`
        ctx.fillText('휴무', x + COL_W / 2, y + h / 2 - 8)
        ctx.textAlign = 'left'
        return
      }
      ctx.fillStyle = C.faint
      ctx.font = `500 11px ${FONT}`
      ctx.fillText(cell.time, x + COL_W / 2, y + CELL_PAD)
      let ny = y + CELL_PAD + 18
      for (const n of cell.names) {
        ctx.fillStyle = C.ink
        ctx.font = `700 15px ${FONT}`
        ctx.fillText(n.name, x + COL_W / 2, ny)
        ny += NAME_H
        if (n.time) {
          ctx.fillStyle = C.tint
          ctx.font = `600 11px ${FONT}`
          ctx.fillText(n.time, x + COL_W / 2, ny - 3)
          ny += TIME_H
        }
      }
      if (cell.names.length === 0) {
        ctx.fillStyle = C.line
        ctx.font = `600 14px ${FONT}`
        ctx.fillText('—', x + COL_W / 2, y + CELL_PAD + 20)
      }
      ctx.textAlign = 'left'
    })
    y += h
    ctx.strokeStyle = C.line
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(PAD, y + 0.5); ctx.lineTo(width - PAD, y + 0.5); ctx.stroke()
  })

  // 세로 구분선
  ctx.strokeStyle = C.line
  for (let i = 0; i <= model.columns.length; i++) {
    const x = left + i * COL_W + 0.5
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, y); ctx.stroke()
  }

  ctx.fillStyle = C.faint
  ctx.font = `500 11px ${FONT}`
  ctx.fillText('히요리산도 · choichoi', PAD, height - PAD - 4)

  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('이미지를 만들지 못했습니다'))), 'image/png'))
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number) {
  let line = ''
  let yy = y
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      ctx.fillText(line, x, yy)
      line = ch
      yy += lineH
    } else line += ch
  }
  if (line) ctx.fillText(line, x, yy)
}
