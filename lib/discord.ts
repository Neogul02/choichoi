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
  try {
    await axios.post(WEBHOOK_URL, {
      embeds: [{
        title: clip(title, 256),
        description: clip(description, 4096),
        color: COLOR[type],
        ...(path ? { url: `${SITE_URL}${path}` } : {}),
        ...(safeFields.length > 0 ? { fields: safeFields } : {}),
        timestamp: new Date().toISOString(),
        footer: { text: '히요리산도 · choichoi' },
      }],
    });
  } catch {
    // Discord 실패가 메인 작업에 영향 없도록 silently ignore
  }
}
