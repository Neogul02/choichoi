import { supabaseAdmin } from '@/lib/supabase-admin-client'

// 비공개 버킷 파일은 서버(service role)가 짧게 서명한 URL로만 내준다 — 서버 코드에서만 import할 것
const SIGNED_URL_TTL = 60 * 60 // 1시간

export async function signStoragePath(bucket: string, path: string | null | undefined): Promise<string | null> {
  if (!path) return null
  const { data } = await supabaseAdmin.storage.from(bucket).createSignedUrl(path, SIGNED_URL_TTL)
  return data?.signedUrl ?? null
}

/** 여러 경로를 요청 하나로 서명 — path → signed URL */
export async function signStoragePaths(bucket: string, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = Array.from(new Set(paths.filter(Boolean)))
  if (unique.length === 0) return out
  const { data } = await supabaseAdmin.storage.from(bucket).createSignedUrls(unique, SIGNED_URL_TTL)
  for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl)
  return out
}
