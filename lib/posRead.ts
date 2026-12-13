// POS 조회를 서버 액션 대신 GET(/api/pos/read)으로 — 서버 액션 큐에 줄 서지 않아 결제가 안 밀린다
export async function posRead<T>(q: string, params: Record<string, string | number | null | undefined> = {}): Promise<{ success: boolean; data?: T; error?: string }> {
  const sp = new URLSearchParams({ q })
  for (const [k, v] of Object.entries(params)) if (v != null) sp.set(k, String(v))
  const r = await fetch(`/api/pos/read?${sp}`, { cache: 'no-store', credentials: 'same-origin' })
  if (!r.ok) return { success: false, error: `조회 실패 (${r.status})` }
  return r.json()
}
