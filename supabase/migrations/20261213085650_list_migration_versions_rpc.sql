-- 배포 전 검사(scripts/check-migrations.mjs)가 원격 마이그레이션 버전을 읽는다 — service-role 전용
create or replace function public.list_migration_versions()
returns table (version text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.version::text, m.name::text from supabase_migrations.schema_migrations m order by m.version
$$;
revoke all on function public.list_migration_versions() from public, anon, authenticated;
grant execute on function public.list_migration_versions() to service_role;
