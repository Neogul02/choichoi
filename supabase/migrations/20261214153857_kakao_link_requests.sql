-- 카카오 연동 요청 — 카카오로 처음 들어온 직원이 전화번호 + 생년월일로 기존 계정을 찾으면 바로 연결하지 않고
-- 요청만 남긴다. 관리자가 설정 › 유저 관리에서 승인하면 그 계정에 카카오 회원번호가 붙는다.
-- 같은 매장 직원끼리 번호·생일을 알기 쉬워 자동 연결은 하지 않는다. 서버(service role)만 읽고 쓴다.
create table if not exists public.kakao_link_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kakao_id text not null,
  kakao_nickname text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);

-- 한 카카오 계정은 대기 중 요청을 하나만 — 다시 요청하면 그 행을 고친다
create unique index if not exists kakao_link_requests_pending_kakao_key
  on public.kakao_link_requests (kakao_id) where status = 'pending';
create index if not exists kakao_link_requests_user_id_idx on public.kakao_link_requests (user_id);
create index if not exists kakao_link_requests_decided_by_idx on public.kakao_link_requests (decided_by);

alter table public.kakao_link_requests enable row level security;
