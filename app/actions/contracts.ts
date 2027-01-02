'use server'

import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin-client'
import { ExpectedError, wrap, requireAuth, requireAdmin } from './_base'
import { isSignatureImage } from '@/lib/signatureImage'
import { kstToday } from '@/lib/date'
import { createHash } from 'crypto'
import React from 'react'
import type { ApiResponse } from '@/types/api'

export type ContractInput = {
  workerId: number
  workerName: string
  popupId?: number
  startDate: string
  endDate?: string
  hourlyRate: number
  workSchedule?: string
  workplace?: string
  signatureBase64?: string
  contractData?: import('@/components/ContractDocument').ContractData
}

export type ContractRecord = {
  id: string
  worker_id: number
  popup_id: number | null
  start_date: string
  end_date: string | null
  hourly_rate: number
  work_schedule: string | null
  workplace: string | null
  pdf_url: string | null        // storage 경로 (예: "42/uuid.pdf")
  pdf_signed_url?: string       // 조회 시 생성되는 1시간 유효 URL
  pdf_hash: string | null
  /** 서명 화면이 PDF를 다시 그리는 원본. 관리자 목록 조회에는 담지 않는다(LIST_COLUMNS) */
  contract_data?: import('@/components/ContractDocument').ContractData | null
  worker_address: string | null
  worker_signed_at: string | null
  issued_at: string
  created_at: string
}

// 관리자 목록(HR 탭·직원별 계약서)용 열 — contract_data를 뺀다. contract_data에 사업주 서명 이미지(base64)가
// 계약서마다 통째로 들어 있어 건당 약 15KB라, select('*')면 목록을 열 때마다 전체(55건 ≈ 1MB)를 받았다.
// 목록 화면은 contract_data를 쓰지 않는다 — 쓰는 곳은 근무자 서명(WorkerSignModal·signContract)뿐이다.
const LIST_COLUMNS = 'id, worker_id, popup_id, start_date, end_date, hourly_rate, work_schedule, workplace, pdf_url, pdf_hash, worker_address, worker_signed_at, issued_at, created_at'

function getAdminClient() {
  return supabaseAdmin
}

async function attachSignedUrls(
  admin: ReturnType<typeof getAdminClient>,
  contracts: ContractRecord[],
): Promise<ContractRecord[]> {
  return Promise.all(
    contracts.map(async (c) => {
      if (!c.pdf_url) return c
      const { data } = await admin.storage
        .from('contracts')
        .createSignedUrl(c.pdf_url, 3600) // 1시간 유효
      return { ...c, pdf_signed_url: data?.signedUrl ?? undefined }
    }),
  )
}

export async function generateContract(
  input: ContractInput,
): Promise<ApiResponse<{ url: string; contractId: string }>> {
  return wrap(async () => {
    await requireAdmin()
    const admin = getAdminClient()

    const { data: staffRow } = await admin.from('staff_profiles').select('id').eq('id', input.workerId).maybeSingle()
    if (!staffRow) throw new Error('근무자 정보를 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 시도하세요.')

    const { data: contractRow, error: insertError } = await admin
      .from('contracts')
      .insert({
        worker_id: input.workerId,
        popup_id: input.popupId ?? null,
        start_date: input.startDate,
        end_date: input.endDate ?? null,
        hourly_rate: input.hourlyRate,
        work_schedule: input.workSchedule ?? null,
        workplace: input.workplace ?? null,
      })
      .select()
      .single()

    if (insertError) throw insertError

    const { renderToBuffer, Document } = await import('@react-pdf/renderer')
    const { ContractDocument } = await import('@/components/ContractDocument')

    const docProps = input.contractData ?? {
      employerName: '',
      employerAddress: '',
      employerRepresentative: '',
      employerPhone: '',
      workerName: input.workerName,
      startDate: input.startDate,
      endDate: input.endDate,
      workplace: input.workplace ?? '',
      jobDescription: '',
      workDays: [],
      weeklyHolidayDay: '',
      hourlyRate: input.hourlyRate,
      hasBonus: false,
      hasOtherAllowance: false,
      overtimeRate: 50,
      paymentDay: '25',
      paymentDirect: false,
      paymentTransfer: true,
      insuranceEmployment: true,
      insuranceIndustrial: true,
      insurancePension: false,
      insuranceHealth: false,
      employerSignatureBase64: input.signatureBase64,
      issueDate: kstToday(),
    }

    const element = React.createElement(ContractDocument, docProps) as React.ReactElement<React.ComponentProps<typeof Document>>

    const pdfBuffer = await renderToBuffer(element)
    const hash = createHash('sha256').update(Buffer.from(pdfBuffer)).digest('hex')

    // storage 경로를 pdf_url에 저장 (public URL 아님)
    const storagePath = `${input.workerId}/${contractRow.id}.pdf`

    const { error: uploadError } = await admin.storage
      .from('contracts')
      .upload(storagePath, pdfBuffer, { contentType: 'application/pdf', upsert: true })

    if (uploadError) throw uploadError

    await admin
      .from('contracts')
      .update({ pdf_url: storagePath, pdf_hash: hash, contract_data: docProps })
      .eq('id', contractRow.id)

    // 반환용 signed URL (1시간)
    const { data: signed } = await admin.storage
      .from('contracts')
      .createSignedUrl(storagePath, 3600)

    return { url: signed?.signedUrl ?? storagePath, contractId: contractRow.id as string }
  })
}

