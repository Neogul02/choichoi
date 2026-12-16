import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
// Pretendard 폰트 등록을 팝업 보고서와 공유한다
import '@/components/popup-report/theme'
import type { StaffDayDetail } from '@/app/actions/payroll'
import type { PayslipNumbers } from '@/lib/payslip'
import { formatTimeRange } from '@/lib/workhours'
import { formatAppliedRates } from '@/lib/wagePolicy'
import { DAY_NAMES } from '@/lib/staffing'

/**
 * 근무자용 월 급여명세서 — 내 근무 화면과 같은 숫자(lib/payslip.ts).
 * 주민번호·계좌 같은 개인정보는 넣지 않는다.
 */
export interface PayslipProps {
  name: string
  year: number
  /** 0-indexed */
  month: number
  details: StaffDayDetail[]
  numbers: PayslipNumbers
  issuedAt: string
}

const TINT = '#0b6b4a'
const s = StyleSheet.create({
  page: { fontFamily: 'Pretendard', fontSize: 9, color: '#1c1c1e', padding: 36 },
  brand: { fontSize: 9, color: TINT, fontWeight: 700 },
  title: { fontSize: 20, fontWeight: 800, marginTop: 4 },
  meta: { fontSize: 10, color: '#6b6b70', marginTop: 4 },
  stamp: { marginTop: 8, alignSelf: 'flex-start', fontSize: 9, fontWeight: 700, paddingVertical: 3, paddingHorizontal: 8, borderRadius: 10 },
  totalBox: { marginTop: 18, padding: 14, borderRadius: 8, backgroundColor: '#e8f3ee' },
  totalLabel: { fontSize: 10, color: '#3c3c43' },
  totalValue: { fontSize: 24, fontWeight: 800, color: TINT, marginTop: 2 },
  section: { marginTop: 18, fontSize: 11, fontWeight: 700, marginBottom: 6 },
  row: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 0.5, borderBottomColor: '#e3e3e8' },
  head: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: '#1c1c1e', fontWeight: 700 },
  cDate: { width: '18%' }, cShift: { width: '20%' }, cTime: { width: '30%' }, cBreak: { width: '16%' }, cHours: { width: '16%', textAlign: 'right' },
  kLabel: { flex: 1 }, kValue: { width: 120, textAlign: 'right' },
  sub: { fontSize: 8, color: '#8e8e93' },
  foot: { position: 'absolute', bottom: 24, left: 36, right: 36, fontSize: 8, color: '#8e8e93' },
})

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${won(Math.abs(n))}`
const hm = (min: number) => `${Math.round((min / 60) * 10) / 10}h`

export function PayslipDocument({ name, year, month, details, numbers, issuedAt }: PayslipProps) {
  const n = numbers
  return (
    <Document title={`${year}년 ${month + 1}월 급여명세서`}>
      <Page size="A4" style={s.page}>
        <Text style={s.brand}>히요리산도</Text>
        <Text style={s.title}>{year}년 {month + 1}월 급여명세서</Text>
        <Text style={s.meta}>{name} · 근무 {details.length}일 · 유급 {n.totalHours}시간</Text>
        <Text style={[s.stamp, n.paid ? { backgroundColor: '#e8f3ee', color: TINT } : { backgroundColor: '#fff4e5', color: '#9a5b00' }]}>
          {n.paid ? '지급 완료' : '예상 금액 (정산 전)'}
        </Text>

        <View style={s.totalBox}>
          <Text style={s.totalLabel}>{n.paid ? '지급액' : '예상 지급액'}</Text>
          <Text style={s.totalValue}>{n.finalPay != null ? won(n.finalPay) : '시급 미등록'}</Text>
        </View>

        <Text style={s.section}>지급·공제 내역</Text>
        <View style={s.row}>
          <View style={s.kLabel}>
            <Text>기본급</Text>
            <Text style={s.sub}>{n.rateFormula} · 시급 {formatAppliedRates(n.segments, n.hourlyRate)}</Text>
          </View>
          <Text style={s.kValue}>{n.basePay != null ? won(n.basePay) : '-'}</Text>
        </View>
        {n.lines.map((l, i) => (
          <View key={i} style={s.row}>
            <View style={s.kLabel}>
              <Text>{l.label}</Text>
              {l.estimated && <Text style={s.sub}>정산 전 예상</Text>}
            </View>
            <Text style={s.kValue}>{signed(l.amount)}</Text>
          </View>
        ))}
        <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: '#1c1c1e' }]}>
          <Text style={[s.kLabel, { fontWeight: 700 }]}>{n.paid ? '지급액' : '예상 지급액'}</Text>
          <Text style={[s.kValue, { fontWeight: 700 }]}>{n.finalPay != null ? won(n.finalPay) : '-'}</Text>
        </View>

        <Text style={s.section}>근무 내역</Text>
        <View style={s.head}>
          <Text style={s.cDate}>날짜</Text>
          <Text style={s.cShift}>파트</Text>
          <Text style={s.cTime}>시간</Text>
          <Text style={s.cBreak}>휴게</Text>
          <Text style={s.cHours}>유급</Text>
        </View>
        {details.map((d, i) => {
          const dow = new Date(d.date + 'T00:00:00').getDay()
          return (
            <View key={i} style={s.row} wrap={false}>
              <Text style={s.cDate}>{Number(d.date.slice(5, 7))}/{Number(d.date.slice(8))} ({DAY_NAMES[dow]})</Text>
              <Text style={s.cShift}>{d.shiftName || '-'}</Text>
              <Text style={s.cTime}>{formatTimeRange(d.startTime, d.endTime)}</Text>
              <Text style={s.cBreak}>{d.breakMinutes > 0 ? `${d.breakMinutes}분` : '없음'}</Text>
              <Text style={s.cHours}>{d.hours}h</Text>
            </View>
          )
        })}
        <View style={s.row}>
          <Text style={[s.cDate, { fontWeight: 700 }]}>합계</Text>
          <Text style={s.cShift} />
          <Text style={s.cTime}>실근무 {hm(n.rawMinutes)}</Text>
          <Text style={s.cBreak}>{hm(n.breakMinutes)}</Text>
          <Text style={[s.cHours, { fontWeight: 700 }]}>{n.totalHours}h</Text>
        </View>

        <Text style={s.foot} fixed>
          {issuedAt} 발급 · 출퇴근 기록과 관리자 정산 기준. {n.paid ? '' : '확정 금액은 관리자 정산 후 정해집니다.'}
        </Text>
      </Page>
    </Document>
  )
}
