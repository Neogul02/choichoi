/**
 * 카카오 연동 요청 — 전화번호 + 생년월일로 기존 계정을 찾을 때 쓰는 순수 함수.
 * 생년월일은 주민번호 마스킹값(`990101-1******`)의 앞 6자리와 비교한다(복호화 없이).
 */

/** 입력한 생년월일 → YYMMDD. 'YYMMDD', 'YYYYMMDD', 'YYYY-MM-DD', 'YYYY.MM.DD' 등을 받는다. 안 되면 null */
export function normalizeBirth(input: string): string | null {
  const digits = input.replace(/\D/g, '')
  const yymmdd = digits.length === 8 ? digits.slice(2) : digits.length === 6 ? digits : null
  if (!yymmdd) return null
  const month = Number(yymmdd.slice(2, 4))
  const day = Number(yymmdd.slice(4, 6))
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return yymmdd
}

/** 마스킹된 주민번호의 앞 6자리가 생년월일과 같은지 */
export function birthMatchesMaskedResident(masked: string | null | undefined, yymmdd: string): boolean {
  if (!masked) return false
  const front = masked.replace(/\D/g, '').slice(0, 6)
  return front.length === 6 && front === yymmdd
}
