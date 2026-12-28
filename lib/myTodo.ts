/** MY '내 할 일' — 화면과 탭의 빨간 점(/api/my/todo)이 같은 기준을 쓴다 */
export interface MyTodoProfile {
  phone: string | null
  bank_name: string | null
  bank_account: string | null
  health_cert_url: string | null
  resident_reg_no_masked: string | null
}

/** 아직 비어 있는 내 정보 */
export function missingProfileItems(p: MyTodoProfile): string[] {
  const items: string[] = []
  if (!p.phone) items.push('전화번호')
  if (!p.bank_name || !p.bank_account) items.push('계좌')
  if (!p.health_cert_url) items.push('보건증')
  if (!p.resident_reg_no_masked) items.push('주민등록번호')
  return items
}

/** 화면이 할 일 개수를 바꿨을 때 NavBar에 알리는 이벤트 이름 */
export const MY_TODO_EVENT = 'choichoi:my-todo'
export const MY_TODO_KEY = 'choichoi_my_todo'

/** 세션 동안 기억해 NavBar가 이동할 때마다 다시 묻지 않는다 */
export function saveMyTodoCount(count: number) {
  try { sessionStorage.setItem(MY_TODO_KEY, String(count)) } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(MY_TODO_EVENT, { detail: count }))
}
