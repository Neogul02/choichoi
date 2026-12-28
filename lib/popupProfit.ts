/** 팝업 손익 — 매출에서 수수료와 캐셔 인건비를 뺀다. 재료비·주방 인건비는 팝업별로 나눌 값이 없어 넣지 않는다 */
export interface PopupProfit {
  revenue: number
  /** 수수료율을 안 정했으면 null — 이때 남는 돈은 수수료를 빼지 않은 값이다 */
  fee: number | null
  labor: number
  left: number
  /** 매출 대비 남는 비율(0~1) — 매출이 없으면 null */
  ratio: number | null
}

export function popupProfit(revenue: number, feePercent: number | null, labor: number): PopupProfit {
  const fee = feePercent == null ? null : Math.round((revenue * Math.min(100, Math.max(0, feePercent))) / 100)
  const left = revenue - (fee ?? 0) - labor
  return { revenue, fee, labor, left, ratio: revenue > 0 ? left / revenue : null }
}
