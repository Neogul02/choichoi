-- POS 결제 중복 방지 — 클라이언트가 결제마다 만든 id. 응답만 잃은 주문을 '다시 시도'해도 한 번만 저장된다.
alter table public.orders add column if not exists client_request_id uuid;
create unique index if not exists orders_client_request_id_key on public.orders (client_request_id);
