import axios from 'axios';

const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
/** 알림에서 바로 열 화면의 기준 주소 — 알림 제목을 누르면 해당 화면으로 간다 */
export const SITE_URL = 'https://www.choichoi.app';

const COLOR = {
  add:     0x43b581,
  edit:    0x5865f2,
  delete:  0xed4245,
  reorder: 0x747f8d,
  order:   0xf2c94c,
  error:   0x992d22,
} as const;

type EventType = keyof typeof COLOR;

// Discord 임베드 한도(설명 4096, 필드 이름 256·값 1024, 필드 25개)를 넘으면 웹훅 전체가 거절된다 — 잘라서 보낸다
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 5_000;
/** 디스코드가 이보다 오래 기다리라고 하면 포기한다 — 서버리스 함수를 오래 붙잡지 않게 */
const MAX_WAIT_MS = 20_000;

type HttpFailure = { status?: number; retryAfterMs?: number; reason: string };

// 웹훅 주소는 비밀값이라 axios 오류 객체를 통째로 기록하지 않고 상태·코드만 뽑는다
function describeFailure(err: unknown): HttpFailure {
  const e = err as {
    code?: string;
    response?: { status: number; headers?: Record<string, unknown>; data?: { retry_after?: unknown } };
  };
  if (!e?.response) return { reason: e?.code ?? '네트워크 오류' };
  const { status, headers, data } = e.response;
  // 둘 다 초 단위. Cloudflare가 막은 429는 본문이 HTML이라 헤더만 있다
  const seconds = Number(data?.retry_after ?? headers?.['retry-after']);
  return { status, reason: `HTTP ${status}`, ...(seconds > 0 ? { retryAfterMs: Math.ceil(seconds * 1000) } : {}) };
}

/**
 * 웹훅 전송 — 요청 제한(429)·디스코드 장애(5xx)·연결 실패는 최대 3번까지 다시 보내고, 끝내 실패하면 이유를 서버 로그에 남긴다.
 * 시간 초과는 실제로 도착했을 수도 있어 드물게 두 번 갈 수 있다(누락보다 낫다).
 */
async function postWebhook(url: string, body: unknown, title: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await axios.post(url, body, { timeout: TIMEOUT_MS });
      return;
    } catch (err) {
      const { status, retryAfterMs, reason } = describeFailure(err);
      const retryable = status === undefined || status === 429 || status >= 500;
      const waitMs = retryAfterMs ?? attempt * 1000;
      if (!retryable || attempt >= MAX_ATTEMPTS || waitMs > MAX_WAIT_MS) {
        console.error(`[discord] 알림 전송 실패: ${title} — ${reason}, ${attempt}번 시도${retryAfterMs ? `, 대기 요구 ${retryAfterMs}ms` : ''}`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

export async function notifyDiscord(
  type: EventType,
  title: string,
  description: string,
  fields?: { name: string; value: string; inline?: boolean }[],
  /** 제목을 누르면 열릴 화면 경로(예: '/hr') */
  path?: string,
): Promise<void> {
  if (!WEBHOOK_URL) return;
  const safeFields = (fields ?? [])
    .filter((f) => f.value.trim() !== '')
    .slice(0, 25)
    .map((f) => ({ ...f, name: clip(f.name, 256), value: clip(f.value, 1024) }));
  // 실패해도 던지지 않는다 — 알림이 메인 작업에 영향을 주지 않게
  await postWebhook(WEBHOOK_URL, {
    embeds: [{
      title: clip(title, 256),
      description: clip(description, 4096),
      color: COLOR[type],
      ...(path ? { url: `${SITE_URL}${path}` } : {}),
      ...(safeFields.length > 0 ? { fields: safeFields } : {}),
      timestamp: new Date().toISOString(),
      footer: { text: '히요리산도 · choichoi' },
    }],
  }, title);
}
