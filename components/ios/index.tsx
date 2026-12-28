'use client'

// 직원 화면(MY·내 근무)용 Apple 그룹 목록 부품 — 카드·그림자·색 박스 대신
// 회색 바탕 위 흰 목록, 얇은 구분선, 세그먼트, 스위치로 정보를 나눈다.
import Link from 'next/link'
import { useState, type ComponentProps, type ReactNode } from 'react'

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

// 설정 앱식 아이콘 — 색은 체계대로 두 가지뿐: 기본은 연초록 바탕 + 초록 그림, 위험한 동작만 빨강.
const ICONS = {
  calendar: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  chart: 'M5 20V10M12 20V4M19 20v-7',
  star: 'm12 3.5 2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z',
  doc: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7l-4-4ZM14 3v4h4M9 13h6M9 17h4',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z',
  leave: 'M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3M10 16l4-4-4-4M14 12H4',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  won: 'M4 6l3 12 3-9 4 0 3 9 3-12M3 11h18',
} as const
const DANGER_ICONS: ReadonlySet<string> = new Set(['leave'])
export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  const danger = DANGER_ICONS.has(name)
  return (
    <span aria-hidden className={`flex h-[29px] w-[29px] shrink-0 items-center justify-center rounded-[7px] ${danger ? 'bg-danger-soft text-danger' : 'bg-tint-soft text-tint'}`}>
      <svg width='17' height='17' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' strokeLinejoin='round'><path d={ICONS[name]} /></svg>
    </span>
  )
}

const Chevron = () => (
  <svg width='8' height='13' viewBox='0 0 8 13' fill='none' aria-hidden className='shrink-0 text-label-3'>
    <path d='M1.5 1.5 6.5 6.5l-5 5' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' />
  </svg>
)

/** 목록 한 줄 — 왼쪽 제목(+보조), 오른쪽 값. href/onClick이 있으면 누를 수 있고 꺾쇠가 붙는다 */
export function Row({ label, sub, value, href, onClick, tone, chevron, children, leading, icon }: {
  label?: ReactNode
  sub?: ReactNode
  value?: ReactNode
  href?: string
  onClick?: () => void
  tone?: 'tint' | 'danger'
  chevron?: boolean
  leading?: ReactNode
  /** 설정 앱처럼 왼쪽 색 아이콘 — 구분선이 아이콘 뒤에서 시작한다 */
  icon?: IconName
  children?: ReactNode
}) {
  const labelCls = tone === 'danger' ? 'text-danger' : tone === 'tint' ? 'text-tint' : 'text-label'
  const body = children ?? (
    <>
      {icon && <Icon name={icon} />}
      {leading}
      <span className='min-w-0 flex-1'>
        <span className={`block text-[16px] leading-snug ${labelCls}`}>{label}</span>
        {sub && <span className='block mt-0.5 text-[13px] leading-snug text-label-2'>{sub}</span>}
      </span>
      {value != null && <span className='shrink-0 text-right text-[16px] text-label-2 tabular-nums'>{value}</span>}
      {(chevron ?? Boolean(href)) && <Chevron />}
    </>
  )
  const cls = (icon ? 'has-icon ' : '') + 'ios-row relative flex w-full items-center gap-3 min-h-[44px] px-4 py-2.5 bg-white text-left no-underline border-0'
  // 바깥 사이트(정부24 등)는 새 탭으로
  if (href && /^https?:\/\//.test(href)) return <a href={href} target='_blank' rel='noopener noreferrer' className={`${cls} active:bg-fill`}>{body}</a>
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
  const index = options.findIndex(([v]) => v === value)
  return (
    <div role='tablist' aria-label={label} className='relative grid grid-flow-col auto-cols-fr rounded-[9px] bg-fill p-[2px]'>
      {/* 고른 칸의 흰 판 하나가 미끄러진다 — 칸마다 켜고 끄면 깜빡이는 것처럼 보인다 */}
      {index >= 0 && (
        <span
          aria-hidden='true'
          className='ios-anim absolute inset-y-[2px] left-[2px] rounded-[7px] bg-white shadow-[0_3px_8px_rgba(0,0,0,0.12),0_3px_1px_rgba(0,0,0,0.04)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
          style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        />
      )}
      {options.map(([v, text]) => {
        const on = v === value
        return (
          <button
            key={v}
            type='button'
            role='tab'
            aria-selected={on}
            onClick={() => onChange(v)}
            className={`relative min-w-0 border-0 rounded-[7px] bg-transparent text-label cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-tint ${
              size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-8 px-3 text-[14px]'
            } ${on ? 'font-semibold' : 'font-medium'}`}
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
// 입력 중인 칸이 한눈에 보이게 — 배경이 옅게 물들고, 라벨이 초록으로, 아래 선이 가운데서 양옆으로 그어진다
export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className='group ios-row relative flex items-center gap-3 min-h-[44px] px-4 bg-white transition-colors duration-200 focus-within:bg-[#f4faf7] motion-reduce:transition-none'>
      <span className='w-[88px] shrink-0 text-[16px] text-label transition-colors duration-200 group-focus-within:text-tint motion-reduce:transition-none'>{label}</span>
      {children}
      <span aria-hidden className='pointer-events-none absolute bottom-0 left-4 right-4 h-[2px] rounded-full bg-tint shadow-[0_0_8px_rgba(11,107,74,0.45)] origin-center scale-x-0 opacity-0 transition-[transform,opacity] duration-300 ease-out group-focus-within:scale-x-100 group-focus-within:opacity-100 motion-reduce:transition-none' />
    </label>
  )
}

export const fieldInputCls =
  'min-w-0 flex-1 h-[44px] border-0 bg-transparent text-[16px] text-label caret-tint placeholder:text-label-3 outline-none'

/**
 * 비밀번호 칸 + 오른쪽 눈 버튼 — 누르면 입력한 글자를 보여준다.
 * 버튼은 포커스를 가져가지 않아(onMouseDown preventDefault) 폰 키보드가 내려가지 않고, 탭 이동·Enter 제출에도 끼지 않는다.
 */
export function PasswordInput({ className = fieldInputCls, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [shown, setShown] = useState(false)
  return (
    <>
      <input {...props} type={shown ? 'text' : 'password'} className={className}
        autoCapitalize='off' autoCorrect='off' spellCheck={false} />
      <button type='button' tabIndex={-1} aria-label={shown ? '비밀번호 숨기기' : '비밀번호 보기'} aria-pressed={shown}
        onMouseDown={e => e.preventDefault()}
        onClick={e => { e.preventDefault(); setShown(v => !v) }}
        className='-mr-3 flex h-[44px] w-[44px] shrink-0 items-center justify-center border-0 bg-transparent p-0 text-label-3 cursor-pointer active:text-label-2'>
        <svg width='20' height='20' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.9' strokeLinecap='round' strokeLinejoin='round' aria-hidden>
          <path d='M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z' />
          <circle cx='12' cy='12' r='3' />
          {shown && <path d='M4 20 20 4' />}
        </svg>
      </button>
    </>
  )
}

/** 화면 틀 — 회색 바탕, 가운데 정렬 폭 */
export function StaffPage({ children }: { children: ReactNode }) {
  return (
    <main className='min-h-screen bg-grouped px-4 pt-4 lg:pt-6 pb-16 select-text'>
      <div className='mx-auto max-w-[600px] lg:max-w-[960px] flex flex-col gap-7'>{children}</div>
    </main>
  )
}
