/** 서명 그림 최대 길이(글자) — 서명 칸 PNG는 보통 수십 KB */
const MAX_LENGTH = 700_000

/**
 * 서명 칸이 만든 PNG data URL인지. PDF 생성기는 그림 자리에 온 주소·파일 경로를 서버에서 직접 열기 때문에,
 * 화면이 보낸 값을 그대로 넘기지 않고 이 형식만 통과시킨다.
 */
export function isSignatureImage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_LENGTH && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(value)
}
