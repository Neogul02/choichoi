-- 카카오 로그인 연동 — 카카오 회원번호로 계정을 찾는다(서버 service role만 읽고 씀)
alter table public.user_profiles add column if not exists kakao_id text unique;
alter table public.user_profiles add column if not exists kakao_linked_at timestamptz;
-- 카카오로 가입해 비밀번호를 모르는 계정(내부 랜덤 비밀번호) — 연결 해제·비밀번호 변경 화면을 막는 데 쓴다
alter table public.user_profiles add column if not exists kakao_only boolean not null default false;

-- 카카오 연결 때 기존 비밀번호 확인 실패 횟수 — 연결 화면으로 남의 비밀번호를 대입하지 못하게 대상 계정별로 잠근다
create table if not exists public.kakao_link_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  failed_count integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.kakao_link_attempts enable row level security;
