import { describe, expect, it } from 'vitest'
import { withEul, withIga, withRo } from './josa'

describe('조사 고르기', () => {
  it('숫자·영문으로 끝나는 팝업 이름은 읽는 소리로 판정한다', () => {
    expect(withRo('대구 신세계 #3')).toBe('대구 신세계 #3으로')
    expect(withRo('대구 신세계 #2')).toBe('대구 신세계 #2로')
    expect(withRo('서울역 #1')).toBe('서울역 #1로')
    expect(withRo('평택 AK')).toBe('평택 AK로')
  })
  it('한글 받침 — ㄹ받침은 로', () => {
    expect(withRo('주방')).toBe('주방으로')
    expect(withRo('서울')).toBe('서울로')
    expect(withRo('부산(본점)')).toBe('부산(본점)으로')
    expect(withIga('주민등록번호')).toBe('주민등록번호가')
    expect(withIga('보건증')).toBe('보건증이')
    expect(withEul('계좌')).toBe('계좌를')
  })
  it('빈 이름도 깨지지 않는다', () => {
    expect(withRo('')).toBe('로')
  })
})
