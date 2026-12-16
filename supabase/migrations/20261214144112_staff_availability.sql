-- 직원이 '내 근무'에서 제출하는 근무 가능일 — 근무 배정 화면 인원 추가 목록에 가능/불가로 보인다.
-- 행이 없으면 '미응답'. 서버 액션(service role)으로만 읽고 쓴다.
create table if not exists public.staff_availability (
  staff_id bigint not null references public.staff_profiles(id) on delete cascade,
  avail_date date not null,
  available boolean not null,
  updated_at timestamptz not null default now(),
  primary key (staff_id, avail_date)
);

create index if not exists staff_availability_date_idx on public.staff_availability (avail_date);

alter table public.staff_availability enable row level security;