async function fetchContractsForUserProfileId(
  admin: ReturnType<typeof getAdminClient>,
  userProfileId: string,
): Promise<ContractRecord[]> {
  const { data: staffRows } = await admin.from('staff_profiles').select('id').eq('user_profile_id', userProfileId)
  const staffIds = (staffRows ?? []).map(s => s.id)
  if (!staffIds.length) return []

  const { data, error } = await admin
    .from('contracts')
    .select('*')
    .in('worker_id', staffIds)
    .order('issued_at', { ascending: false })
    .limit(50) // 근무자 본인 계약서 — 정상 범위에서는 수 건이지만, attachSignedUrls가 건당 storage 왕복이라 방어적으로 상한을 둔다

  if (error) throw error
  return attachSignedUrls(admin, (data ?? []) as ContractRecord[])
}

export async function getMyContracts(): Promise<ApiResponse<ContractRecord[]>> {
  return wrap(async () => {
    const user = await requireAuth()
    return fetchContractsForUserProfileId(getAdminClient(), user.id)
  })
}

/** 관리자가 MY 페이지에서 다른 근무자의 계약서 목록을 조회 — HR 탭 목록과 별개로 개인별 상세 조회용 */
export async function getContractsAsAdmin(userId: string): Promise<ApiResponse<ContractRecord[]>> {
  return wrap(async () => {
    await requireAdmin()
    return fetchContractsForUserProfileId(getAdminClient(), userId)
  })
}

export async function deleteContract(
  contractId: string,
): Promise<ApiResponse<void>> {
  return wrap(async () => {
    await requireAdmin()
    const admin = getAdminClient()

    // storage 경로 조회
    const { data: row } = await admin
      .from('contracts')
      .select('pdf_url, worker_id')
      .eq('id', contractId)
      .single()

    // storage 파일 삭제 (경로가 있는 경우)
    if (row?.pdf_url) {
      await admin.storage.from('contracts').remove([row.pdf_url])
    }

    // DB 행 삭제
    const { error } = await admin.from('contracts').delete().eq('id', contractId)
    if (error) throw error
  })
}

export type ContractedPair = { workerId: number; popupId: number | null }

