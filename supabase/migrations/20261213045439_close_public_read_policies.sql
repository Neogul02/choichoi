-- 브라우저 키로 열려 있던 읽기 정책 정리
-- 1) 근로계약서: 로그인한 누구나 bucket 전체를 읽을 수 있었다. 서버(service role)가 signed URL로만 내준다.
drop policy if exists "contracts_authenticated_read 1shn069_0" on storage.objects;
-- 2) 주문·메모: 로그인 없이(anon) 읽을 수 있었다 — 꺼진 고객 화면용 잔재. 실시간 구독은 로그인 JWT로 연다.
drop policy if exists anon_read_orders on public.orders;
drop policy if exists anon_read_memos on public.memos;
