'use client'

// 직원 화면(MY·내 근무)용 Apple 그룹 목록 부품 — 카드·그림자·색 박스 대신
// 회색 바탕 위 흰 목록, 얇은 구분선, 세그먼트, 스위치로 정보를 나눈다.
import Link from 'next/link'
import type { ReactNode } from 'react'

/** 큰 제목 — 화면 맨 위 한 번 */
export function LargeTitle({ title, subtitle, right }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className='flex items-end justify-between gap-3 px-1 pt-2 pb-1'>
      <div className='min-w-0'>
        <h1 className='m-0 text-[30px] font-bold leading-[1.15] tracking-[-0.02em] text-label'>{title}</h1>
        {subtitle && <p className='m-0 mt-0.5 text-[15px] text-label-2'>{subtitle}</p>}
      </div>
      {right && <div className='shrink-0 pb-1'>{right}</div>}
    </div>
  )
}

/** 그룹 — 위 머리말(작은 회색 글자)·흰 목록·아래 꼬리말 */
export function Group({ header, headerRight, footer, children, className = '' }: {
  header?: ReactNode
  headerRight?: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={className}>
      {(header || headerRight) && (
        <div className='flex flex-wrap items-end justify-between gap-x-2 gap-y-1.5 px-4 pb-1.5'>
          <h2 className='m-0 min-w-0 text-[13px] font-normal text-label-2'>{header}</h2>
          {headerRight}
        </div>
      )}
      <div className='bg-white rounded-[12px] overflow-hidden'>{children}</div>
      {footer && <div className='px-4 pt-1.5 text-[13px] leading-snug text-label-2'>{footer}</div>}
    </section>
  )
}

const Chevron = () => (
  <svg width='8' height='13' viewBox='0 0 8 13' fill='none' aria-hidden className='shrink-0 text-label-3'>
    <path d='M1.5 1.5 6.5 6.5l-5 5' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' />
  </svg>
)

/** 목록 한 줄 — 왼쪽 제목(+보조), 오른쪽 값. href/onClick이 있으면 누를 수 있고 꺾쇠가 붙는다 */
export function Row({ label, sub, value, href, onClick, tone, chevron, children, leading }: {
  label?: ReactNode
  sub?: ReactNode
  value?: ReactNode
  href?: string
  onClick?: () => void
  tone?: 'tint' | 'danger'
  chevron?: boolean
  leading?: ReactNode
  children?: ReactNode
}) {
  const labelCls = tone === 'danger' ? 'text-danger' : tone === 'tint' ? 'text-tint' : 'text-label'
  const body = children ?? (
    <>
      {leading}
      <span className='min-w-0 flex-1'>
        <span className={`block text-[16px] leading-snug ${labelCls}`}>{label}</span>
        {sub && <span className='block mt-0.5 text-[13px] leading-snug text-label-2'>{sub}</span>}
      </span>
      {value != null && <span className='shrink-0 text-right text-[16px] text-label-2 tabular-nums'>{value}</span>}
      {(chevron ?? Boolean(href)) && <Chevron />}
    </>
  )
  const cls = 'ios-row relative flex w-full items-center gap-3 min-h-[44px] px-4 py-2.5 bg-white text-left no-underline border-0'
  if (href) return <Link href={href} className={`${cls} active:bg-fill`}>{body}</Link>
  if (onClick) return <button type='button' onClick={onClick} className={`${cls} cursor-pointer active:bg-fill focus-visible:outline-2 focus-visible:outline-tint focus-visible:-outline-offset-2`}>{body}</button>
  return <div className={cls}>{body}</div>
}

/** 세그먼트 — 같은 화면의 보기만 바꿀 때 */
export function Segmented<T extends string>({ options, value, onChange, label, size = 'md' }: {
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (v: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  return (
    <div role='tablist' aria-label={label} className='grid grid-flow-col auto-cols-fr rounded-[9px] bg-fill p-[2px]'>
      {options.map(([v, text]) => {
        const on = v === value
        return (
          <button
            key={v}
            type='button'
            role='tab'
            aria-selected={on}
            onClick={() => onChange(v)}
            className={`ios-anim min-w-0 border-0 rounded-[7px] cursor-pointer whitespace-nowrap transition-[background-color,box-shadow] duration-200 focus-visible:outline-2 focus-visible:outline-tint ${
              size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-8 px-3 text-[14px]'
            } ${on ? 'bg-white font-semibold text-label shadow-[0_3px_8px_rgba(0,0,0,0.12),0_3px_1px_rgba(0,0,0,0.04)]' : 'bg-transparent font-medium text-label'}`}
          >
            {text}
          </button>
        )
      })}
    </div>
  )
}

/** iOS 스위치 */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`ios-anim relative h-[31px] w-[51px] shrink-0 rounded-full border-0 p-0 cursor-pointer transition-colors duration-200 disabled:cursor-default disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint ${checked ? 'bg-tint' : 'bg-fill'}`}
    >
      <span className={`ios-anim absolute top-[2px] left-[2px] h-[27px] w-[27px] rounded-full bg-white shadow-[0_3px_8px_rgba(0,0,0,0.15),0_3px_1px_rgba(0,0,0,0.06)] transition-transform duration-200 ${checked ? 'translate-x-[20px]' : ''}`} />
    </button>
  )
}

/** 꽉 찬 주 버튼 / 글자 버튼 */
export function Button({ children, onClick, disabled, variant = 'filled', tone = 'tint', type = 'button', className = '' }: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  variant?: 'filled' | 'plain' | 'gray'
  tone?: 'tint' | 'danger'
  type?: 'button' | 'submit'
  className?: string
}) {
  const color = tone === 'danger'
    ? { filled: 'bg-danger text-white', plain: 'bg-transparent text-danger', gray: 'bg-fill text-danger' }
    : { filled: 'bg-tint text-white', plain: 'bg-transparent text-tint', gray: 'bg-fill text-tint' }
  const size = variant === 'plain' ? 'h-auto p-0 text-[16px]' : 'h-[50px] px-5 text-[17px] rounded-[12px]'
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`border-0 font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default active:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint ${size} ${color[variant]} ${className}`}
    >
      {children}
    </button>
  )
}

/** 그룹 안 입력 줄 — 왼쪽 이름, 오른쪽 입력 */
export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className='ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white'>
      <span className='w-[88px] shrink-0 text-[16px] text-label'>{label}</span>
      {children}
    </label>
  )
}

export const fieldInputCls =
  'min-w-0 flex-1 h-[44px] border-0 bg-transparent text-[16px] text-label placeholder:text-label-3 outline-none'

/** 화면 틀 — 회색 바탕, 가운데 정렬 폭 */
export function StaffPage({ children }: { children: ReactNode }) {
  return (
    <main className='min-h-screen bg-grouped px-4 pt-4 lg:pt-6 pb-16 select-text'>
      <div className='mx-auto max-w-[600px] lg:max-w-[960px] flex flex-col gap-7'>{children}</div>
    </main>
  )
}
