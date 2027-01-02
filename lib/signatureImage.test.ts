import { describe, expect, it } from 'vitest'
import { isSignatureImage } from './signatureImage'

describe('isSignatureImage', () => {
  it('서명 칸이 만든 PNG만 통과', () => expect(isSignatureImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')).toBe(true))
  it.each([
    'https://example.com/a.png', '/etc/hostname', 'file:///etc/hostname', 'data:image/svg+xml;base64,AAAA',
    'data:image/png;base64,AAAA', 'data:image/png;base64,iVBORw0KGgoAA\nhttps://example.com', '', null, { uri: 'https://example.com' },
    `data:image/png;base64,iVBORw0KGgo${'A'.repeat(800_000)}`,
  ])('그 밖의 값은 거절 (%#)', v => expect(isSignatureImage(v)).toBe(false))
})
