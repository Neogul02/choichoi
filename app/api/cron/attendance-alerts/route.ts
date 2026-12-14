import { NextResponse, type NextRequest } from 'next/server'
import { addDays, kstToday } from '@/lib/date'
import { ATTENDANCE_LAUNCH_DATE, ATTENDANCE_LOG_DAYS } from '@/lib/attendance'
import { queryMissingClockIns, queryStaleOpenRecords } from '@/lib/attendance-queries'
import { notifyDiscord } from '@/lib/discord'
import { formatTimeRange } from '@/lib/workhours'
import { queryOverdueUnsignedContracts } from '@/lib/contract-queries'

// 매일 아침 09:00 KST(vercel.json crons) — 어제까지 출퇴근이 비어 급여가 계획값으로 잡힌 근무를 디스코드로 한 번 알린다.
// 출근부 화면을 열어야만 보이던 것을 놓치지 않게 하려는 것. 문제가 없으면 아무것도 보내지 않는다.
// 같은 아침에 오래 서명 안 한 근로계약서도 따로 한 번 알린다(서명이 끝날 때까지 매일).
export async function GET(request: NextRequest) {
  // Vercel Cron은 CRON_SECRET이 설정돼 있으면 Authorization: Bearer <값>을 붙여 호출한다. 설정이 없으면 열지 않는다
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const yesterday = addDays(kstToday(), -1)
  const since = [addDays(yesterday, -(ATTENDANCE_LOG_DAYS - 1)), ATTENDANCE_LAUNCH_DATE].sort().at(-1)!
  // 미출근은 어제 하루만 — 그 전 날짜는 이미 지난 알림에 나갔다. 퇴근 누락은 정리될 때까지 매일 다시 알린다
  const [missing, stale] = yesterday < since
    ? [[], []]
    : await Promise.all([queryMissingClockIns(yesterday, yesterday), queryStaleOpenRecords(since, Date.now())])

  const contractsSent = await notifyOverdueContracts()
  if (missing.length === 0 && stale.length === 0) return NextResponse.json({ sent: contractsSent, contracts: contractsSent })

  const fields: { name: string; value: string }[] = []
  if (stale.length > 0) {
    fields.push({
      name: `퇴근 누락 ${stale.length}건 — 근무표 계획값으로 계산 중`,
      value: stale.map(r => `${r.workDate.slice(5)} ${r.name} (출근 ${r.clockIn})`).join('\n').slice(0, 1024),
    })
  }
  if (missing.length > 0) {
    fields.push({
      name: `어제 출근 기록 없음 ${missing.length}건 — 결근이면 지워주세요`,
      value: missing.map(m => `${m.name}${m.plannedStart && m.plannedEnd ? ` (계획 ${formatTimeRange(m.plannedStart, m.plannedEnd)})` : ''}`)
        .join('\n').slice(0, 1024),
    })
  }
  await notifyDiscord('error', '🕘 출퇴근 확인 필요', '출근부 → 관리자 기록에서 결근 처리·시간 정정·기록 취소를 해주세요.', fields, '/attendance')
  return NextResponse.json({ sent: true, missing: missing.length, stale: stale.length, contracts: contractsSent })
}

/** 발급 후 며칠째 서명이 없는 계약서 — 출퇴근 알림과 섞이지 않게 따로 보낸다. 실패해도 출퇴근 알림은 나가야 한다 */
async function notifyOverdueContracts(): Promise<boolean> {
  try {
    const overdue = await queryOverdueUnsignedContracts(kstToday())
    if (overdue.length === 0) return false
    await notifyDiscord('edit', `✍️ 계약서 서명 대기 ${overdue.length}건`, '근무자에게 MY → 계약서에서 서명해 달라고 알려 주세요.', [{
      name: '오래 기다린 순',
      value: overdue.map(c => `${c.name} · ${c.waitingDays}일째 (발급 ${c.issuedDate.slice(5)})`).join('\n').slice(0, 1024),
    }], '/hr')
    return true
  } catch (err) {
    console.error('[cron] 계약서 서명 대기 알림 실패', err)
    return false
  }
}
