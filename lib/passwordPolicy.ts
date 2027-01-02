import { normalizePhone } from '@/lib/phone'

export const MIN_PASSWORD_LENGTH = 8

/** app_metadata 표시 — 관리자가 준 임시 비밀번호라 로그인하면 새로 만들어야 한다 */
export const TEMP_PASSWORD_FLAG = 'temp_password'

/** 비밀번호가 아직 초기값(가입 전화번호) 그대로인지 — 이메일과 전화번호만 알면 누구나 들어올 수 있는 상태 */
export function isPhonePassword(password: string, phone: string | null | undefined): boolean {
  if (!phone || !password) return false
  if (!/^[\d\s-]+$/.test(password)) return false
  return normalizePhone(password) === normalizePhone(phone)
}

/** 새 비밀번호 검사 — 문제가 있으면 안내 문구, 괜찮으면 null */
export function newPasswordProblem(next: string, confirm: string, phone: string | null | undefined): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) return `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 해요.`
  if (isPhonePassword(next, phone)) return '전화번호와 다른 비밀번호를 만들어 주세요.'
  if (/^\d+$/.test(next)) return '숫자만 말고 영문을 섞어 주세요.'
  if (next !== confirm) return '새 비밀번호가 서로 달라요.'
  return null
}
