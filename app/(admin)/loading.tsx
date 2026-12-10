import { ViewTransition } from 'react'
import { PageSkeleton } from '@/components/Skeleton'

// 화면 전환 중 — 곧 뜰 화면 모양 그대로 자리를 잡아 두고, 내용이 오면 빠르게 흐려지며 물러난다
export default function Loading() {
  return (
    <ViewTransition exit="skeleton-out" default="none">
      <PageSkeleton variant="admin" />
    </ViewTransition>
  )
}
