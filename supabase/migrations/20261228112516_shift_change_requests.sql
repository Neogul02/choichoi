-- 직원의 근무 변경 요청과 팝업 재료비. 새 테이블 두 개만 만들고 기존 표·급여 값은 건드리지 않는다.
-- 되돌리기: supabase/pending/shift_change_requests_rollback.sql

-- 요청할 때의 근무(날짜·시간)를 같이 남긴다 — 승인 전에 관리자가 근무표를 바꿨는지 비교하는 기준
create table if not exists public.shift_change_requests (
  id            bigint generated always as identity primary key,
  assignment_id bigint references public.roster_assignments(id) on delete set null,
  staff_id      bigint not null references public.staff_profiles(id) on delete cascade,
  work_date     date not null,
  start_time    text not null,
  end_time      text not null,
  kind          text not null check (kind in ('off', 'time')),
  want_start    text,
  want_end      text,
  reason        text not null default '' check (char_length(reason) <= 200),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid,
  check (kind = 'off' or (want_start is not null and want_end is not null))
);
-- 한 근무에 기다리는 요청은 하나만
create unique index if not exists shift_change_requests_pending_idx on public.shift_change_requests (assignment_id) where status = 'pending';
create index if not exists shift_change_requests_staff_idx on public.shift_change_requests (staff_id, work_date);
-- 서버(service role)만 읽고 쓴다 — popup_menu_prices와 같은 deny-all
alter table public.shift_change_requests enable row level security;

-- 팝업 전체 재료비 총액. popup_events는 직원도 읽으므로 따로 둔다
create table if not exists public.popup_costs (
  popup_id      bigint primary key references public.popup_events(id) on delete cascade,
  material_cost integer not null check (material_cost >= 0),
  updated_at    timestamptz not null default now()
);
alter table public.popup_costs enable row level security;
