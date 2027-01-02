// 세무사에게 보내는 월별 4대보험 자료 엑셀 — 급여정산의 '4대보험 자료' 미리보기 창이 쓴다.
// 주방·캐셔 시트: 근로내용 확인신고서(일용근로자용)처럼 1~31일 근무에 ㅇ 표시. 마지막 시트: 국민연금·건강보험 가입 대상자 명단.
// exceljs는 무거워서 내려받을 때만 불러온다.
import type { Workbook } from 'exceljs'
import type { InsuranceReportRow } from '@/app/actions/payroll'
import { BUSINESS_INFO, formatResidentId, groupByRole, REPORT_ROLE_LABEL } from '@/lib/insuranceReport'
import { DAY_NAMES } from '@/lib/staffing'
import { pensionReportDeadline } from '@/lib/nationalPension'
import { formatPhoneNumber } from '@/lib/utils'

/** 신고서에 써 온 이직사유 코드 — 일용근로라 매달 '1' */
const LEAVE_REASON_CODE = '1'

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5EFE1' } } as const
const WEEKEND_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCEBEB' } } as const
const OFF_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEDED' } } as const
const THIN = { style: 'thin', color: { argb: 'FFBFBFBF' } } as const
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN }
const WON = '#,##0"원"'
const FIRST_DAY_COL = 6

/** 근로내용 시트 하나(주방 또는 캐셔) — 1~31일 ㅇ 표시 */
function addWorkSheet(wb: Workbook, sheetName: string, title: string, rows: InsuranceReportRow[], year: number, month: number) {
  const lastDay = new Date(year, month + 1, 0).getDate()
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] })
  ws.addRow([title]).font = { bold: true, size: 14 }
  ws.addRow([`명칭 ${BUSINESS_INFO.name} · 사업장관리번호 ${BUSINESS_INFO.managementNo} · 사업자등록번호 ${BUSINESS_INFO.registrationNo} · ${BUSINESS_INFO.address}`])
  ws.addRow([])

  const dayCols = Array.from({ length: 31 }, (_, i) => i + 1)
  const headerRow = ws.addRow([
    '번호', '성명', '주민등록번호', '전화번호', '직종부호',
    ...dayCols.map(String),
    '근로일수', '일평균 근로시간', '총 근로시간', '보수지급기초일수', '보수총액', '이직사유코드', '입사일', '국민연금·건강보험',
  ])
  headerRow.eachCell((cell, col) => {
    cell.font = { bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = BORDER
    cell.fill = HEADER_FILL
    const day = col - FIRST_DAY_COL + 1
    if (day >= 1 && day <= 31) {
      if (day > lastDay) cell.fill = OFF_FILL
      else {
        const dow = new Date(year, month, day).getDay()
        if (dow === 0 || dow === 6) cell.fill = WEEKEND_FILL
        cell.note = DAY_NAMES[dow]
      }
    }
  })

  rows.forEach((r, i) => {
    const worked = new Set(r.workDays)
    const row = ws.addRow([
      i + 1, r.name, r.residentId ? formatResidentId(r.residentId) : '(미등록)', (r.phone ? formatPhoneNumber(r.phone) : ''), r.jobCode,
      ...dayCols.map(d => (d <= lastDay && worked.has(d) ? 'ㅇ' : '')),
      r.days, r.avgDailyHours, r.hours, r.days, r.pay, LEAVE_REASON_CODE, r.startDate ?? '',
      r.pension.status === 'eligible' ? `대상 (${r.pension.reasons.join(', ')})` : r.pension.status === 'first-month' ? '첫 달 — 다음 달부터' : '',
    ])
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.border = BORDER
      cell.alignment = { horizontal: col === 2 || col > FIRST_DAY_COL + 30 + 7 ? 'left' : 'center', vertical: 'middle' }
      if (col - FIRST_DAY_COL + 1 > lastDay && col >= FIRST_DAY_COL && col < FIRST_DAY_COL + 31) cell.fill = OFF_FILL
    })
    row.getCell(FIRST_DAY_COL + 31 + 4).numFmt = WON
    if (!r.residentId) row.getCell(3).font = { color: { argb: 'FFC0392B' } }
  })

  ws.getColumn(1).width = 5
  ws.getColumn(2).width = 9
  ws.getColumn(3).width = 16
  ws.getColumn(4).width = 14
  ws.getColumn(5).width = 7
  for (let c = FIRST_DAY_COL; c < FIRST_DAY_COL + 31; c++) ws.getColumn(c).width = 3.6
  ;[8, 9, 9, 9, 12, 8, 11, 26].forEach((w, i) => { ws.getColumn(FIRST_DAY_COL + 31 + i).width = w })
  ws.getRow(4).height = 30
}

