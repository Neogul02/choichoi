export const HEALTH_CERT_BUCKET = 'health-certs'

/**
 * DB의 health_cert_url 값 → 버킷 안 경로.
 * 예전엔 공개 URL(https://…/object/public/health-certs/<path>)을 저장했다. 버킷을 비공개로 바꾸면서 경로만 저장한다.
 * 둘 다 받아 경로로 돌려준다(옛 값이 남아 있어도 동작). 알 수 없는 값이면 null.
 */
export function healthCertPath(value: string | null | undefined): string | null {
  if (!value) return null
  const v = value.trim()
  if (!v) return null
  if (/^https?:\/\//i.test(v)) {
    const m = v.match(/\/storage\/v1\/object\/(?:public|sign)\/health-certs\/([^?#]+)/)
    return m ? decodeURIComponent(m[1]) : null
  }
  if (v.includes('..') || v.startsWith('/')) return null
  return v
}
