'use client'

import { useEffect, useMemo, useState } from 'react'
import { bankAccountMatches } from '@/lib/bank'
import { phoneMatches } from '@/lib/phone'
import { toast } from 'sonner'
import { fetchAllUserProfiles, setUserRole, adminDeleteUserAccount, getResidentIdForInsurance, resetWorkerPassword } from '@/app/actions/workers'
import type { UserProfile } from '@/app/actions/workers'
import { ACCOUNT_ROLE_LABEL, type AccountRole } from '@/types/database'
import { USER_MGMT_SORT_OPTIONS, isUserSortKey, sortUsers, type UserSortKey } from '@/lib/userSort'
import { createSupabaseBrowserClient } from '@/lib/supabase-browser'
import { formatPhoneNumber } from '@/lib/utils'
import { utcToKstDateStr } from '@/lib/date'
import ConfirmDialog from '@/components/ConfirmDialog'
import CopyText, { copyToClipboard } from '@/components/CopyText'
import { ListSkeleton } from '@/components/Skeleton'
import { Group, Row, Segmented } from '@/components/ios'
import SettingsSheet from './SettingsSheet'

// 출근부(kiosk)는 주방 아이패드 전용 계정 — 여기서 빠져 있으면 "직원"으로 보이고, 그걸 누르는 순간
// 출근부 권한이 사라졌다. 계정에 실제로 저장된 역할을 그대로 보여주고 고를 수 있게 둔다.
const ROLE_OPTIONS: { value: AccountRole; label: string }[] =
  (['admin', 'manager', 'user', 'kiosk'] as const).map(value => ({ value, label: ACCOUNT_ROLE_LABEL[value] }))

function toAccountRole(value: string): AccountRole {
  return value in ACCOUNT_ROLE_LABEL ? (value as AccountRole) : 'user'
}

type RoleFilter = AccountRole | 'all'

const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  ...ROLE_OPTIONS,
]

// 정렬은 아무것도 감추지 않는 개인 취향이라 유지한다.
// (권한 필터는 사람을 감추므로 저장하지 않고 항상 '전체'로 시작한다)
const SORT_KEY_STORAGE = 'user_mgmt_sort'

/** 가입일·접속일 표기 — 목록이 빽빽해서 26.06.10 형태로 줄인다 (전체 날짜는 title로) */
function shortDateLabel(iso: string | null | undefined): string {
  if (!iso) return ''
  return utcToKstDateStr(iso).slice(2).replace(/-/g, '.')
}

/** 이름 아래 작은 줄 — 최근 접속순일 땐 접속일, 그 외엔 가입일 */
function subLabel(u: UserProfile, sortKey: UserSortKey): string {
  if (sortKey === 'recent_login') return u.last_sign_in_at ? `${shortDateLabel(u.last_sign_in_at)} 접속` : '접속 기록 없음'
  return u.created_at ? `${shortDateLabel(u.created_at)} 가입` : '가입일 미상'
}

