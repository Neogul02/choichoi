-- 보건증 버킷 비공개 전환 — URL만 알면 누구나 열리던 상태였다. 서버가 서명 URL(1시간)로만 내준다.
-- 저장값도 공개 URL에서 버킷 안 경로로 바꾼다(코드는 둘 다 읽는다: lib/healthCert.ts).
update public.user_profiles
set health_cert_url = regexp_replace(health_cert_url, '^https?://[^?#]*/storage/v1/object/public/health-certs/', '')
where health_cert_url ~ '^https?://[^?#]*/storage/v1/object/public/health-certs/';

update storage.buckets set public = false where id = 'health-certs';
