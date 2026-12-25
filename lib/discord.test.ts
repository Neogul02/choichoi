import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.test/secret-token'
  return { post: vi.fn() }
})
vi.mock('axios', () => ({ default: { post: h.post } }))

import { notifyDiscord } from './discord'

const http = (status: number, data: unknown = {}, headers = {}) => ({ response: { status, data, headers } })
const send = async () => {
  const done = notifyDiscord('order', '새 주문', '내용')
  await vi.runAllTimersAsync()
  await done
}

describe('notifyDiscord 재전송', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  beforeEach(() => { vi.useFakeTimers(); h.post.mockReset(); error.mockClear() })
  afterEach(() => { vi.useRealTimers() })

  it('429면 디스코드가 알려준 시간만큼 기다렸다 다시 보낸다', async () => {
    h.post.mockRejectedValueOnce(http(429, { retry_after: 2.5 })).mockResolvedValueOnce({})
    const done = notifyDiscord('order', '새 주문', '내용')
    await vi.advanceTimersByTimeAsync(2499)
    expect(h.post).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(h.post).toHaveBeenCalledTimes(2)
    expect(error).not.toHaveBeenCalled()
  })

  it('연결 실패·5xx는 3번까지 시도하고 이유를 남기되 웹훅 주소는 남기지 않는다', async () => {
    h.post.mockRejectedValueOnce({ code: 'ECONNRESET', config: { url: 'https://discord.test/secret-token' } }).mockRejectedValue(http(503))
    await send()
    expect(h.post).toHaveBeenCalledTimes(3)
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0])).toContain('HTTP 503')
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret-token')
  })

  it('다시 보내도 소용없는 거절(400)이나 너무 긴 대기 요구는 바로 포기하고 기록한다', async () => {
    h.post.mockRejectedValueOnce(http(400))
    await send()
    h.post.mockRejectedValueOnce(http(429, '<html>', { 'retry-after': '600' }))
    await send()
    expect(h.post).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(2)
  })
})