export async function downloadInsuranceExcel(rows: InsuranceReportRow[], year: number, month: number): Promise<void> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const label = `${year}년 ${month + 1}월`

  // ── 주방·캐셔 시트 ─────────────────────────────────────────────────────────
  for (const group of groupByRole(rows)) {
    const role = REPORT_ROLE_LABEL[group.role]
    addWorkSheet(wb, `근로내용(${role})`, `근로내용 확인신고 자료 (일용근로자 · ${role}) — ${label}분`, group.rows, year, month)
  }

  // ── 국민연금·건강보험 가입 대상 ───────────────────────────────────────────
  const ws2 = wb.addWorksheet('4대보험 가입대상')
  const [dy, dm, dd] = pensionReportDeadline(year, month).split('-').map(Number)
  ws2.addRow([`국민연금·건강보험 가입 대상 — ${label} (자격취득신고 기한 ${dy}년 ${dm}월 ${dd}일)`]).font = { bold: true, size: 14 }
  ws2.addRow(['판정: 한 달에 근무 8일 이상·유급 60시간 이상·세전 220만 원 이상 중 하나, 단 전 달부터 이어서 근무한 경우'])
  ws2.addRow([])
  const h2 = ws2.addRow(['번호', '구분', '성명', '주민등록번호', '입사일', '월 보수(세전)', '월 근로시간', '근로일수', '전화번호', '판정 근거'])
  h2.eachCell(cell => { cell.font = { bold: true }; cell.fill = HEADER_FILL; cell.border = BORDER; cell.alignment = { horizontal: 'center' } })
  const eligible = groupByRole(rows).flatMap(g => g.rows).filter(r => r.pension.status === 'eligible')
  if (eligible.length === 0) ws2.addRow(['', '', '이번 달 가입 대상자가 없습니다'])
  eligible.forEach((r, i) => {
    const row = ws2.addRow([
      i + 1, REPORT_ROLE_LABEL[r.staffRole], r.name, r.residentId ? formatResidentId(r.residentId) : '(미등록)', r.startDate ?? '',
      r.pay, r.hours, r.days, (r.phone ? formatPhoneNumber(r.phone) : ''), r.pension.reasons.join(', '),
    ])
    row.eachCell(cell => { cell.border = BORDER })
    row.getCell(6).numFmt = WON
  })
  ;[5, 7, 9, 16, 12, 14, 11, 9, 14, 30].forEach((w, i) => { ws2.getColumn(i + 1).width = w })

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `초이초이_4대보험자료_${year}년${month + 1}월.xlsx`
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * 사업소득 간이지급명세서 자료 — 원천징수 신고(매달, 지급한 달의 다음 달 말일까지)용 한 시트.
 * 항목은 홈택스 간이지급명세서(거주자의 사업소득) 입력 칸 순서. 주민번호는 계정에 등록된 값으로 매칭한다.
 */
export async function downloadBusinessIncomeExcel(rows: InsuranceReportRow[], year: number, month: number): Promise<void> {
  const { businessIncomeLine, businessPaidYearMonth, expectedPayDate, BUSINESS_INCOME_CODE } = await import('@/lib/insuranceReport')
  const { withholdingIncomePercent } = await import('@/lib/payroll-deductions')
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('사업소득 간이지급명세서')
  const paid = businessPaidYearMonth(year, month)
  // 세율은 지급일 기준 — 2026년 12월 근무분은 2027년 1월 지급이라 2%다
  const incomePercent = withholdingIncomePercent(expectedPayDate(year, month))
  ws.addRow([`사업소득 간이지급명세서 자료 — ${year}년 ${month + 1}월 근무분 (지급 ${paid.year}년 ${paid.month}월)`]).font = { bold: true, size: 14 }
  ws.addRow([`원천징수의무자 ${BUSINESS_INFO.name} · 사업자등록번호 ${BUSINESS_INFO.registrationNo} · 업종코드 ${BUSINESS_INCOME_CODE}(기타자영업) · 세율 ${incomePercent}%`])
  ws.addRow([])
  const h = ws.addRow(['번호', '귀속연도', '귀속월', '지급연도', '지급월', '업종코드', '소득자 성명', '주민등록번호', '내외국인', '지급액', '세율(%)', '소득세', '지방소득세', '실지급액'])
  h.eachCell(cell => { cell.font = { bold: true }; cell.fill = HEADER_FILL; cell.border = BORDER; cell.alignment = { horizontal: 'center' } })
  const lines = groupByRole(rows).flatMap(g => g.rows).filter(r => r.pay > 0).map(r => businessIncomeLine(r, incomePercent))
  lines.forEach((l, i) => {
    const row = ws.addRow([i + 1, year, month + 1, paid.year, paid.month, BUSINESS_INCOME_CODE, l.name, l.residentId || '(미등록)', '1', l.pay, incomePercent, l.incomeTax, l.localTax, l.netPay])
    row.eachCell(cell => { cell.border = BORDER })
    ;[10, 12, 13, 14].forEach(c => { row.getCell(c).numFmt = WON })
    row.getCell(8).numFmt = '@'
  })
  const sum = (k: 'pay' | 'incomeTax' | 'localTax' | 'netPay') => lines.reduce((s, l) => s + l[k], 0)
  const t = ws.addRow(['합계', '', '', '', '', '', `${lines.length}명`, '', '', sum('pay'), '', sum('incomeTax'), sum('localTax'), sum('netPay')])
  t.eachCell(cell => { cell.font = { bold: true }; cell.border = BORDER })
  ;[10, 12, 13, 14].forEach(c => { t.getCell(c).numFmt = WON })
  ws.addRow([])
  ws.addRow([`※ 지급액 = 그 달 세전 보수(기본급 + 수당). 소득세 ${incomePercent}%·지방소득세(소득세의 10%) 각 10원 미만 절사. 내외국인 1 = 내국인.`])
  ws.addRow(['※ 지급연월은 매월 25일 지급 기준(다음 달). 실제 지급일이 다르면 고쳐서 신고하세요. 제출 기한: 지급한 달의 다음 달 말일.'])
  ;[5, 8, 6, 8, 6, 9, 10, 16, 8, 13, 7, 11, 11, 13].forEach((w, i) => { ws.getColumn(i + 1).width = w })

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `초이초이_사업소득간이지급명세서_${year}년${month + 1}월분.xlsx`
  a.click()
  URL.revokeObjectURL(url)
}
