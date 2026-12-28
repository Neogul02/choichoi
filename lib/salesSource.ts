/**
 * 매출 금액의 출처 이름 — POS 금액은 대략 보는 값이고, 정확한 값은 백화점 전산에서 가져와 입력한 값이다.
 * 여러 날을 더한 금액이면 전산 값이 며칠인지까지 적는다.
 */
export function salesSourceLabel(correctedDays: number, totalDays: number): string {
  if (correctedDays <= 0 || totalDays <= 0) return 'POS 대략'
  if (correctedDays >= totalDays) return '전산 입력'
  return `전산 입력 ${correctedDays}일, 나머지 POS 대략`
}
