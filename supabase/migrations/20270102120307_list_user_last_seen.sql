-- 설정 › 유저관리의 '최근 접속'이 쓰는 값 — service-role 전용, 읽기만 한다
-- auth.users.last_sign_in_at은 로그인할 때만 바뀌어서, 자동 로그인으로 계속 쓰는 사람이 오래된 것처럼 보였다.
-- 세션이 마지막으로 연장된 시각(앱을 쓰는 동안 약 1시간 간격)까지 함께 봐서 더 늦은 쪽을 준다.
-- refreshed_at은 시간대 없는 UTC. 로그아웃하면 세션이 지워지므로 last_sign_in_at이 바닥값이 된다.
create or replace function public.list_user_last_seen()
returns table (user_id uuid, last_seen_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, greatest(u.last_sign_in_at, max(s.created_at), max(s.refreshed_at at time zone 'UTC'))
  from auth.users u
  left join auth.sessions s on s.user_id = u.id
  group by u.id, u.last_sign_in_at
$$;

revoke all on function public.list_user_last_seen() from public, anon, authenticated;
grant execute on function public.list_user_last_seen() to service_role;
