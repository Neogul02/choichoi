import { NextResponse, type NextRequest } from 'next/server'
import { saveOrder } from '@/app/actions/orders'
import type { PosOrder } from '@/lib/orderQueue'

// 결제 저장 전용 POST — 서버 액션은 앞 요청이 끝나야 다음이 나가서, 와이파이가 멈추면 뒤 결제까지 같이 멈춘다.
// 또 배포가 바뀌면 열어 둔 POS의 액션 id가 사라져 보관해 둔 주문을 다시 보낼 수 없다. 여기는 주소가 고정이고 중단도 된다.
// 인증·검증·중복 방지는 saveOrder가 그대로 맡는다.
export async function POST(request: NextRequest) {
  // 서버 액션이 해 주던 출처 확인 — 다른 사이트가 로그인된 브라우저로 주문을 넣지 못하게
  const origin = request.headers.get('origin')
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  if (!origin || !host || URL.parse(origin)?.host !== host) {
    return NextResponse.json({ success: false, error: '허용되지 않은 요청입니다' }, { status: 403 })
  }
  const body = (await request.json().catch(() => null)) as Partial<PosOrder> | null
  if (!body?.items || typeof body.totalPrice !== 'number' || !body.requestId) {
    return NextResponse.json({ success: false, error: '주문 내용이 올바르지 않습니다' }, { status: 400 })
  }
  const res = await saveOrder(body.items, body.totalPrice, body.cashierName, body.popupId, body.requestId, body.paidAt)
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
