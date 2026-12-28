import { describe, expect, it } from 'vitest'
import { birthMatchesMaskedResident, normalizeBirth } from './kakaoLinkMatch'

describe('normalizeBirth', () => {
  it('여러 형식을 YYMMDD로', () => {
    expect(normalizeBirth('990101')).toBe('990101')
    expect(normalizeBirth('19990101')).toBe('990101')
    expect(normalizeBirth('2003-07-15')).toBe('030715')
    expect(normalizeBirth('2003. 7. 15')).toBe(null) // 자리수가 모자라면 받지 않는다
  })
  it('잘못된 월·일은 거절', () => {
    expect(normalizeBirth('991301')).toBe(null)
    expect(normalizeBirth('990100')).toBe(null)
    expect(normalizeBirth('12345')).toBe(null)
  })
})

describe('birthMatchesMaskedResident', () => {
  it('마스킹값 앞 6자리와 비교', () => {
    expect(birthMatchesMaskedResident('990101-1******', '990101')).toBe(true)
    expect(birthMatchesMaskedResident('990101-1******', '990102')).toBe(false)
    expect(birthMatchesMaskedResident(null, '990101')).toBe(false)
  })
})
