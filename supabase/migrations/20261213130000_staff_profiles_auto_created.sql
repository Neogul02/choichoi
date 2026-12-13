-- 가입 때 고른 근무지로 자동 생성된 인사 프로필 표시 — 시급이 들어갈 때까지 인사에서 "가입 · 시급 필요" 뱃지
alter table public.staff_profiles add column if not exists auto_created boolean not null default false;
update public.staff_profiles set auto_created = true where notes like '가입 때 자동 생성%';
update public.staff_profiles set notes = null where notes = '가입 때 자동 생성 — 시급·스케줄 배치 필요';
