-- 20261228110000_shift_change_requests 되돌리기. 승인된 변경은 이미 근무표에 반영돼 있어 그대로 남는다.
-- 앱은 이 표가 없으면 변경 요청·재료비 칸을 숨기므로 코드를 되돌리지 않아도 된다.
drop table if exists public.shift_change_requests;
drop table if exists public.popup_costs;
