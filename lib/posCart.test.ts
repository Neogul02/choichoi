import { describe, expect, it } from 'vitest'
import { POS_CART_TTL_MS, isSameCart, mergeCarts, parseCart, serializeCart } from './posCart'

const NOW = 1_800_000_000_000

describe('POS 장바구니 보관', () => {
  it('같은 근무지·제한 시간 안이면 되살린다', () => {
    expect(parseCart(serializeCart('1', { 3: 2, 4: 0 }, NOW), '1', NOW + POS_CART_TTL_MS)).toEqual({ 3: 2 })
  })
  it('다른 근무지·오래된 것·빈 것·깨진 값은 버린다', () => {
    const raw = serializeCart('1', { 3: 2 }, NOW)
    expect(parseCart(raw, '2', NOW)).toBeNull()
    expect(parseCart(raw, '1', NOW + POS_CART_TTL_MS + 1)).toBeNull()
    expect(parseCart(serializeCart('1', { 3: 0 }, NOW), '1', NOW)).toBeNull()
    expect(parseCart('{oops', '1', NOW)).toBeNull()
    expect(parseCart(serializeCart('1', { 3: -1 }, NOW), '1', NOW)).toBeNull()
  })
  it('실패한 주문이 그대로 담겨 있는지 구분한다', () => {
    const items = [{ id: 1, count: 2 }, { id: 5, count: 1 }]
    expect(isSameCart({ 1: 2, 5: 1, 7: 0 }, items)).toBe(true)
    expect(isSameCart({ 1: 2, 5: 2 }, items)).toBe(false)
    expect(isSameCart({ 1: 2, 5: 1, 7: 1 }, items)).toBe(false)
    expect(isSameCart({}, items)).toBe(false)
  })
  it('되돌리기는 새로 담은 것과 합친다', () => {
    expect(mergeCarts({ 1: 1 }, { 1: 2, 3: 1 })).toEqual({ 1: 3, 3: 1 })
  })
})
