import { WORKER_TIERS } from '@/lib/tiers'

/**
 * 프로필 사진 + 등급 색 테두리. 바깥 원에 등급 그라데이션을 깔고, 흰 틈 한 겹 안에 사진(없으면 이름 첫 글자).
 * tierIdx가 없으면(관리자 등) 테두리 없이 회색 원.
 */
export default function TierAvatar({ src, name, tierIdx, size, ring }: {
  src?: string | null
  name: string
  tierIdx?: number | null
  size: number
  /** 테두리 두께(px) — 기본은 크기에 맞춰 2~3px */
  ring?: number
}) {
  const tier = tierIdx != null ? WORKER_TIERS[tierIdx] : null
  const ringW = tier ? (ring ?? (size >= 56 ? 3 : 2)) : 0
  const gap = tier ? (size >= 56 ? 2.5 : 1.5) : 0
  const inner = size - (ringW + gap) * 2
  return (
    <span
      className='relative inline-flex shrink-0 items-center justify-center rounded-full'
      style={{
        width: size, height: size, padding: ringW,
        background: tier ? tier.bg : 'var(--color-fill)',
        boxShadow: tier && size >= 56 ? '0 6px 18px rgba(0,0,0,0.12)' : undefined,
      }}
      title={tier?.ko}
    >
      <span className='flex h-full w-full items-center justify-center rounded-full bg-white' style={{ padding: gap }}>
        {src ? (
          // signed URL이라 next/image 최적화 대상이 아님 — 256px로 줄여 올린 사진이라 그대로 써도 가볍다
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt='' width={inner} height={inner} className='block h-full w-full rounded-full object-cover' draggable={false} />
        ) : (
          <span aria-hidden className='flex h-full w-full items-center justify-center rounded-full bg-fill font-semibold text-label-2'
            style={{ fontSize: Math.round(inner * 0.42) }}>
            {name.charAt(0)}
          </span>
        )}
      </span>
    </span>
  )
}
