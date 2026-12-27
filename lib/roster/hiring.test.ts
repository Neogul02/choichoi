import { describe, it, expect } from 'vitest'
import type { RosterShift } from '@/types/database'
import { computeOpenings, formatOpeningDates, type HiringSource } from './hiring'
import { buildJobPost, defaultPostOptions, monthPart, placeFromPopupName } from './jobPost'

const popup = { id: 35, name: '홍대 AK #2', start_date: '2027-01-01', end_date: '2027-01-14', weekend_days: [0, 6], holidays_as_weekend: true }
const shift = (over: Partial<RosterShift>): RosterShift => ({
  id: 1, staff_role: 'cashier', popup_id: 35, name: '오전', start_time: '10:30', end_time: '17:00',
  weekday_required: 2, weekend_required: 2, active_from: '2027-01-01', active_to: '2027-01-14',
  break_minutes: 30, sort_order: 0, created_at: '', ...over,
})
const am = shift({})
const pm = shift({ id: 2, name: '오후', start_time: '16:00', end_time: '22:00', sort_order: 1 })
const full = shift({ id: 3, name: '풀타임', end_time: '22:00', weekday_required: 0, weekend_required: 0, break_minutes: 60, sort_order: 2 })

const source = (over: Partial<HiringSource> = {}): HiringSource => ({
  popups: [popup], shifts: [pm, full, am], assignments: [], requirements: [], closedDays: [], ...over,
})
const assign = (date: string, shiftId: number, n: number) => Array.from({ length: n }, () => ({ work_date: date, shift_id: shiftId }))

describe('computeOpenings', () => {
  it('필요 인원에서 배정을 뺀 만큼만 부족으로 센다', () => {
    const [p] = computeOpenings(source({ assignments: [...assign('2027-01-01', 1, 2), ...assign('2027-01-02', 1, 1), ...assign('2027-01-03', 1, 3)] }), '2026-12-27')
    const amOpen = p.openings.filter(o => o.shiftId === 1)
    expect(amOpen.find(o => o.date === '2027-01-01')).toBeUndefined()
    expect(amOpen.find(o => o.date === '2027-01-02')).toMatchObject({ required: 2, assigned: 1, short: 1 })
    expect(amOpen.find(o => o.date === '2027-01-03')).toBeUndefined()
    expect(p.totalRequired).toBe(56)
    expect(p.totalShort).toBe(28 + 28 - 5 + 0)
  })

  it('지난 날·끝난 팝업·휴무일은 빼고, 날짜별 예외 인원을 따른다', () => {
    const [p] = computeOpenings(source({
      shifts: [am],
      requirements: [{ work_date: '2027-01-13', shift_id: 1, required: 1 }],
      closedDays: [{ popup_id: 35, closed_date: '2027-01-14', reason: null }],
    }), '2027-01-12')
    expect(p.openings.map(o => [o.date, o.short])).toEqual([['2027-01-12', 2], ['2027-01-13', 1]])
    expect(computeOpenings(source(), '2027-01-15')).toEqual([])
  })
})

describe('formatOpeningDates', () => {
  it('이어진 날짜를 묶고 인원이 다르면 끊는다', () => {
    expect(formatOpeningDates([
      { date: '2026-12-31', short: 1 }, { date: '2027-01-01', short: 1 }, { date: '2027-01-02', short: 2 }, { date: '2027-01-05', short: 2 },
    ])).toBe('12/31~1/1 1명, 1/2 2명, 1/5 2명')
  })
})

describe('buildJobPost', () => {
  // 사장님이 실제로 올리던 홍대 공고와 글자까지 같아야 한다
  it('홍대 팝업은 기존 당근알바 공고와 같은 글이 나온다', () => {
    const [p] = computeOpenings(source(), '2026-12-27')
    expect(buildJobPost(p, defaultPostOptions(p, '2026-12-27'), '2026-12-27')).toBe(`안녕하세요, 전국 백화점, 역사 팝업스토어 위주로 과일산도를 판매하는 히요리산도입니다.

1월초 홍대AK PLAZA 내에서 팝업스토어 캐셔 판매를 도와주실분을 구해요!

단기간 알바이지만 전국 팝업을 다니는 만큼 일 잘하시고 마음에 드시는분들은 히요리산도 정직원인 팀원으로 모시고 있어요!

시간약속 잘 지키시고 손 빠르신분 좋아요!

[근무기간]
1/1 ~ 1/14 (2주간 진행)

[지원파트]
오전파트 10:30 ~ 17:00 30분 쉬는시간
오후파트 16:00 ~ 22:00 30분 쉬는시간
풀타임 10:30 ~ 22:00 1시간 쉬는시간

* 공휴일 오전은 10:00 출근

* 근로계약서, 쉬는시간 보장

필수사항: 1년 이내 발급받은 보건증

시급 : 13,000원 (주휴포함 시급)

[우대사항]
1/1부터 팝업전체기간 가능하신분, akplaza pos, 서비스업 경력자

지원하실때
“(업무가능한기간/선호파트/전화번호) 지원합니다”
이렇게 해주시면 빠르게 연락드릴수 있어요`)
  })

  it('다 찬 파트는 빼고, 진행 중이면 오늘부터 적고, 구하는 날짜를 붙인다', () => {
    const assignments = Array.from({ length: 14 }, (_, i) => assign(`2027-01-${String(i + 1).padStart(2, '0')}`, 1, 2)).flat()
    const [p] = computeOpenings(source({ assignments }), '2027-01-12')
    const text = buildJobPost(p, { ...defaultPostOptions(p, '2027-01-12'), showOpenDates: true }, '2027-01-12')
    expect(text).not.toContain('오전파트')
    expect(text).toContain('1/12 ~ 1/14 (3일간 진행)')
    expect(text).toContain('→ 구하는 날짜: 1/12~1/14 2명')
    expect(text).not.toContain('공휴일')
  })

  it('시간을 정하지 않은 기본 파트(00:00~24:00)는 시간 협의로 적는다', () => {
    const [p] = computeOpenings(source({ shifts: [shift({ name: '종일', start_time: '00:00', end_time: '24:00' })] }), '2026-12-27')
    const text = buildJobPost(p, defaultPostOptions(p, '2026-12-27'), '2026-12-27')
    expect(text).toContain('종일파트 시간 협의')
    expect(text).not.toContain('00:00')
  })
})

it('팝업 이름을 공고용 장소로, 날짜를 월 표현으로 바꾼다', () => {
  expect(['홍대 AK #2', 'AK평택', '대구신세계 #4', '분당 AK (장기)', '창원 롯데백화점'].map(placeFromPopupName))
    .toEqual(['홍대AK PLAZA', '평택AK PLAZA', '대구신세계', '분당AK PLAZA', '창원 롯데백화점'])
  expect(['2027-01-01', '2027-01-15', '2027-01-25'].map(monthPart)).toEqual(['1월초', '1월 중순', '1월말'])
})
