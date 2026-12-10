import { supabaseAdmin } from '@/lib/supabase-admin-client'

export const AVATAR_BUCKET = 'avatars'
const AVATAR_URL_TTL = 60 * 60 // 1시간 — 비공개 버킷이라 signed URL로만 내준다

export async function signAvatarPath(path: string | null | undefined): Promise<string | null> {
  if (!path) return null
  const { data } = await supabaseAdmin.storage.from(AVATAR_BUCKET).createSignedUrl(path, AVATAR_URL_TTL)
  return data?.signedUrl ?? null
}

/** 여러 경로를 한 번에 서명 — 순위처럼 사람이 많을 때 요청 하나로 */
export async function signAvatarPaths(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (paths.length === 0) return out
  const { data } = await supabaseAdmin.storage.from(AVATAR_BUCKET).createSignedUrls(paths, AVATAR_URL_TTL)
  for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl)
  return out
}
