alter table public.staff_profiles add column if not exists attendance_hidden boolean not null default false;
comment on column public.staff_profiles.attendance_hidden is '출근부(키오스크) 명단에서 숨김 — 오늘 주방 근무표에 있으면 그래도 보인다';
