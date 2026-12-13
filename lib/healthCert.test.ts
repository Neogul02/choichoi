import { describe, expect, it } from 'vitest'
import { healthCertPath } from './healthCert'

describe('healthCertPath', () => {
  it('옛 공개 URL에서 경로만 뽑는다', () => {
    expect(healthCertPath('https://abc.supabase.co/storage/v1/object/public/health-certs/u-1/health_cert.jpg')).toBe('u-1/health_cert.jpg')
  })
  it('서명 URL도 경로로', () => {
    expect(healthCertPath('https://abc.supabase.co/storage/v1/object/sign/health-certs/u-1/a%20b.pdf?token=x')).toBe('u-1/a b.pdf')
  })
  it('경로는 그대로', () => {
    expect(healthCertPath('staff/3/health_cert.png')).toBe('staff/3/health_cert.png')
  })
  it('다른 사이트 주소·이상한 경로는 버린다', () => {
    expect(healthCertPath('https://evil.example/x.jpg')).toBeNull()
    expect(healthCertPath('../x')).toBeNull()
    expect(healthCertPath('')).toBeNull()
    expect(healthCertPath(null)).toBeNull()
  })
})
