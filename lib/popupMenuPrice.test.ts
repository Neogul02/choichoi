import { describe, it, expect } from 'vitest'
import { popupMenuPrice, popupPriceKey } from './popupMenuPrice'

describe('popupMenuPrice', () => {
  const prices = new Map([[popupPriceKey(37, 38), 9000], [popupPriceKey(37, 63), 1000]])

  it('따로 정한 팝업만 그 가격, 나머지는 기본 가격', () => {
    expect(popupMenuPrice(prices, 37, { id: 38, price: 9500 })).toBe(9000)
    expect(popupMenuPrice(prices, 39, { id: 38, price: 9500 })).toBe(9500)
    expect(popupMenuPrice(prices, 37, { id: 57, price: '9000' })).toBe(9000)
  })

  it('할인 메뉴로 바뀌어 부호가 어긋난 팝업 가격은 쓰지 않는다', () => {
    expect(popupMenuPrice(prices, 37, { id: 63, price: -500 })).toBe(-500)
  })
})
