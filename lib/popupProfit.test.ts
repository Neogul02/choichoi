import { expect, it } from 'vitest'
import { popupProfit } from './popupProfit'

it('매출 − 수수료 − 인건비', () => {
  expect(popupProfit(1_000_000, 32, 200_000)).toEqual({ revenue: 1_000_000, fee: 320_000, labor: 200_000, left: 480_000, ratio: 0.48 })
})
it('수수료 미설정이면 null로 두고 빼지 않는다', () => {
  expect(popupProfit(100, null, 40)).toMatchObject({ fee: null, left: 60 })
  // 재료비를 넣으면 그만큼 더 뺀다
  expect(popupProfit(100, null, 40, 25).left).toBe(35)
})
it('매출이 없으면 비율이 없고 적자도 그대로 보인다', () => {
  expect(popupProfit(0, 30, 50_000)).toMatchObject({ fee: 0, left: -50_000, ratio: null })
})