// worker_id만으로는 "다른 팝업 계약을 이미 썼다"까지 완료로 잡힌다 — popup_id까지 짝으로 반환해
// 현재 배정 팝업 기준으로 완료 여부를 판단하게 한다 (예: 팝업 이동 시 재계약 필요 케이스)
export async function fetchContractedStaffIds(): Promise<ApiResponse<ContractedPair[]>> {
  return wrap(async () => {
    await requireAdmin()
    const admin = getAdminClient()
    const { data, error } = await admin.from('contracts').select('worker_id, popup_id')
    if (error) throw error
    const seen = new Set<string>()
    const pairs: ContractedPair[] = []
    for (const c of data ?? []) {
      const key = `${c.worker_id}:${c.popup_id}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push({ workerId: c.worker_id, popupId: c.popup_id })
    }
    return pairs
  })
}

export async function fetchAllContracts(): Promise<ApiResponse<ContractRecord[]>> {
  return wrap(async () => {
    await requireAdmin()
    const admin = getAdminClient()
    const { data, error } = await admin
      .from('contracts')
      .select(LIST_COLUMNS)
      .order('issued_at', { ascending: false })
    if (error) throw error
    // 계약서당 signed URL 1회 발급 — 수십 건 규모 전제. 수백 건 이상이면 on-demand 발급으로 전환할 것
    return attachSignedUrls(admin, (data ?? []) as ContractRecord[])
  })
}

export async function getWorkerContracts(
  workerId: number,
): Promise<ApiResponse<ContractRecord[]>> {
  return wrap(async () => {
    await requireAdmin()
    const admin = getAdminClient()
    const { data, error } = await admin
      .from('contracts')
      .select(LIST_COLUMNS)
      .eq('worker_id', workerId)
      .order('issued_at', { ascending: false })
    if (error) throw error
    return attachSignedUrls(admin, (data ?? []) as ContractRecord[])
  })
}

export async function signContract(
  contractId: string,
  workerAddress: string,
  workerSignatureBase64: string,
): Promise<ApiResponse<{ url: string }>> {
  return wrap(async () => {
    const user = await requireAuth()
    if (!isSignatureImage(workerSignatureBase64)) throw new ExpectedError('서명을 다시 그려 주세요.')
    if (typeof workerAddress !== 'string' || !workerAddress.trim() || workerAddress.length > 200) throw new ExpectedError('주소를 확인해 주세요.')

    const admin = getAdminClient()

    const { data: row, error: fetchError } = await admin
      .from('contracts')
      .select('*')
      .eq('id', contractId)
      .single()

    if (fetchError || !row) throw new Error('계약서를 찾을 수 없습니다')

    const { data: ownerRecord, error: ownerError } = await admin
      .from('staff_profiles')
      .select('id, name')
      .eq('id', row.worker_id)
      .eq('user_profile_id', user.id)
      .maybeSingle()
    if (ownerError) throw ownerError
    if (!ownerRecord) throw new Error('권한이 없습니다')

    if (row.worker_signed_at) throw new Error('이미 서명된 계약서입니다')

    let finalSignedUrl: string | null = null

    if (row.contract_data) {
      type CD = import('@/components/ContractDocument').ContractData
      const contractData: CD = {
        ...(row.contract_data as CD),
        workerAddress,
        workerSignatureBase64,
      }

      const { renderToBuffer, Document } = await import('@react-pdf/renderer')
      const { ContractDocument } = await import('@/components/ContractDocument')

      const element = React.createElement(ContractDocument, contractData) as React.ReactElement<React.ComponentProps<typeof Document>>
      const pdfBuffer = await renderToBuffer(element)
      const hash = createHash('sha256').update(Buffer.from(pdfBuffer)).digest('hex')

      const storagePath = `${row.worker_id}/${contractId}.pdf`
      await admin.storage.from('contracts').upload(storagePath, pdfBuffer, { contentType: 'application/pdf', upsert: true })
      await admin.from('contracts').update({ pdf_hash: hash }).eq('id', contractId)

      const { data: signed } = await admin.storage.from('contracts').createSignedUrl(storagePath, 3600)
      finalSignedUrl = signed?.signedUrl ?? null
    }

    await admin.from('contracts').update({
      worker_address: workerAddress,
      worker_signed_at: new Date().toISOString(),
    }).eq('id', contractId)

    // 서명 완료 알림 — 관리자가 계약 탭을 열어 보지 않아도 근무 시작 가능 여부를 안다
    after(async () => {
      const cd = (row.contract_data ?? {}) as { hourlyRate?: number; workplace?: string; startDate?: string }
      const { notifyDiscord } = await import('@/lib/discord')
      await notifyDiscord('add', '✍️ 근로계약서 서명', `**${ownerRecord.name}** 님이 근로계약서에 서명했어요.`, [
        { name: '근무지', value: cd.workplace ?? row.workplace ?? '', inline: true },
        { name: '시급', value: (cd.hourlyRate ?? row.hourly_rate) ? `₩${Number(cd.hourlyRate ?? row.hourly_rate).toLocaleString('ko-KR')}` : '', inline: true },
      ], '/hr')
    })

    return { url: finalSignedUrl ?? (row.pdf_url ?? '') }
  })
}
