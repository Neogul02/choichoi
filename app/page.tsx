import Image from 'next/image';
import Link from 'next/link';
import BusinessFooter from '@/components/BusinessFooter';

// 첫 화면 — 직원/고객 화면 고르기. 한 줄 목록 두 개라 바로 누르고 넘어간다.
const ITEMS = [
  { href: '/pos', title: '직원 화면', sub: '주문 받기 · 주방 · 내 근무' },
  { href: '/display', title: '고객 화면', sub: '매장 손님용 주문 확인판' },
] as const;

export default function LandingPage() {
  return (
    <div className="min-h-[100dvh] bg-grouped">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[420px] flex-col px-4 pt-[max(64px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]">
        <div className="flex flex-col items-center text-center">
          <Image src="/brand/hiyori-logo.png" alt="" width={180} height={178} priority />
          <h1 className="sr-only">히요리산도</h1>
          <p className="m-0 mt-1 text-[15px] text-label-2">어느 화면을 열까요?</p>
        </div>

        <ul className="m-0 mt-8 list-none overflow-hidden rounded-[12px] bg-white p-0">
          {ITEMS.map((it) => (
            <li key={it.href} className="ios-row relative">
              <Link
                href={it.href}
                className="flex min-h-[60px] items-center gap-3 px-4 py-3 no-underline text-label active:bg-fill"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px]">{it.title}</span>
                  <span className="block text-[13px] text-label-2">{it.sub}</span>
                </span>
                <svg width="8" height="14" viewBox="0 0 8 14" fill="none" aria-hidden className="shrink-0 text-label-3">
                  <path d="m1.5 1.5 5 5.5-5 5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            </li>
          ))}
        </ul>

        <p className="m-0 mt-6 text-center text-[15px] text-label-2">
          처음이세요?{' '}
          <Link href="/pos?view=signup" className="text-tint no-underline">계정 만들기</Link>
        </p>
        <BusinessFooter className="mt-auto pt-12" />
      </div>
    </div>
  );
}
