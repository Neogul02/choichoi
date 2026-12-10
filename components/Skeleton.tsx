// 로딩 중 콘텐츠 자리를 잡아주는 스켈레톤 — "불러오는 중…" 글자나 로고 화면 대신, 곧 뜰 화면 모양 그대로 자리를 잡는다.
// 빛 띠가 왼쪽에서 오른쪽으로 천천히 지나간다(globals.css .skeleton). 움직임 줄이기 설정이면 멈춘 회색 칸.

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton rounded-[8px] ${className}`} />;
}

/** 월 뷰 달력 그리드 자리 (7열 × 5주) */
export function CalendarGridSkeleton() {
  return (
    <div className="grid grid-cols-7 gap-1" role="status" aria-label="근무표 불러오는 중">
      {Array.from({ length: 7 }, (_, i) => <Skeleton key={`h-${i}`} className="h-6" />)}
      {Array.from({ length: 35 }, (_, i) => <Skeleton key={i} className="min-h-[64px]" />)}
    </div>
  );
}

/** 주간 매트릭스 자리 (헤더 + 근무자 행) */
export function MatrixSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-1" role="status" aria-label="근무표 불러오는 중">
      <Skeleton className="h-8" />
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-10" />)}
    </div>
  );
}

/** 재고 카드 그리드 자리 (다열 소형 카드) */
export function InventoryGridSkeleton({ cards = 12 }: { cards?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-1.5" role="status" aria-label="재고 불러오는 중">
      {Array.from({ length: cards }, (_, i) => <Skeleton key={i} className="h-[126px]" />)}
    </div>
  );
}

/** 줄 목록 자리 — 흰 그룹 안에 글자 두 줄 + 오른쪽 값 */
export function ListSkeleton({ rows = 4, label = '불러오는 중' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-3 border-t border-separator first:border-t-0">
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="h-3.5 w-16" />
        </div>
      ))}
    </div>
  );
}

/** 직원 화면 그룹 하나 자리 (머리말 + 흰 목록) */
export function GroupSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <section aria-hidden="true">
      <Skeleton className="mx-4 mb-2 h-3 w-16" />
      <div className="rounded-[12px] bg-white px-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex min-h-[44px] items-center gap-3 py-3 border-t border-separator first:border-t-0">
            <Skeleton className="h-[29px] w-[29px] rounded-[7px]" />
            <Skeleton className="h-3.5 flex-1 max-w-[45%]" />
            <Skeleton className="ml-auto h-3.5 w-14" />
          </div>
        ))}
      </div>
    </section>
  );
}

/** 글래스 내비 자리 — 실제 헤더(NavBar)와 같은 줄 구성·높이(h-9 두 줄, 넓은 화면 한 줄)라 바뀔 때 아래 내용이 안 밀린다 */
export function NavSkeleton() {
  return (
    <div aria-hidden="true" data-nav-header className="glass shadow-[inset_0_-0.5px_0_rgba(60,60,67,0.29)]" style={{ viewTransitionName: 'site-nav' }}>
      <div className="flex flex-col gap-2 px-3 py-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-0 lg:px-5">
        <div className="flex h-9 items-center"><Skeleton className="h-6 w-28" /></div>
        <div className="flex h-9 items-center gap-2">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8 w-14 rounded-full" />)}
        </div>
      </div>
    </div>
  );
}

/** 페이지 전체 자리 — 라우트 전환(loading.tsx)과 로그인 확인 중에 쓴다 */
export function PageSkeleton({ variant = 'staff' }: { variant?: 'staff' | 'admin' | 'grid' }) {
  return (
    <div role="status" aria-label="화면 불러오는 중" className="min-h-[100dvh] bg-grouped">
      <NavSkeleton />
      {variant === 'grid' ? (
        <div className="mx-auto max-w-[1100px] p-4">
          <Skeleton className="mb-4 h-10 w-48" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24 rounded-[12px]" />)}
          </div>
        </div>
      ) : variant === 'admin' ? (
        <div className="mx-auto flex max-w-[1200px] flex-col gap-4 p-4 lg:p-6">
          <div className="flex gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-9 w-20 rounded-full" />)}</div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-[12px]" />)}</div>
          <Skeleton className="h-72 rounded-[12px]" />
        </div>
      ) : (
        <div className="mx-auto flex max-w-[600px] flex-col gap-7 px-4 pt-4 lg:max-w-[960px] lg:pt-6">
          <Skeleton className="h-8 w-32" />
          <GroupSkeleton rows={2} />
          <GroupSkeleton rows={4} />
        </div>
      )}
    </div>
  );
}
