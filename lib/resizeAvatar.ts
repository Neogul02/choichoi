/**
 * 프로필 사진을 가운데 정사각으로 잘라 size px webp로 줄인다(브라우저 전용).
 * 폰 사진(수 MB)을 그대로 올리면 서버 액션 본문 한도(1MB)를 넘고 순위 목록도 무거워진다.
 */
export async function resizeAvatar(file: File, size = 256): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    const sx = (bitmap.width - side) / 2
    const sy = (bitmap.height - side) / 2
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('이미지를 처리할 수 없어요.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size)
    const toBlob = (type: string, q: number) => new Promise<Blob | null>(res => canvas.toBlob(res, type, q))
    // 구형 Safari는 webp 인코딩이 안 돼 png로 떨어진다 — 그땐 jpeg로
    const webp = await toBlob('image/webp', 0.85)
    if (webp && webp.type === 'image/webp') return webp
    const jpeg = await toBlob('image/jpeg', 0.88)
    if (!jpeg) throw new Error('이미지를 처리할 수 없어요.')
    return jpeg
  } finally {
    bitmap.close()
  }
}
