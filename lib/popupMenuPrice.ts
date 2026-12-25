/** 팝업별 가격 맵의 키 */
export const popupPriceKey = (popupId: number, menuItemId: number) => `${popupId}|${menuItemId}`

/**
 * 그 팝업에서 파는 가격 — 따로 정한 가격이 없으면 기본 가격.
 * 할인 메뉴는 가격이 음수다. 나중에 할인 여부를 바꾸면 전에 정한 팝업 가격은 부호가 어긋나므로 쓰지 않는다.
 */
export function popupMenuPrice(
  prices: ReadonlyMap<string, number>,
  popupId: number,
  item: { id: number; price: number | string },
): number {
  const base = Number(item.price)
  const own = prices.get(popupPriceKey(popupId, item.id))
  return own != null && Math.sign(own) === Math.sign(base) ? own : base
}
