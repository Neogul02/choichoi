'use server';

import { after } from 'next/server';
import { notifyDiscord } from '@/lib/discord';
import { supabaseAdmin } from '@/lib/supabase-admin-client';
import { getAuthUser } from './_base';

/**
 * 로그인 알림 — 이름은 화면이 보낸 값이 아니라 세션에서 읽는다(아무나 가짜 이름으로 알림을 못 보내게).
 * 근무지·방식은 표시용이라 화면 값을 쓴다. 이메일은 외부(디스코드)로 보내지 않는다.
 */
export async function notifyLoginEvent(workplace: string, method: 'password' | 'kakao'): Promise<void> {
  const user = await getAuthUser();
  if (!user) return;
  // 로그인 흐름이 웹훅 왕복을 기다리지 않도록 응답 후 전송
  after(async () => {
    const { data } = await supabaseAdmin.from('user_profiles').select('name').eq('id', user.id).maybeSingle();
    await notifyDiscord('edit', '🔑 직원 로그인', `**${data?.name ?? '이름 없음'}**`, [
      { name: '근무지', value: String(workplace).slice(0, 40) || '-', inline: true },
      { name: '방식', value: method === 'kakao' ? '카카오' : '비밀번호', inline: true },
    ]);
  });
}
