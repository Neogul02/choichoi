-- 파트 하나에 주말(팝업 주말 요일·공휴일) 시간을 따로 둔다. null이면 평일 값을 그대로 쓴다.
-- 배정 시 근무일이 주말이면 이 값으로 roster_assignments 시간을 확정한다 (lib/roster/query-helpers.ts shiftTimesOn)
alter table public.roster_shifts
  add column if not exists weekend_start_time time,
  add column if not exists weekend_end_time time,
  add column if not exists weekend_break_minutes smallint check (weekend_break_minutes is null or weekend_break_minutes >= 0);
