import Image from 'next/image'

// 로딩 전용 화면 — 인증 확인(PasswordGate)과 라우트 전환(loading.tsx)에서 공용.
// 로그인 화면과 같은 바탕·로고 자리라 로딩 → 로그인으로 넘어갈 때 화면이 튀지 않는다. 깜빡임·회전 없이 조용히.
export default function LoadingScreen({ label = '불러오는 중…' }: { label?: string }) {
  return (
    <div className="min-h-[100dvh] bg-grouped flex flex-col items-center pt-[max(48px,env(safe-area-inset-top))]">
      <Image src="/choichoi-logo.png" alt="ChoiChoi" width={64} height={64} priority className="rounded-[14px]" />
      <p className="m-0 mt-4 text-[15px] text-label-2" role="status">{label}</p>
    </div>
  )
}
