import { parseDate, utcToKstDateStr } from './date'

/** 서명 대기가 이 일수 이상이면 '오래 기다림'으로 본다 — 인사 뱃지 색과 아침 알림 기준 */
export const CONTRACT_SIGN_OVERDUE_DAYS = 2

/** 발급(UTC 시각)부터 오늘(KST 날짜)까지 지난 날 수 — 같은 날 발급이면 0 */
export function daysWaitingForSign(issuedAtIso: string, todayKst: string): number {
  const issued = utcToKstDateStr(issuedAtIso)
  const diff = Math.round((parseDate(todayKst).getTime() - parseDate(issued).getTime()) / 86_400_000)
  return Math.max(0, diff)
}

export interface UnsignedContractLike { worker_signed_at: string | null; issued_at: string }

/** 서명 안 한 계약서 중 기준 일수 이상 기다린 것만, 오래된 순으로 */
export function overdueUnsigned<T extends UnsignedContractLike>(
  contracts: T[], todayKst: string, minDays = CONTRACT_SIGN_OVERDUE_DAYS,
): (T & { waitingDays: number })[] {
  return contracts
    .filter(c => !c.worker_signed_at)
    .map(c => ({ ...c, waitingDays: daysWaitingForSign(c.issued_at, todayKst) }))
    .filter(c => c.waitingDays >= minDays)
    .sort((a, b) => b.waitingDays - a.waitingDays)
}
