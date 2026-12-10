import { PageSkeleton } from '@/components/Skeleton'

// 화면 전환 중 — 곧 뜰 화면 모양 그대로 자리를 잡아 둔다
export default function Loading() {
  return <PageSkeleton variant="admin" />
}
