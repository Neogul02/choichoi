-- 프로필 사진: 비공개 avatars 버킷(service role로만 접근, signed URL로 내줌) + 경로 컬럼
alter table public.user_profiles add column if not exists avatar_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
