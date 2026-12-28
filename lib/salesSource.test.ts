import { expect, it } from 'vitest'
import { salesSourceLabel } from './salesSource'

it('금액 출처 이름', () => {
  expect(salesSourceLabel(0, 0)).toBe('POS 대략')
  expect(salesSourceLabel(0, 5)).toBe('POS 대략')
  expect(salesSourceLabel(5, 5)).toBe('전산 입력')
  expect(salesSourceLabel(2, 5)).toBe('전산 입력 2일, 나머지 POS 대략')
})
