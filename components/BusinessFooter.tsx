// 사업자 정보 — 전자상거래법상 표시. 로그인 전 화면(첫 화면·로그인·가입) 맨 아래에 작게 둔다.
const ITEMS: Array<{ text: string; href?: string }> = [
  { text: '쉼없음청년들' },
  { text: '사업자등록번호 226-16-20555' },
  { text: '경기도 동두천시 생연로 126' },
  { text: '호스팅제공자 Vercel Inc.' },
  { text: '대표전화 010-8366-2414', href: 'tel:01083662414' },
  { text: 'wlsgud1517@gmail.com', href: 'mailto:wlsgud1517@gmail.com' },
]

export default function BusinessFooter({ className = '' }: { className?: string }) {
  return (
    <footer className={`text-center text-[11px] leading-[1.7] text-label-3 ${className}`}>
      {/* 항목 단위로만 줄바꿈 — 폭이 좁으면 항목이 다음 줄로 내려간다 */}
      <p className='m-0 flex flex-wrap justify-center gap-x-2.5'>
        {ITEMS.map(it => (
          <span key={it.text} className='whitespace-nowrap'>
            {it.href ? <a href={it.href} className='text-inherit no-underline'>{it.text}</a> : it.text}
          </span>
        ))}
      </p>
    </footer>
  )
}
