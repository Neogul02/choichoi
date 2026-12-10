import { ViewTransition } from 'react'

// 화면 전환 — template.tsx가 이동마다 새로 마운트되므로 여기서 들어오고 나가는 화면을 잡는다(레이아웃은 남아 있어 안 된다).
// 내비 탭을 오른쪽으로 가면 nav-forward, 왼쪽이면 nav-back(NavBar의 transitionTypes). 그 밖의 이동은 짧은 페이드.
// 실제 움직임·길이는 globals.css의 ::view-transition-* 규칙 — 폰은 iOS처럼 옆으로 밀고, 넓은 화면은 거의 제자리 페이드.
export default function RouteTransition({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition
      enter={{ 'nav-forward': 'nav-forward', 'nav-back': 'nav-back', default: 'page-in' }}
      exit={{ 'nav-forward': 'nav-forward', 'nav-back': 'nav-back', default: 'page-out' }}
      default="none"
    >
      {children}
    </ViewTransition>
  )
}
