-- 2026-11부터 전원 3.3%(사업소득) 정산 — 새 직원 기본값을 3.3%로, 기존 직원도 일괄 3.3%로 맞춘다.
-- wants_insurance는 화면에서 '정산 방식'(false = 3.3%, true = 4대보험)이고, default_deduction은 급여 기본 공제다.
alter table public.staff_profiles alter column wants_insurance set default false;
alter table public.staff_profiles alter column default_deduction set default 'withholding33';
update public.staff_profiles set wants_insurance = false, default_deduction = 'withholding33';
