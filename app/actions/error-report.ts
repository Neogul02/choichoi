'use server'

import { reportError } from '@/lib/error-report'

// 로그인 없이 부를 수 있어 문구를 바꿔 가며 보내면 같은 오류 묶음(5분 1건)을 피해 간다 — 인스턴스마다 5분에 20건까지만
const WINDOW_MS = 5 * 60 * 1000
const MAX_PER_WINDOW = 20
let windowStart = 0
let sent = 0

/** 클라이언트 에러 바운더리가 잡은 오류를 서버 경유로 수집한다 (웹훅 URL 비노출) */
export async function reportClientError(input: {
  message: string
  digest?: string
  url?: string
  userAgent?: string
}): Promise<void> {
  if (typeof input?.message !== 'string' || !input.message.trim()) return
  const now = Date.now()
  if (now - windowStart >= WINDOW_MS) { windowStart = now; sent = 0 }
  if (++sent > MAX_PER_WINDOW) return
  const fields: { name: string; value: string }[] = []
  if (typeof input.digest === 'string' && input.digest) fields.push({ name: 'digest', value: input.digest })
  if (typeof input.url === 'string' && input.url) fields.push({ name: 'URL', value: input.url })
  if (typeof input.userAgent === 'string' && input.userAgent) fields.push({ name: 'UA', value: input.userAgent })
  await reportError('클라이언트 오류', input.message, fields).catch(() => {})
}
