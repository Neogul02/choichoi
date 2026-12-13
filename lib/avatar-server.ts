import { signStoragePath, signStoragePaths } from '@/lib/storage-sign'

export const AVATAR_BUCKET = 'avatars'

export const signAvatarPath = (path: string | null | undefined) => signStoragePath(AVATAR_BUCKET, path)

/** 여러 경로를 한 번에 서명 — 순위처럼 사람이 많을 때 요청 하나로 */
export const signAvatarPaths = (paths: string[]) => signStoragePaths(AVATAR_BUCKET, paths)
