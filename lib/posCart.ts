// POS 장바구니 임시 보관 — 새로고침하거나 다른 탭에 다녀와도 담던 주문이 남게 한다.
// sessionStorage라 브라우저 탭마다 따로이고 탭을 닫으면 사라진다. 오래된 주문이 다음 손님에게 섞이지 않게 시간 제한을 둔다.
export const POS_CART_KEY = 'choichoi_pos_cart'
export const POS_CART_TTL_MS = 10 * 60 * 1000

export type CartCounts = Record<number, number>

export const isCartEmpty = (counts: CartCounts) => !Object.values(counts).some((n) => n > 0)

export function serializeCart(popupId: string, counts: CartCounts, nowMs: number): string {
  return JSON.stringify({ popupId, counts, at: nowMs })
}

/** 저장된 장바구니 — 다른 근무지 것이거나 오래됐거나 깨졌으면 null */
export function parseCart(raw: string | null, popupId: string, nowMs: number): CartCounts | null {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as { popupId?: unknown; counts?: unknown; at?: unknown }
    if (saved.popupId !== popupId || typeof saved.at !== 'number' || nowMs - saved.at > POS_CART_TTL_MS) return null
    const counts: CartCounts = {}
    for (const [id, n] of Object.entries((saved.counts ?? {}) as Record<string, unknown>)) {
      if (Number.isInteger(Number(id)) && Number.isInteger(n) && (n as number) > 0) counts[Number(id)] = n as number
    }
    return isCartEmpty(counts) ? null : counts
  } catch {
    return null
  }
}

/** 지금 장바구니가 그 주문과 똑같은지 — 실패했던 주문이 화면에 그대로 있는지 판정한다 */
export function isSameCart(counts: CartCounts, items: { id: number; count: number }[]): boolean {
  const inCart = Object.entries(counts).filter(([, n]) => n > 0)
  return inCart.length === items.length && items.every((i) => counts[i.id] === i.count)
}

/** 비운 주문 되돌리기 — 그 사이 새로 담은 것이 있으면 합친다 */
export function mergeCarts(a: CartCounts, b: CartCounts): CartCounts {
  const out = { ...a }
  for (const [id, n] of Object.entries(b)) out[Number(id)] = (out[Number(id)] ?? 0) + n
  return out
}