function subTitle(u: UserProfile): string | undefined {
  const parts = [
    u.created_at ? `가입 ${utcToKstDateStr(u.created_at)}` : null,
    u.last_sign_in_at ? `최근 접속 ${utcToKstDateStr(u.last_sign_in_at)}` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

export default function UserManagementSection() {
  const [users, setUsers] = useState<UserProfile[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [sortKey, setSortKey] = useState<UserSortKey>('name')
  const [myUserId, setMyUserId] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [revealed, setRevealed] = useState<{ id: string; value: string } | null>(null)
  const [revealingId, setRevealingId] = useState<string | null>(null)
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null)
  const [tempPw, setTempPw] = useState<{ name: string; tempPassword: string } | null>(null)
  const [isResetting, setIsResetting] = useState(false)
  // 줄을 누르면 여는 상세 시트 — 폰에서 한 줄에 버튼 7개가 넘치던 걸 여기로 옮겼다
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    fetchAllUserProfiles().then(res => {
      if (res.success && res.data) setUsers(res.data)
      setIsLoading(false)
    })
    createSupabaseBrowserClient().auth.getUser().then(({ data }) => {
      setMyUserId(data.user?.id ?? null)
    })
    const saved = localStorage.getItem(SORT_KEY_STORAGE)
    if (isUserSortKey(saved)) setSortKey(saved)
  }, [])

  const changeSort = (key: UserSortKey) => {
    setSortKey(key)
    try { localStorage.setItem(SORT_KEY_STORAGE, key) } catch { /* ignore */ }
  }

  const roleCounts = useMemo(() => ({
    all: users.length,
    admin: users.filter(u => toAccountRole(u.worker_role) === 'admin').length,
    manager: users.filter(u => toAccountRole(u.worker_role) === 'manager').length,
    user: users.filter(u => toAccountRole(u.worker_role) === 'user').length,
    kiosk: users.filter(u => toAccountRole(u.worker_role) === 'kiosk').length,
  }), [users])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matched = users.filter(u => {
      if (roleFilter !== 'all' && toAccountRole(u.worker_role) !== roleFilter) return false
      if (!q) return true
      return u.name.toLowerCase().includes(q)
        || (u.email ?? '').toLowerCase().includes(q)
        || phoneMatches(u.phone, q)
        || bankAccountMatches(u.bank_account, q)
        || (u.bank_name ?? '').toLowerCase().includes(q)
    })

    return sortUsers(matched, sortKey)
  }, [users, query, roleFilter, sortKey])

  async function handleRoleChange(userId: string, role: AccountRole) {
    setSavingId(userId)
    const res = await setUserRole(userId, role)
    setSavingId(null)
    if (res.success) {
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, worker_role: role } : u))
      toast.success('권한이 변경됐습니다')
    } else {
      toast.error(`권한 변경 실패: ${res.error}`)
    }
  }

  async function handleReveal(u: UserProfile) {
    if (revealed?.id === u.id) { setRevealed(null); return }
    setRevealingId(u.id)
    const res = await getResidentIdForInsurance(u.id)
    setRevealingId(null)
    if (res.success && res.data) {
      setRevealed({ id: u.id, value: res.data.residentId })
    } else {
      toast.error(res.error ?? '조회 실패')
    }
  }

  async function copyTempPw() {
    if (!tempPw) return
    if (await copyToClipboard(tempPw.tempPassword)) { toast.success('임시 비밀번호를 복사했어요'); setTempPw(null) }
    else toast.error('복사하지 못했어요. 화면의 비밀번호를 직접 적어 주세요.')
  }

  async function handleResetConfirm() {
    if (!resetTarget) return
    setIsResetting(true)
    const res = await resetWorkerPassword(resetTarget.id)
    setIsResetting(false)
    if (res.success && res.data) {
      setTempPw(res.data)
      setResetTarget(null)
    } else {
      toast.error(`초기화 실패: ${res.error}`)
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return
    setIsDeleting(true)
    const res = await adminDeleteUserAccount(deleteTarget.id)
    setIsDeleting(false)
    if (res.success) {
      setUsers(prev => prev.filter(u => u.id !== deleteTarget.id))
      setSelectedId(null)
      toast.success(`${deleteTarget.name} 님을 탈퇴시켰습니다`)
      setDeleteTarget(null)
    } else {
      toast.error(`탈퇴 실패: ${res.error}`)
    }
  }

  if (isLoading) return <ListSkeleton rows={6} label="직원 불러오는 중" />
  if (users.length === 0) return <Group><Row label="등록된 계정이 없어요" /></Group>

  const selected = users.find(u => u.id === selectedId) ?? null
  const selectedRole = selected ? toAccountRole(selected.worker_role) : null
  const selectedIsMe = selected?.id === myUserId

  return (
    <>
      {/* 검색 — iOS 검색 막대 */}
      <div className="flex flex-col gap-3">
        <div className="relative">
          <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-label-2 pointer-events-none" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
            <circle cx="11" cy="11" r="7.5" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input enterKeyHint="search" type="search" value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="이름, 이메일, 전화번호, 계좌"
            aria-label="계정 검색"
            className="w-full h-10 pl-9 pr-9 rounded-[10px] border-0 bg-fill text-[16px] text-label placeholder:text-label-2 outline-none focus-visible:ring-2 focus-visible:ring-tint [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="검색어 지우기"
              className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full border-0 bg-transparent cursor-pointer text-label-2">
              <span className="flex w-4 h-4 items-center justify-center rounded-full bg-label-3 text-white text-[11px] leading-none">✕</span>
            </button>
          )}
        </div>

        {/* 권한 필터 — 칩이 넘치면 옆으로 민다 */}
        <div className="-mx-4 px-4 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="권한으로 거르기">
          {ROLE_FILTERS.map(f => {
            const on = roleFilter === f.value
            return (
              <button key={f.value} type="button" onClick={() => setRoleFilter(f.value)} aria-pressed={on}
                className={`shrink-0 h-8 px-3 rounded-full border-0 text-[14px] font-semibold cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-tint ${
                  on ? 'bg-label text-white' : 'bg-white text-label'
                }`}>
                {f.label}
                <span className={`ml-1 tabular-nums font-medium ${on ? 'text-white/70' : 'text-label-2'}`}>{roleCounts[f.value]}</span>
              </button>
            )
          })}
        </div>

        <Segmented options={USER_MGMT_SORT_OPTIONS.map(o => [o.value, o.label] as const)} value={sortKey} onChange={changeSort} label="정렬" size="sm" />
      </div>

      <Group header={filtered.length === users.length ? `계정 ${users.length}` : `계정 ${filtered.length} / ${users.length}`}>
        {filtered.length === 0 ? (
          <Row label={query.trim() ? '검색 결과가 없어요' : '이 권한의 계정이 없어요'} sub={query.trim() ? '이름이나 전화번호 일부로 다시 찾아보세요.' : undefined} />
        ) : filtered.map(u => {
          const role = toAccountRole(u.worker_role)
          const isMe = u.id === myUserId
          return (
            <Row key={u.id} onClick={() => { setSelectedId(u.id); setRevealed(null) }}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate text-[16px] leading-snug text-label">{u.name}</span>
                  {u.kakao_linked && <KakaoBadge only={!!u.kakao_only} />}
                  {isMe && <span className="shrink-0 text-[13px] text-label-2">나</span>}
                </span>
                <span className="flex gap-2 min-w-0 text-[13px] text-label-2 tabular-nums" title={subTitle(u)}>
                  {u.phone && <span className="shrink-0">{formatPhoneNumber(u.phone)}</span>}
                  <span className="truncate">{subLabel(u, sortKey)}</span>
                </span>
              </span>
              <span className={`shrink-0 text-[15px] ${role === 'admin' ? 'text-tint font-semibold' : 'text-label-2'}`}>{ACCOUNT_ROLE_LABEL[role]}</span>
              <Chevron />
            </Row>
          )
        })}
      </Group>

      {selected && selectedRole && (
        <SettingsSheet title="계정 정보" closeLabel="닫기" onClose={() => { setSelectedId(null); setRevealed(null) }}>
          <div className="pt-2 flex flex-col items-center gap-1 text-center">
            <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-full bg-tint-soft text-[26px] font-bold text-tint">{selected.name.slice(0, 1)}</span>
            <span className="flex items-center gap-1.5 text-[20px] font-bold text-label">
              {selected.name}
              {selected.kakao_linked && <KakaoBadge only={!!selected.kakao_only} />}
            </span>
            <span className="text-[13px] text-label-2">{subTitle(selected) ?? '가입일 미상'}</span>
          </div>

          <Group header="연락처" footer="값을 누르면 복사돼요. 계좌는 숫자만 복사돼요.">
            <InfoRow label="전화">
              {selected.phone ? <CopyText value={formatPhoneNumber(selected.phone)} label="전화번호">{formatPhoneNumber(selected.phone)}</CopyText> : <Empty>미등록</Empty>}
            </InfoRow>
            <InfoRow label="이메일">
              {selected.email ? <CopyText value={selected.email} label="이메일">{selected.email}</CopyText> : <Empty>없음</Empty>}
            </InfoRow>
            <InfoRow label="계좌">
              {selected.bank_account ? (
                <CopyText value={selected.bank_account} label="계좌번호" toastValue={selected.bank_name ?? undefined}>
                  {selected.bank_name ? `${selected.bank_name} ${selected.bank_account}` : selected.bank_account}
                </CopyText>
              ) : <Empty>미등록</Empty>}
            </InfoRow>
            <InfoRow label="주민번호">
              {(revealed?.id === selected.id || selected.resident_reg_no_masked) ? (
                <span className="flex items-center justify-end gap-2 min-w-0">
                  <span className="truncate tabular-nums">
                    <CopyText value={revealed?.id === selected.id ? revealed.value : selected.resident_reg_no_masked!} label="주민등록번호">
                      {revealed?.id === selected.id ? revealed.value : selected.resident_reg_no_masked}
                    </CopyText>
                  </span>
                  {selected.resident_reg_no_masked && (
                    <button type="button" onClick={() => handleReveal(selected)} disabled={revealingId === selected.id}
                      className="shrink-0 h-8 px-2.5 rounded-full border-0 bg-fill text-[13px] font-semibold text-tint cursor-pointer disabled:opacity-50">
                      {revealingId === selected.id ? '…' : revealed?.id === selected.id ? '가리기' : '보기'}
                    </button>
                  )}
                </span>
              ) : <Empty>미등록</Empty>}
            </InfoRow>
            {selected.health_cert_url ? (
              <Row label="보건증" value="보기" href={selected.health_cert_url} />
            ) : (
              <Row label="보건증" value={<Empty>미등록</Empty>} />
            )}
          </Group>

          <Group header="권한" footer={selectedIsMe ? '본인 권한은 여기서 바꿀 수 없어요.' : '출근부는 주방 아이패드 전용 계정이에요.'}>
            <div className="p-3">
              {selectedIsMe ? (
                <p className="m-0 py-1 text-center text-[15px] font-semibold text-label">{ACCOUNT_ROLE_LABEL[selectedRole]}</p>
              ) : (
                <div className={savingId === selected.id ? 'opacity-50 pointer-events-none' : ''}>
                  <Segmented
                    options={ROLE_OPTIONS.map(o => [o.value, o.label] as const)}
                    value={selectedRole}
                    onChange={r => { if (r !== selectedRole) handleRoleChange(selected.id, r) }}
                    label="권한"
                  />
                </div>
              )}
            </div>
          </Group>

          <Group footer="임시 비밀번호를 만들어 보여 드려요. 직원이 그걸로 로그인하면 새 비밀번호를 만들어요.">
            <Row label="비밀번호 초기화" tone="tint" onClick={() => setResetTarget(selected)} chevron={false} />
            {!selectedIsMe && <Row label="계정 탈퇴시키기" tone="danger" onClick={() => setDeleteTarget(selected)} chevron={false} />}
          </Group>
        </SettingsSheet>
      )}

      <ConfirmDialog
        open={resetTarget !== null}
        title={`"${resetTarget?.name}" 님의 비밀번호를 초기화할까요?`}
        description="지금 비밀번호는 못 쓰게 되고 임시 비밀번호가 만들어져요. 다음 화면에서 복사해 본인에게만 보내 주세요."
        confirmLabel="초기화"
        danger
        busy={isResetting}
        onConfirm={handleResetConfirm}
        onClose={() => setResetTarget(null)}
      />

      <ConfirmDialog
        open={tempPw !== null}
        title={`임시 비밀번호: ${tempPw?.tempPassword ?? ''}`}
        description={`${tempPw?.name ?? ''} 님에게만 보내 주세요. 이 창을 닫으면 다시 볼 수 없어요(다시 초기화하면 새로 만들어져요).`}
        confirmLabel="복사하고 닫기"
        cancelLabel="닫기"
        dismissOnBackdrop={false}
        onConfirm={copyTempPw}
        onClose={() => setTempPw(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`"${deleteTarget?.name}" 님을 강제 탈퇴시키겠습니까?`}
        description="계정이 즉시 삭제되며 복구할 수 없습니다. HR 근무 기록은 유지되지만 계정 연결은 해제됩니다."
        confirmLabel="탈퇴시키기"
        danger
        busy={isDeleting}
        onConfirm={handleDeleteConfirm}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  )
}

/** 시트 안 정보 한 줄 — 왼쪽 이름, 오른쪽 값(누르면 복사) */
function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ios-row relative flex items-center gap-3 min-h-[44px] px-4 py-2.5 bg-white">
      <span className="w-[72px] shrink-0 text-[16px] text-label">{label}</span>
      <span className="min-w-0 flex-1 text-right text-[16px] text-label-2 break-all">{children}</span>
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <span className="text-label-3">{children}</span>
}

function KakaoBadge({ only }: { only: boolean }) {
  return (
    <span title={only ? '카카오로 가입한 계정' : '카카오 연결됨'} aria-label={only ? '카카오 가입' : '카카오 연결'}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#FEE500] px-1.5 py-[1px] text-[11px] font-semibold text-black/85">
      <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M12 3C6.48 3 2 6.48 2 10.78c0 2.77 1.86 5.2 4.66 6.58l-.95 3.48c-.08.3.26.54.52.37l4.15-2.74c.53.06 1.06.09 1.62.09 5.52 0 10-3.48 10-7.78S17.52 3 12 3z" /></svg>
      카카오
    </span>
  )
}

function Chevron() {
  return (
    <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden className="shrink-0 text-label-3">
      <path d="M1.5 1.5 6.5 6.5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
