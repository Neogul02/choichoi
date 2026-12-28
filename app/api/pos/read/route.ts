import { NextResponse, type NextRequest } from 'next/server'
import { fetchMenuItems } from '@/app/actions/menu'
import { fetchPopupEvents } from '@/app/actions/schedule'
import {
  fetchHourlySalesByPopup,
  fetchTodaysMenuSales,
  fetchTodaysOrdersWithItems,
  fetchTodaysSales,
  fetchTodaysSalesByPopup,
} from '@/app/actions/orders'

// POS 조회 전용 GET — 서버 액션은 클라이언트가 한 번에 하나씩만 보내서, 결제 뒤 새로고침 조회들이
// 다음 손님의 saveOrder 앞에 줄을 섰다. 조회를 여기로 빼면 병렬로 나가고 saveOrder는 기다리지 않는다.
// 인증은 각 함수 안의 requireAuth/wrap이 그대로 맡는다(실패 시 { success: false } 응답).
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams
  const popupId = sp.get('popupId')
  let res
  switch (sp.get('q')) {
    case 'sales': res = await fetchTodaysSales(popupId); break
    case 'salesByPopup': res = await fetchTodaysSalesByPopup(); break
    case 'menu': res = await fetchMenuItems(popupId); break
    case 'recentOrders': res = await fetchTodaysOrdersWithItems(Number(sp.get('limit') ?? 10), popupId); break
    case 'menuSales': res = await fetchTodaysMenuSales(popupId); break
    case 'hourly': res = await fetchHourlySalesByPopup(sp.get('start') ?? '', sp.get('end') ?? ''); break
    case 'popups': res = await fetchPopupEvents(); break
    default: return NextResponse.json({ success: false, error: '알 수 없는 조회' }, { status: 400 })
  }
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
