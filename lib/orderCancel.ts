/** 캐셔가 직전 결제를 되돌릴 수 있는 시간 — 그 뒤는 관리자가 통계 화면에서 지운다 */
export const ORDER_CANCEL_WINDOW_MS = 5 * 60 * 1000

/** 결제 후 취소 가능 시간이 남았는지 — 시계가 조금 어긋나 미래 시각이 와도 허용한다 */
export function withinCancelWindow(createdAtIso: string, nowMs: number, windowMs = ORDER_CANCEL_WINDOW_MS): boolean {
  const created = Date.parse(createdAtIso)
  if (Number.isNaN(created)) return false
  return nowMs - created <= windowMs
}
