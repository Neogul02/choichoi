import { supabase } from './supabase'

// 설정에서 메뉴·팝업 가격·판매 여부를 바꾸면 켜져 있는 POS에 "다시 읽으라"고만 알린다.
// 팝업별 가격 테이블을 실시간 구독에 올리려면 운영 DB 설정을 바꿔야 해서, DB와 무관한 broadcast를 쓴다.
// 값은 싣지 않는다 — POS는 서버에서 새로 읽으므로 신호가 가짜여도 조회 한 번이 늘 뿐이다. 놓쳐도 3분마다 다시 읽는다.
const CHANNEL = 'menu-refresh'
const EVENT = 'changed'

export function onMenuChanged(cb: () => void): () => void {
  const channel = supabase.channel(CHANNEL).on('broadcast', { event: EVENT }, cb).subscribe()
  return () => { void supabase.removeChannel(channel) }
}

/** 설정 화면용 — 열려 있는 동안 연결해 두고, 바꿀 때마다 부르는 함수를 돌려준다 */
export function openMenuNotifier() {
  const channel = supabase.channel(CHANNEL).subscribe()
  return {
    notify: () => { void channel.send({ type: 'broadcast', event: EVENT, payload: {} }) },
    close: () => { void supabase.removeChannel(channel) },
  }
}
