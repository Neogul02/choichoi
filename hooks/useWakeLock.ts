'use client'

import { useEffect } from 'react'

/**
 * 화면이 저절로 꺼지지 않게 한다 — POS와 출근부처럼 켜 둔 채 쓰는 화면용.
 * 다른 앱에 다녀오면 브라우저가 잠금을 풀어 버리므로 돌아올 때마다 다시 잡는다.
 * 지원하지 않거나(오래된 iOS) 배터리 절약 모드라 거절되면 조용히 넘어간다.
 */
export function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return undefined
    let lock: WakeLockSentinel | null = null
    let stopped = false

    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (stopped) { void next.release(); return }
        lock = next
      } catch { /* 거절되면 기기 설정대로 꺼진다 */ }
    }
    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release().catch(() => {})
    }
  }, [])
}
