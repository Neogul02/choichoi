import { describe, it, expect } from 'vitest'
import { buildMyRecords, buildMilestones } from './myRecords'

const d = (date: string, popupId: number | null = 1, paidMinutes = 300) => ({ date, paidMinutes, popupId, popupName: popupId ? `팝업${popupId}` : null })

describe('내 기록', () => {
  const r = buildMyRecords([
    d('2026-10-30', 1), d('2026-10-31', 1), d('2026-11-01', 2), d('2026-11-05', 2),
    d('2026-12-01', null), d('2026-12-02', 3), d('2026-12-02', null), d('2026-12-20', 3),
  ], '2026-12-16')
  it('오늘 이후 근무는 빼고 날짜 단위로 센다', () => {
    expect(r.totalDays).toBe(6)
    expect(r.firstDate).toBe('2026-10-30')
    expect(r.daysSinceFirst).toBe(48)
  })
  it('팝업은 처음 일한 순서, 주방(팝업 없음)은 제외', () => {
    expect(r.popups.map(p => `${p.name}:${p.days}`)).toEqual(['팝업1:2', '팝업2:2', '팝업3:1'])
  })
  it('월별 시간과 최장 연속', () => {
    expect(r.thisMonthHours).toBe(15)
    expect(r.lastMonthHours).toBe(10)
    expect(r.longestStreak).toBe(3) // 10/30~11/1
  })
  it('마일스톤 — 달성 전은 진행 표시, 주문은 있을 때만', () => {
    const m = buildMilestones(r, 0)
    expect(m.find(x => x.key === 'first')?.achieved).toBe(true)
    expect(m.find(x => x.key === 'days10')?.progress).toBe('6/10일')
    expect(m.find(x => x.key === 'popups3')?.achieved).toBe(true)
    expect(m.some(x => x.key.startsWith('orders'))).toBe(false)
    expect(buildMilestones(r, 1200).find(x => x.key === 'orders1000')?.achieved).toBe(true)
  })
})
