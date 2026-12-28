// 이름 뒤 조사 고르기 — "(으)로", "이(가)"를 화면에 그대로 내보내지 않게 한다.
// 팝업 이름은 '평택 AK', '대구 신세계 #3'처럼 영문·숫자로 끝나는 일이 많아 읽는 소리로 받침을 판정한다.

// 0영 1일 2이 3삼 4사 5오 6육 7칠 8팔 9구 — ㄹ받침(1·7·8)은 '로'를 쓴다
const DIGIT_FINAL: Record<string, 'none' | 'rieul' | 'other'> = {
  0: 'other', 1: 'rieul', 2: 'none', 3: 'other', 4: 'none', 5: 'none', 6: 'other', 7: 'rieul', 8: 'rieul', 9: 'none',
}
// 알파벳을 한 글자씩 읽을 때 — 엘·알만 ㄹ받침, 엠·엔만 다른 받침이 있다
const LETTER_FINAL: Record<string, 'rieul' | 'other'> = { L: 'rieul', R: 'rieul', M: 'other', N: 'other' }

function finalOf(word: string): 'none' | 'rieul' | 'other' {
  const last = word.replace(/[^0-9A-Za-z가-힣]+$/, '').slice(-1)
  if (!last) return 'none'
  if (last in DIGIT_FINAL) return DIGIT_FINAL[last]
  const code = last.charCodeAt(0)
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28
    return jong === 0 ? 'none' : jong === 8 ? 'rieul' : 'other'
  }
  return LETTER_FINAL[last.toUpperCase()] ?? 'none'
}

/** 대구 신세계 #3으로 / 평택 AK로 / 서울로 */
export const withRo = (word: string) => `${word}${finalOf(word) === 'other' ? '으로' : '로'}`
/** 보건증이 / 계좌가 */
export const withIga = (word: string) => `${word}${finalOf(word) === 'none' ? '가' : '이'}`
/** 보건증을 / 계좌를 */
export const withEul = (word: string) => `${word}${finalOf(word) === 'none' ? '를' : '을'}`
