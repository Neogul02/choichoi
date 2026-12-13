// 사업자 정보 — 로그인 전 화면(첫 화면·로그인·가입) 맨 아래에 작게 둔다.
const ITEMS = [
  '쉼없음청년들',
  '사업자등록번호 226-16-20555',
  '경기도 동두천시 생연로 126',
]

export default function BusinessFooter({ className = '' }: { className?: string }) {
  return (
    <footer className={`text-center text-[11px] leading-[1.7] text-label-3 ${className}`}>
      {/* 항목 단위로만 줄바꿈 — 폭이 좁으면 항목이 다음 줄로 내려간다 */}
      <p className='m-0 flex flex-wrap justify-center gap-x-2.5'>
        {ITEMS.map(t => <span key={t} className='whitespace-nowrap'>{t}</span>)}
      </p>
    </footer>
  )
}
