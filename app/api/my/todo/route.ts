import { NextResponse } from 'next/server'
import { getMyTodoCount } from '@/app/actions/workers'

// NavBar의 MY 빨간 점 — 서버 액션은 한 번에 하나씩만 나가 다른 조회 앞에 줄을 서므로 GET으로 묻는다.
// 인증은 getMyTodoCount 안의 requireAuth가 맡는다.
export async function GET() {
  return NextResponse.json(await getMyTodoCount(), { headers: { 'Cache-Control': 'no-store' } })
}
