import type { RosterShift } from '@/types/database'
import { addDays } from '@/lib/date'
import { isKoreanHoliday } from '@/lib/holidays'
import { isFullDay, resolveBreakMinutes } from '@/lib/workhours'
import { formatBreakMinutes } from '@/lib/utils'
import { companyStandardRate } from '@/lib/wagePolicy'
import { hasWeekendTimes } from '@/lib/roster/query-helpers'
import { formatOpeningDates, type PopupOpenings } from '@/lib/roster/hiring'

/** 당근알바 공고 — 고정 문구는 사장님이 쓰던 양식 그대로, 팝업마다 다른 값만 채운다 */
export interface JobPostOptions {
  /** 본문에 들어갈 장소 이름 */
  place: string
  hourlyWage: number
  /** 공고에 올릴 파트 id */
  shiftIds: number[]
  /** 파트마다 아직 비어 있는 날짜를 적을지 */
  showOpenDates: boolean
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`

/** `홍대 AK #2` → `홍대AK PLAZA` — 회차·괄호 메모를 떼고 AK는 정식 이름으로 쓴다 */
export function placeFromPopupName(name: string): string {
  const base = name.replace(/\([^)]*\)/g, '').replace(/#\s*\d+/g, '').trim().replace(/\s+/g, ' ')
  const ak = base.match(/^(?:AK\s*(.+)|(.+?)\s*AK)$/i)
  return ak ? `${(ak[1] ?? ak[2]).trim()}AK PLAZA` : base
}

/** 1~10일 초, 11~20일 중순, 그 뒤 말 */
export function monthPart(date: string): string {
  const day = Number(date.slice(8))
  return `${Number(date.slice(5, 7))}월${day <= 10 ? '초' : day <= 20 ? ' 중순' : '말'}`
}

function datesBetween(from: string, to: string): string[] {
  const dates: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d)
  return dates
}

const posName = (place: string) =>
  /AK/i.test(place) ? 'akplaza pos' : place.includes('신세계') ? '신세계 pos' : place.includes('롯데') ? '롯데 pos' : '백화점 pos'

/**
 * 처음에 골라 둘 파트 — 사람이 모자란 파트와, 필요 인원을 0으로 둔 파트(풀타임처럼 지원만 받는 자리).
 * 이미 다 찬 파트는 뺀다. 모자란 곳이 없으면 전부 고른다(미리 공고를 써 두는 경우).
 */
export function defaultPostOptions(p: PopupOpenings, today: string): JobPostOptions {
  const short = new Set(p.openings.map(o => o.shiftId))
  const picked = p.shifts.filter(s => short.has(s.id) || (s.weekday_required === 0 && s.weekend_required === 0))
  return {
    place: placeFromPopupName(p.popup.name),
    hourlyWage: companyStandardRate(p.popup.start_date > today ? p.popup.start_date : today),
    shiftIds: (short.size > 0 ? picked : p.shifts).map(s => s.id),
    showOpenDates: false,
  }
}

export function buildJobPost(p: PopupOpenings, opts: JobPostOptions, today: string): string {
  const { popup } = p
  // 이미 시작한 팝업은 오늘부터 끝까지만 구한다
  const from = popup.start_date > today ? popup.start_date : today
  const dates = datesBetween(from, popup.end_date)
  const duration = dates.length >= 7 && dates.length % 7 === 0 ? `${dates.length / 7}주간` : `${dates.length}일간`
  const shifts = p.shifts.filter(s => opts.shiftIds.includes(s.id))

  const breakText = (min: number) => (min === 0 ? '' : ` ${formatBreakMinutes(min)} 쉬는시간`)
  const timeText = (start: string, end: string, breakMin: number) =>
    // 00:00~24:00은 파트 시간을 아직 정하지 않은 기본값이라 그대로 내보내지 않는다
    isFullDay(start, end) ? '시간 협의' : `${start.slice(0, 5)} ~ ${end.slice(0, 5)}${breakText(breakMin)}`
  const shiftLabel = (s: RosterShift) => (/(타임|파트)$/.test(s.name) ? s.name : `${s.name}파트`)

  const partLines = shifts.flatMap(s => {
    const lines = [`${shiftLabel(s)} ${timeText(s.start_time, s.end_time, resolveBreakMinutes(null, s.break_minutes))}`]
    if (hasWeekendTimes(s)) {
      lines.push(`  (주말·공휴일 ${timeText(s.weekend_start_time!, s.weekend_end_time!, resolveBreakMinutes(null, s.weekend_break_minutes ?? s.break_minutes))})`)
    }
    const open = opts.showOpenDates ? p.openings.filter(o => o.shiftId === s.id) : []
    if (open.length > 0) lines.push(`  → 구하는 날짜: ${formatOpeningDates(open)}`)
    return lines
  })

  // 파트에 주말 시간을 따로 넣지 않았을 때만, 10시보다 늦게 여는 팝업의 공휴일 안내를 붙인다
  const holidayNote = dates.some(isKoreanHoliday)
    && shifts.length > 0
    && !shifts.some(hasWeekendTimes)
    && shifts.every(s => s.start_time.slice(0, 5) > '10:00')
    ? ['* 공휴일 오전은 10:00 출근', '']
    : []

  return [
    '안녕하세요, 전국 백화점, 역사 팝업스토어 위주로 과일산도를 판매하는 히요리산도입니다.',
    '',
    `${monthPart(from)} ${opts.place} 내에서 팝업스토어 캐셔 판매를 도와주실분을 구해요!`,
    '',
    '단기간 알바이지만 전국 팝업을 다니는 만큼 일 잘하시고 마음에 드시는분들은 히요리산도 정직원인 팀원으로 모시고 있어요!',
    '',
    '시간약속 잘 지키시고 손 빠르신분 좋아요!',
    '',
    '[근무기간]',
    `${md(from)} ~ ${md(popup.end_date)} (${duration} 진행)`,
    '',
    '[지원파트]',
    ...(partLines.length > 0 ? partLines : ['시간 협의']),
    '',
    ...holidayNote,
    '* 근로계약서, 쉬는시간 보장',
    '',
    '필수사항: 1년 이내 발급받은 보건증',
    '',
    `시급 : ${opts.hourlyWage.toLocaleString('ko-KR')}원 (주휴포함 시급)`,
    '',
    '[우대사항]',
    `${md(from)}부터 팝업전체기간 가능하신분, ${posName(opts.place)}, 서비스업 경력자`,
    '',
    '지원하실때',
    '“(업무가능한기간/선호파트/전화번호) 지원합니다”',
    '이렇게 해주시면 빠르게 연락드릴수 있어요',
  ].join('\n')
}
