-- 팝업별 "주말" 요일(0=일 … 6=토)과 공휴일 주말 취급 — 근무표 주말 인원 판정에 쓴다 (lib/staffing.ts)
alter table public.popup_events
  add column if not exists weekend_days smallint[] not null default '{0,6}',
  add column if not exists holidays_as_weekend boolean not null default true;

alter table public.popup_events
  add constraint popup_events_weekend_days_range
  check (weekend_days <@ array[0,1,2,3,4,5,6]::smallint[]);
