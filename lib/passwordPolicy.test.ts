import { describe, expect, it } from 'vitest'
import { isPhonePassword, newPasswordProblem } from './passwordPolicy'

const phone = '01012345678'

describe('isPhonePassword', () => {
  it('전화번호 그대로면 true (하이픈 있어도)', () => {
    expect(isPhonePassword('01012345678', phone)).toBe(true)
    expect(isPhonePassword('010-1234-5678', phone)).toBe(true)
  })
  it('다르면 false', () => {
    expect(isPhonePassword('01012345679', phone)).toBe(false)
    expect(isPhonePassword('abc01012345678', phone)).toBe(false)
    expect(isPhonePassword('01012345678', null)).toBe(false)
  })
})

describe('newPasswordProblem', () => {
  it('짧으면 거절', () => expect(newPasswordProblem('ab12', 'ab12', phone)).toMatch('8자'))
  it('전화번호면 거절', () => expect(newPasswordProblem('010-1234-5678', '010-1234-5678', phone)).toMatch('전화번호'))
  it('숫자만이면 거절', () => expect(newPasswordProblem('12345678', '12345678', phone)).toMatch('영문'))
  it('확인이 다르면 거절', () => expect(newPasswordProblem('sando1234', 'sando1235', phone)).toMatch('서로'))
  it('괜찮으면 null', () => expect(newPasswordProblem('sando1234', 'sando1234', phone)).toBeNull())
})
