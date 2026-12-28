import { expect, it } from 'vitest'
import { popupPrepItems, type PrepSource } from './popupPrep'

const placeholder = { name: '종일', start_time: '00:00', end_time: '24:00' }
const base: PrepSource = { popup: { is_active: false, fee_percent: null }, sellingCount: 12, hiddenCount: 0, priceCount: 0, shifts: [placeholder], totalRequired: 28, totalShort: 28, closedCount: 0 }
const states = (s: PrepSource) => Object.fromEntries(popupPrepItems(s).map(i => [i.key, i.state]))

it('막 만든 팝업', () => {
  expect(states(base)).toEqual({ active: 'todo', fee: 'todo', menu: 'check', shifts: 'todo', roster: 'todo', closed: 'check' })
})
it('준비가 끝난 팝업', () => {
  expect(states({ ...base, popup: { is_active: true, fee_percent: 0 }, priceCount: 1, shifts: [placeholder, { name: '오전', start_time: '10:00', end_time: '15:00' }], totalShort: 0, closedCount: 1 }))
    .toEqual({ active: 'done', fee: 'done', menu: 'done', shifts: 'done', roster: 'done', closed: 'done' })
})
it('필요 인원이 0이면 배정이 끝난 것으로 보지 않는다', () => {
  expect(states({ ...base, totalRequired: 0, totalShort: 0 }).roster).toBe('todo')
})
