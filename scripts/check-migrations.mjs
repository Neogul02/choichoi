// 배포 전 검사 — 원격 DB에 적용된 마이그레이션 버전이 supabase/migrations/ 파일로 전부 있는지 본다.
// MCP로 적용하면 버전이 "적용한 시각"으로 붙는데, 로컬 파일 이름을 따로 지으면 둘이 어긋나
// "Remote migration versions not found in local migrations directory"가 난다(2026-12-13).
//  - 원격에만 있는 버전 → 빌드 실패(원인과 비슷한 로컬 파일을 함께 보여준다)
//  - 로컬에만 있는 버전 → 경고만(아직 적용 전)
//  - 키가 없거나 네트워크 실패 → 건너뜀(검사 때문에 빌드가 깨지지 않게)
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')
const local = new Map()
for (const f of readdirSync(dir)) {
  const m = /^(\d{14})_(.+)\.sql$/.exec(f)
  if (m) local.set(m[1], m[2])
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.warn('[check-migrations] Supabase 키가 없어 건너뜀')
  process.exit(0)
}

let remote
try {
  const res = await fetch(`${url}/rest/v1/rpc/list_migration_versions`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`)
  remote = await res.json()
} catch (err) {
  console.warn(`[check-migrations] 원격 목록을 못 읽어 건너뜀: ${err instanceof Error ? err.message : err}`)
  process.exit(0)
}

const remoteSet = new Set(remote.map((r) => r.version))
const missing = remote.filter((r) => !local.has(r.version))
const notApplied = [...local.keys()].filter((v) => !remoteSet.has(v))

for (const v of notApplied) console.warn(`[check-migrations] 아직 원격에 적용 안 됨: ${v}_${local.get(v)}.sql`)

if (missing.length > 0) {
  console.error('[check-migrations] 원격에 있는 마이그레이션이 로컬 파일에 없어요:')
  for (const r of missing) {
    const similar = [...local].find(([, name]) => name === r.name)
    console.error(`  - ${r.version}_${r.name}${similar ? `  ← 로컬 ${similar[0]}_${similar[1]}.sql 이름을 ${r.version}_${r.name}.sql 로 바꾸세요` : ''}`)
  }
  process.exit(1)
}
console.log(`[check-migrations] OK ${remote.length}/${local.size}`)
