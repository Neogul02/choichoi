import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import path from 'node:path'

// 원격 버전과의 대조는 빌드 때 scripts/check-migrations.mjs가 한다 — 여기선 네트워크 없이 파일 이름만 본다
const files = readdirSync(path.join(__dirname, '..', 'supabase', 'migrations')).filter(f => f.endsWith('.sql'))

describe('supabase/migrations', () => {
  it('파일 이름이 <14자리 버전>_<snake_case 이름>.sql', () => {
    expect(files.filter(f => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f))).toEqual([])
  })
  it('버전이 겹치지 않는다', () => {
    const versions = files.map(f => f.slice(0, 14))
    expect(versions.length).toBe(new Set(versions).size)
  })
})
