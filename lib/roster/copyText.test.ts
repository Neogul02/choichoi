import { describe, it, expect } from 'vitest'
import { buildRosterNotice, DEFAULT_NOTICE_OPTIONS as base, type NoticeOptions } from './copyText'

const shift = { start_time: '10:00', end_time: '18:00', break_minutes: 60 }
const person = (name: string, o: Partial<{ start_time: string; end_time: string; break_minutes: number; phone: string }> = {}) => ({
  start_time: o.start_time ?? null, end_time: o.end_time ?? null, break_minutes: o.break_minutes ?? null,
  staff_profiles: { name, phone: o.phone ?? null },
})
const day = (assigned: ReturnType<typeof person>[], opts: Partial<NoticeOptions> = {}) =>
  buildRosterNotice({ title: '안내', days: [{ parts: [{ shiftId: 1, label: '오전', shift, assigned }] }] }, { ...base, ...opts }).split('\n').slice(2)

describe('근무 안내 문구', () => {
  it('파트와 같으면 이름만, 다른 시간·휴게만 괄호에 적는다', () => {
    expect(day([
      person('가', { start_time: '10:00:00', end_time: '18:00:00', break_minutes: 60 }),
      person('나', { start_time: '15:00', end_time: '18:30', break_minutes: 0 }),
      person('다', { break_minutes: 90 }),
    ])).toEqual(['[오전] 10:00~18:00 · 휴게 1시간', '· 가', '· 나 (15:00~18:30, 휴게 없음)', '· 다 (휴게 1시간 30분)'])
  })
  it('전원이 같은 시간으로 수정됐으면 파트 줄에 그 시간을 적는다', () => {
    expect(day([person('가', { start_time: '09:30', break_minutes: 30 }), person('나', { start_time: '09:30:00', break_minutes: 30 })]))
      .toEqual(['[오전] 09:30~18:00 · 휴게 30분', '· 가', '· 나'])
  })
  it('전화번호·휴게·모두의 시간을 켜고 끈다', () => {
    const people = [person('가', { phone: '01012345678' }), person('나', { start_time: '12:00', break_minutes: 0 })]
    expect(day(people)).toEqual(['[오전] 10:00~18:00 · 휴게 1시간', '· 가 010-1234-5678', '· 나 (12:00~18:00, 휴게 없음)'])
    expect(day(people, { phone: false, breaks: false, everyTime: true })).toEqual(['[오전] 10:00~18:00', '· 가 (10:00~18:00)', '· 나 (12:00~18:00)'])
  })
  it('일간은 파트 사이를 띄우고, 뺀 파트는 적지 않는다', () => {
    const parts = [1, 2].map(id => ({ shiftId: id, label: `파트${id}`, shift, assigned: [person('가')] }))
    const notice = { title: '안내', days: [{ closed: '휴무 · 정기휴점', parts }] }
    expect(buildRosterNotice(notice, base)).toBe('안내\n\n휴무 · 정기휴점\n\n[파트1] 10:00~18:00 · 휴게 1시간\n· 가\n\n[파트2] 10:00~18:00 · 휴게 1시간\n· 가')
    expect(buildRosterNotice(notice, base, [1])).not.toContain('파트1')
  })
  it('주간은 날짜 아래에 붙여 적고 빈 날은 건너뛴다', () => {
    const part = { shiftId: 1, label: '오전', shift, assigned: [person('가')] }
    expect(buildRosterNotice({ title: '주간', days: [{ heading: '1일', parts: [part] }, { heading: '2일', parts: [] }, { heading: '3일', parts: [part] }] }, base))
      .toBe('주간\n\n1일\n[오전] 10:00~18:00 · 휴게 1시간\n· 가\n\n3일\n[오전] 10:00~18:00 · 휴게 1시간\n· 가')
    expect(buildRosterNotice({ title: '주간', days: [] }, base)).toBe('주간\n\n배정된 근무자가 없습니다.')
  })
})
