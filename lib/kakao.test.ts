import { describe, expect, it } from 'vitest'
import { cleanPopupParam, kakaoUnlinkedView, maskName, normalizeKakaoPhone, parseKakaoMe, parseKakaoMode, signPayload, verifyPayload } from './kakao'

const secret = 'test-secret'

describe('서명 쿠키', () => {
  it('서명한 값은 그대로 읽힌다', () => {
    const t = signPayload({ nonce: 'a', mode: 'login' }, secret, 60_000, 1000)
    expect(verifyPayload<{ nonce: string }>(t, secret, 2000)?.nonce).toBe('a')
  })
  it('내용을 바꾸면 거절', () => {
    const t = signPayload({ userId: 'u1' }, secret, 60_000, 1000)
    const [, mac] = t.split('.')
    const forged = `${Buffer.from(JSON.stringify({ userId: 'u2', exp: 99999 })).toString('base64url')}.${mac}`
    expect(verifyPayload(forged, secret, 2000)).toBeNull()
  })
  it('다른 키·만료·빈 값은 거절', () => {
    const t = signPayload({ a: 1 }, secret, 1000, 1000)
    expect(verifyPayload(t, 'other', 1500)).toBeNull()
    expect(verifyPayload(t, secret, 3000)).toBeNull()
    expect(verifyPayload('', secret)).toBeNull()
    expect(verifyPayload('abc', secret)).toBeNull()
  })
})

describe('normalizeKakaoPhone', () => {
  it('+82 형식을 국내 번호로', () => {
    expect(normalizeKakaoPhone('+82 10-1234-5678')).toBe('01012345678')
    expect(normalizeKakaoPhone('010-1234-5678')).toBe('01012345678')
  })
  it('이상한 값은 null', () => {
    expect(normalizeKakaoPhone('+1 415-555-0100')).toBeNull()
    expect(normalizeKakaoPhone(null)).toBeNull()
  })
})

describe('parseKakaoMe', () => {
  it('인증된 이메일만 verified', () => {
    expect(parseKakaoMe({ id: 1, kakao_account: { email: 'A@B.com', is_email_valid: true, is_email_verified: true } }))
      .toMatchObject({ kakaoId: '1', email: 'a@b.com', emailVerified: true, phone: null })
    expect(parseKakaoMe({ id: 2, kakao_account: { email: 'a@b.com', is_email_verified: false } })?.emailVerified).toBe(false)
  })
  it('id 없으면 null', () => expect(parseKakaoMe({})).toBeNull())
})

describe('maskName', () => {
  it('가운데를 가린다', () => {
    expect(maskName('홍길동')).toBe('홍*동')
    expect(maskName('남궁민수')).toBe('남**수')
    expect(maskName('이훈')).toBe('이*')
  })
})

describe('cleanPopupParam', () => {
  it('주방·숫자 id만 통과', () => {
    expect(cleanPopupParam('kitchen')).toBe('kitchen')
    expect(cleanPopupParam('12')).toBe('12')
    expect(cleanPopupParam('12&x=1')).toBeUndefined()
    expect(cleanPopupParam('')).toBeUndefined()
    expect(cleanPopupParam(null)).toBeUndefined()
  })
})

describe('카카오에서 돌아온 미연결 사용자', () => {
  it('가입하러 왔으면 바로 가입 폼, 로그인에서 왔으면 고르기', () => {
    expect(kakaoUnlinkedView('signup', false)).toBe('signup')
    expect(kakaoUnlinkedView('login', false)).toBe('choice')
  })
  it('기존 계정 후보가 있으면 가입하러 왔어도 연결부터', () => {
    expect(kakaoUnlinkedView('signup', true)).toBe('link')
    expect(kakaoUnlinkedView('login', true)).toBe('link')
  })
  it('모르는 mode는 login', () => {
    expect(parseKakaoMode('signup')).toBe('signup')
    expect(parseKakaoMode('link')).toBe('link')
    expect(parseKakaoMode('x')).toBe('login')
    expect(parseKakaoMode(null)).toBe('login')
  })
})
