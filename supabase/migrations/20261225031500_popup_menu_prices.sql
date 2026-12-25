-- 팝업별 가격: 기본 가격(menu_items.price)과 다르게 파는 메뉴만 기록한다(행이 없으면 기본 가격).
-- 지난 주문은 order_items.unit_price에 판 가격이 남아 있어 여기 값을 바꿔도 달라지지 않는다.
create table if not exists public.popup_menu_prices (
  popup_id     bigint not null references public.popup_events(id) on delete cascade,
  menu_item_id bigint not null references public.menu_items(id) on delete cascade,
  price        integer not null check (price <> 0),
  updated_at   timestamptz not null default now(),
  primary key (popup_id, menu_item_id)
);
create index if not exists popup_menu_prices_menu_item_idx on public.popup_menu_prices (menu_item_id);
-- 서버(service role)만 읽고 쓴다 — popup_menu_hidden과 같은 deny-all
alter table public.popup_menu_prices enable row level security;
